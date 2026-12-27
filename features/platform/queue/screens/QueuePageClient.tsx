'use client';

import { Fragment, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import Form from 'next/form';
import Link from 'next/link';
import { Plus, RefreshCw, Search, X } from 'lucide-react';
import { PageContainer } from '@/features/dashboard/components/PageContainer';
import { useLiveRefresh } from '@/features/platform/lib/useLiveRefresh';
import { cn } from '@/lib/utils';
import { liveStamp, Notice, PageHeader, Pager, Pill, PillLink, Section, StatusCell, Track, type Tone } from '@/features/platform/lib/ui';
import { ChairStrip, sinceLabel, stack, type ChairCell } from '@/features/platform/booking/components/FloorKit';
import { createAppointmentFromQueue, getQueueData, updateQueueEntryStatus, type QueueEntry, type QueueProjectionData } from '../actions/queue';
import { AddWalkInForm, AssignQueueEntryForm, type ChangeDraft } from '../components/QueueForms';
import { interruptedQueueSeatMessage, interruptedQueueStatusMessage, queueSeatFeedback, queueStatusFeedback, type QueueActionResult } from '../lib/queueActionFeedback';
import { queueStatusLabels, type QueueStatus } from '../lib/queueTypes';
import { formatPhone } from '@/features/platform/lib/phone';

type Breadcrumb = { type: 'link' | 'page'; label: string; href?: string };

function waitAge(checkedInAt: string | null | undefined, now: number) {
  if (!checkedInAt) return 'Not recorded';
  const minutes = Math.max(0, Math.floor((now - new Date(checkedInAt).getTime()) / 60_000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function clock(value: string | null | undefined, timeZone?: string | null) {
  if (!value) return null;
  try { return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', ...(timeZone ? { timeZone } : {}) }).format(new Date(value)); }
  catch { return null; }
}

const queueTone: Partial<Record<QueueStatus, Tone>> = { waiting: 'wait', texted: 'info', in_chair: 'live' };
const shortStatus: Partial<Record<QueueStatus, string>> = { texted: 'Contacted' };

function queueHref(search: string, page: number) {
  const params = new URLSearchParams();
  if (search) params.set('q', search);
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return `/dashboard/platform/queue${query ? `?${query}` : ''}`;
}

function serviceOf(entry: QueueEntry) {
  return entry.appointment?.serviceTitleSnapshot || entry.requestedService?.name || null;
}

function barberOf(entry: QueueEntry) {
  return entry.appointment?.barberNameSnapshot || entry.requestedBarber?.displayName || null;
}

/** Names each guest for their row's actions, from what the row shows. A shared name gets the phone, then the order in this list. */
function guestLabels(entries: QueueEntry[]) {
  const tally = (labels: string[]) => {
    const totals = new Map<string, number>();
    for (const label of labels) totals.set(label.toLowerCase(), (totals.get(label.toLowerCase()) || 0) + 1);
    return (label: string) => totals.get(label.toLowerCase()) || 0;
  };
  const names = entries.map((entry) => entry.customerName?.trim() || 'Guest');
  const sharing = tally(names);
  const labels = names.map((name, index) => (sharing(name) > 1 ? `${name}, ${formatPhone(entries[index].phone) || 'no phone'}` : name));
  const alike = tally(labels);
  return new Map(entries.map((entry, index) => {
    const label = labels[index];
    return [entry.id, alike(label) > 1 ? `${label}, ${tally(labels.slice(0, index + 1))(label)} of ${alike(label)}` : label];
  }));
}

export function QueuePageClient({ data: loaded, breadcrumbs }: { data: QueueProjectionData; breadcrumbs: Breadcrumb[] }) {
  // The queue as reread after an action failed, until the page itself next loads newer data.
  const [reread, setReread] = useState<{ after: QueueProjectionData; data: QueueProjectionData } | null>(null);
  const data = reread?.after === loaded ? reread.data : loaded;
  const { active: activeEntries, served: servedEntries, counts, services, barbers } = data;
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ tone: 'status' | 'alert'; text: string } | null>(null);
  const [adding, setAdding] = useState(false);
  // Closing the form mid-save would hide a refusal and lose the guest's details.
  const [savingWalkIn, setSavingWalkIn] = useState(false);
  const [assigningId, setAssigningId] = useState<string | null>(null);
  // Seating books the service and barber already saved, not what an open Change form shows.
  const [changeDraft, setChangeDraft] = useState<ChangeDraft>(null);

  // Waiting order: earliest check-in first. In-chair guests follow the line.
  const line = useMemo(() => activeEntries
    .filter((entry) => entry.status === 'waiting' || entry.status === 'texted')
    .sort((a, b) => (a.checkedInAt || '').localeCompare(b.checkedInAt || '')), [activeEntries]);
  // Only a guest still waiting in this view can be edited; once they leave, are seated or are paged away, the form closes and live refresh resumes.
  const editingId = line.some((entry) => entry.id === assigningId) ? assigningId : null;
  const live = useLiveRefresh({ paused: pending || adding || Boolean(editingId) });
  const seated = useMemo(() => activeEntries.filter((entry) => entry.status === 'in_chair'), [activeEntries]);

  // An action disables the button just pressed, then may remove it or its row, and each drops keyboard focus.
  const acted = useRef<{ id: string; button: HTMLElement; order: string[]; preventScroll: boolean } | null>(null);
  const keepPlace = (id: string) => {
    const button = document.activeElement as HTMLElement | null;
    // A mouse click need not focus the button, and must not scroll the page after a guest who moves.
    acted.current = button?.closest('tr')?.id === `queue-row-${id}` ? { id, button, order: [...line, ...seated].map((entry) => entry.id), preventScroll: !button.matches(':focus-visible') } : null;
  };
  // Give it back to that button, else the guest's row, else the nearest guest. A row, not another button, so pressing Enter again does nothing.
  useEffect(() => {
    if (pending || !acted.current) return;
    const { id, button, order, preventScroll } = acted.current;
    const active = document.activeElement;
    if (active && active !== document.body) {
      if (active.closest('tr')?.id !== `queue-row-${id}`) acted.current = null;
      return;
    }
    const at = order.indexOf(id);
    const row = [id, ...order.slice(at + 1), ...order.slice(0, at).reverse()].map((guest) => document.getElementById(`queue-row-${guest}`)).find(Boolean);
    const target = button.isConnected ? button : row || document.getElementById('queue-line');
    target?.focus({ preventScroll });
  }, [activeEntries, pending]);

  // A form's own Close goes away with it. Keyboard focus inside the form returns to the button that opened it; focus anywhere else is left alone.
  const returnFocus = (formId: string, openerId: string) => {
    const active = document.activeElement;
    if (!active || !document.getElementById(formId)?.closest('tr, section')?.contains(active)) return;
    document.getElementById(openerId)?.focus({ preventScroll: !active.matches(':focus-visible') });
  };

  // A refused or interrupted action often means the list is out of date, and an open form pauses live refresh. This only reads.
  // Not a page refresh: if that failed too, it would replace the page and lose a walk-in still being typed.
  const rereadQueue = async () => {
    try {
      const result = await getQueueData({ search: loaded.search, page: loaded.page });
      if (result.success) { setReread({ after: loaded, data: result.data }); return; }
    } catch { /* Still offline: said below. */ }
    setMessage((shown) => shown && { ...shown, text: `${shown.text} The queue could not be reloaded and may be out of date.` });
  };

  const run = (id: string, command: () => Promise<QueueActionResult>, feedback: (result: QueueActionResult) => string, interruptedMessage: string) => {
    setMessage(null);
    keepPlace(id);
    startTransition(async () => {
      try {
        const result = await command();
        setMessage({ tone: result.success ? 'status' : 'alert', text: feedback(result) });
        if (result.success) return;
      } catch {
        setMessage({ tone: 'alert', text: interruptedMessage });
      }
      await rereadQueue();
    });
  };
  const updateStatus = (id: string, status: QueueStatus) => run(id, () => updateQueueEntryStatus(id, status), (result) => queueStatusFeedback(result, id, status), interruptedQueueStatusMessage);
  const convertToAppointment = (entry: QueueEntry) => run(entry.id, () => createAppointmentFromQueue(entry), (result) => queueSeatFeedback(result, entry.id), interruptedQueueSeatMessage);

  const totalPages = Math.max(1, Math.ceil(data.activeMatching / data.pageSize));
  // Guests leave while a later page is open, so the page being shown may no longer exist.
  const pastEnd = data.activeMatching > 0 && data.page > totalPages;
  const firstShown = data.activeMatching ? (data.page - 1) * data.pageSize + 1 : 0;
  const lastShown = Math.min(data.activeMatching, data.page * data.pageSize);
  // Positions are only true on the unfiltered first page.
  const ranked = !data.search && data.page === 1;

  const waitingCount = (counts.waiting || 0) + (counts.texted || 0);
  // Shop-wide, so only the unfiltered first page can tell.
  const longest = !ranked ? null : line.reduce<string | null>((oldest, entry) => (!entry.checkedInAt ? oldest : !oldest || entry.checkedInAt < oldest ? entry.checkedInAt : oldest), null);

  // Only walk-ins are loaded here. A booked guest can be in any of these chairs, so none is ever called free.
  // Search and paging can also leave a seated walk-in out of this view.
  const allSeatedShown = seated.length >= (counts.in_chair || 0);
  // One cell per barber; a chair shows the walk-in seated with that barber.
  const chairs: ChairCell[] = barbers.map((barber) => {
    const guest = seated.find((entry) => entry.requestedBarber?.id === barber.id || (!entry.requestedBarber?.id && entry.appointment?.barberNameSnapshot && entry.appointment.barberNameSnapshot === barber.displayName));
    if (guest) {
      const since = guest.seatedAt || guest.checkedInAt;
      return {
        id: barber.id, barber: barber.displayName || 'Barber', chair: barber.chairNumber, tone: 'live', occupied: true,
        occupant: guest.customerName || 'Guest', detail: serviceOf(guest) || 'Walk-in',
        since: since ? `since ${clock(since, data.timeZone)} · ${sinceLabel(since, live.now)}` : null,
      };
    }
    // Otherwise say who is waiting for this barber: the first guest in line who asked for them.
    const nextUp = ranked ? line.find((entry) => entry.requestedBarber?.id === barber.id) : undefined;
    return {
      id: barber.id, barber: barber.displayName || 'Barber', chair: barber.chairNumber, tone: 'off', occupant: allSeatedShown ? 'No walk-in seated' : 'May be occupied',
      detail: nextUp ? `Next up ${nextUp.customerName || 'Guest'}` : allSeatedShown ? 'Bookings not shown' : data.search ? 'Clear search for walk-ins' : 'Walk-ins on other pages',
    };
  });

  const header = (
    <PageHeader
      title="Walk-in queue"
      tone={live.refreshing ? 'wait' : 'live'}
      meta={<>{waitingCount ? `${waitingCount} in line` : 'No one in line'}{longest ? <> · longest wait <span className="tabular-nums" suppressHydrationWarning>{waitAge(longest, live.now)}</span></> : null} · <span className="tabular-nums" suppressHydrationWarning>updated {liveStamp(live.lastRefreshedAt, data.timeZone)}</span></>}
      actions={(
        <Track>
          <Pill className="relative" onClick={live.refresh} disabled={live.refreshing} aria-label="Refresh queue"><RefreshCw className={cn(live.refreshing && 'animate-spin')} /><span className="max-sm:sr-only">{live.refreshing ? 'Refreshing' : 'Refresh'}</span></Pill>
          <PillLink href="/dashboard/platform/booking">Booking board</PillLink>
          <Pill id="add-walk-in-toggle" variant="primary" disabled={savingWalkIn} onClick={() => setAdding((value) => !value)} aria-expanded={adding} aria-controls="add-walk-in">{adding ? <><X />Close</> : <><Plus />Add walk-in</>}</Pill>
        </Track>
      )}
    />
  );

  const empty = data.search ? `No one in the queue matches “${data.search}”.` : 'No one in line.';

  const guestLabel = guestLabels([...line, ...seated]);

  const renderRow = (entry: QueueEntry, position: number | null) => {
    const guest = guestLabel.get(entry.id);
    const status = entry.status as QueueStatus;
    const inChair = status === 'in_chair';
    const next = position === 1;
    const canSeat = !inChair && Boolean(entry.requestedService?.id);
    const changing = editingId === entry.id && changeDraft !== null;
    const service = serviceOf(entry);
    const barber = barberOf(entry);
    return (
      <Fragment key={entry.id}>
        <tr
          id={`queue-row-${entry.id}`}
          tabIndex={-1}
          // Moving on by choice ends it. A button disabled or removed by the action has not been left.
          onBlur={(event) => { if (event.target.isConnected && !event.target.matches(':disabled') && document.activeElement !== event.target) acted.current = null; }}
          className={cn(stack.row, next && 'bg-muted/40', 'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring')}
        >
          <td className={cn(stack.td, 'w-12 tabular-nums', stack.wide)}>
            {position ? <span className={cn('text-sm', next ? 'font-semibold' : 'text-muted-foreground')}>{position}</span> : <span className="text-muted-foreground">·</span>}
          </td>
          <td className={stack.td}>
            <p className="font-medium">
              {next ? <span className="mr-2 inline-flex h-5 items-center rounded-[4px] bg-foreground px-1.5 text-xs font-semibold text-background">Next</span> : null}
              {entry.customerName || 'Guest'}
              {(entry.partySize || 1) > 1 ? <span className="ml-1.5 text-xs font-normal tabular-nums text-muted-foreground">party of {entry.partySize}</span> : null}
            </p>
            <p className="text-xs text-muted-foreground">{formatPhone(entry.phone) || 'No phone'}<span className="md:hidden"> · {service || 'No service yet'} · {barber || 'Any barber'}</span></p>
            {entry.notes ? <p className="mt-1 max-w-prose text-xs text-muted-foreground">{entry.notes}</p> : null}
          </td>
          <td className={cn(stack.td, stack.wide)}>
            <p className={cn(!service && 'text-muted-foreground')}>{service || 'No service yet'}</p>
            <p className="text-xs text-muted-foreground">{barber || 'Any barber'}</p>
          </td>
          <td className={cn(stack.td, 'whitespace-nowrap text-right md:text-left')}>
            <p className="font-semibold tabular-nums" suppressHydrationWarning>{inChair ? sinceLabel(entry.seatedAt || entry.checkedInAt, live.now) || '—' : waitAge(entry.checkedInAt, live.now)}</p>
            <p className="text-xs tabular-nums text-muted-foreground">{entry.quotedWaitMinutes == null ? 'no quote' : `quoted ${entry.quotedWaitMinutes} min`}</p>
          </td>
          <td className={cn(stack.td, 'whitespace-nowrap')}>
            <StatusCell tone={queueTone[status] || 'off'}>{shortStatus[status] || queueStatusLabels[status] || 'Unknown'}</StatusCell>
          </td>
          <td className={cn(stack.td, stack.full, 'md:text-right')}>
            <div className="flex flex-wrap gap-1.5 md:justify-end">
              {!inChair && <Pill size="sm" variant="primary" aria-label={`Seat: ${guest}`} disabled={pending || !canSeat || changing} onClick={() => convertToAppointment(entry)} title={canSeat ? undefined : 'Choose a service first'}>Seat</Pill>}
              {inChair && entry.appointment?.id && <PillLink size="sm" variant="primary" href={`/dashboard/platform/pos?appointment=${encodeURIComponent(entry.appointment.id)}`}>Checkout<span className="sr-only">: {guest}</span></PillLink>}
              {status === 'waiting' && <Pill size="sm" aria-label={`Contacted: ${guest}`} disabled={pending} onClick={() => updateStatus(entry.id, 'texted')}>Contacted</Pill>}
              {!inChair && (
                <Pill id={`queue-change-${entry.id}`} size="sm" aria-label={`${entry.requestedService?.id ? 'Change' : 'Choose service'}: ${guest}`} aria-expanded={editingId === entry.id} disabled={changeDraft === 'saving'} onClick={() => setAssigningId(editingId === entry.id ? null : entry.id)}>
                  {entry.requestedService?.id ? 'Change' : 'Choose service'}
                </Pill>
              )}
              {!inChair && <Pill size="sm" variant="flat" aria-label={`Left: ${guest}`} disabled={pending} onClick={() => updateStatus(entry.id, 'left')}>Left</Pill>}
            </div>
            {inChair && !entry.appointment?.id && <p className="mt-1 text-xs text-muted-foreground">No linked appointment</p>}
            {!inChair && !entry.requestedService?.id && <p className="mt-1 text-xs text-muted-foreground">Service needed to seat</p>}
            {canSeat && changing && <p className="mt-1 text-xs text-muted-foreground">{changeDraft === 'saving' ? 'Saving the change' : 'Save or close the change to seat'}</p>}
          </td>
        </tr>
        {editingId === entry.id && (
          <tr id={`queue-edit-${entry.id}`} className="max-md:block">
            <td colSpan={6} className="border-b bg-muted/30 px-3 pb-3 max-md:block">
              <AssignQueueEntryForm
                queueEntryId={entry.id}
                currentServiceId={entry.requestedService?.id}
                currentBarberId={entry.requestedBarber?.id}
                currentBarberName={entry.requestedBarber?.displayName}
                services={services}
                barbers={barbers}
                onDraft={setChangeDraft}
                onClose={() => { returnFocus(`queue-edit-${entry.id}`, `queue-change-${entry.id}`); setAssigningId(null); }}
              />
            </td>
          </tr>
        )}
      </Fragment>
    );
  };

  return (
    <PageContainer title="Walk-in queue" header={header} breadcrumbs={breadcrumbs}>
      <div className="flex min-w-0 flex-col gap-6 px-4 pb-24 md:px-6">
        {adding && (
          <Section id="add-walk-in" title="Add walk-in" className="rounded-[6px] border p-4">
            <AddWalkInForm services={services} barbers={barbers} onSaving={setSavingWalkIn} onClose={() => { returnFocus('add-walk-in', 'add-walk-in-toggle'); setAdding(false); }} />
          </Section>
        )}

        <ChairStrip
          label="Chairs"
          cells={chairs}
          empty={<>No active barbers. <Link className="underline underline-offset-4" href="/dashboard/platform/staff">Barbers & schedules</Link></>}
        />

        <div aria-live="polite" className="empty:-mt-6">{message && <Notice tone={message.tone}>{message.text}</Notice>}</div>

        <section aria-labelledby="queue-line" className="min-w-0 space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <h2 id="queue-line" tabIndex={-1} className="text-sm font-semibold">
              Line
              <span className="ml-2 text-xs font-normal tabular-nums text-muted-foreground" role="status">
                {data.activeMatching ? `${pastEnd ? '' : `${firstShown}–${lastShown} of `}${data.activeMatching}${data.search ? ' matching' : ''}` : '0'}
              </span>
            </h2>
            {/* A plain form would load a new page and lose a walk-in still being typed above. */}
            <Form action="/dashboard/platform/queue" prefetch={false} role="search" className="relative w-full sm:w-72">
              <label htmlFor="queue-search" className="sr-only">Search the queue</label>
              <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input key={data.search} id="queue-search" name="q" type="search" defaultValue={data.search} placeholder="Name or phone, then Enter" className="h-9 w-full rounded-[6px] border bg-background pl-8 pr-16 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
              {data.search && <Link href="/dashboard/platform/queue" className="absolute right-1.5 top-1/2 inline-flex h-7 -translate-y-1/2 items-center rounded-[6px] px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Clear</Link>}
            </Form>
          </div>

          <div className={stack.wrap}>
            <table className={stack.table} aria-label="Walk-in line">
              <thead className={stack.head}>
                <tr>
                  <th scope="col" className={cn(stack.th, 'w-12')}>#</th>
                  <th scope="col" className={stack.th}>Guest</th>
                  <th scope="col" className={stack.th}>Service · barber</th>
                  <th scope="col" className={stack.th}>Waited</th>
                  <th scope="col" className={stack.th}>Status</th>
                  <th scope="col" className={cn(stack.th, 'text-right')}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className={stack.body}>
                {line.map((entry, index) => renderRow(entry, ranked ? index + 1 : null))}
                {seated.map((entry) => renderRow(entry, null))}
                {!line.length && !seated.length && (
                  <tr className="max-md:block">
                    <td colSpan={6} className="px-3 py-6 text-sm text-muted-foreground max-md:block">
                      <span className="mr-3">{pastEnd ? <>This page is no longer available. <Link className="font-medium text-foreground underline underline-offset-4" href={queueHref(data.search, totalPages)}>{data.search ? 'Back to matches' : 'Back to the line'}</Link></> : data.activeMatching > 0 ? 'Not on this page.' : empty}</span>
                      {!data.search && !adding && <Pill size="sm" onClick={() => setAdding(true)}><Plus />Add walk-in</Pill>}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {!pastEnd && <Pager label="Queue pages" page={data.page} pages={totalPages} prev={data.page > 1 ? queueHref(data.search, data.page - 1) : null} next={data.page < totalPages ? queueHref(data.search, data.page + 1) : null} />}

        <Section id="served" title="Recently served" count={servedEntries.length} actions={<Link className="text-xs font-medium underline-offset-4 hover:underline" href="/dashboard/walk-in-queue-entries">All history</Link>}>
          {servedEntries.length ? (
            <ul className="grid gap-x-6 sm:grid-cols-2 xl:grid-cols-4">
              {servedEntries.map((entry) => <li key={entry.id} className="flex min-w-0 items-baseline justify-between gap-2 border-b py-2 text-sm"><span className="truncate font-medium">{entry.customerName}</span><span className="truncate text-xs text-muted-foreground">{serviceOf(entry) || 'Walk-in'}</span></li>)}
            </ul>
          ) : <p className="text-sm text-muted-foreground">No recently served walk-ins.</p>}
        </Section>
      </div>
    </PageContainer>
  );
}
