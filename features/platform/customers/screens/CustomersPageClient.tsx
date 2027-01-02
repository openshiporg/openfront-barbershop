'use client';

import { useState, useTransition, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Plus, Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DrawerForm, Field } from '@/features/platform/lib/forms';
import { useCommandKey } from '@/features/platform/lib/useCommandKey';
import { cn } from '@/lib/utils';
import { Empty, Notice, Pager, Pill, PillLink, Restricted, Section, selectClass, StatusCell, StatusDot, Tag, Track, type Tone } from '@/features/platform/lib/ui';
import { Segmented } from '@/features/platform/booking/components/FloorKit';
import {
  addCustomerNoteAction,
  issueCustomerWaiverAction,
  manageMembershipAction,
  mergeCustomersAction,
  setCustomerConsentAction,
  updateCustomerProfileAction,
  updateCustomerStatusAction,
  type CustomerCommandResult,
  type CustomerHistoryItem,
  type CustomerStatus,
  type CustomersProjectionData,
  type MembershipPlanSummary,
} from '../actions/customers';
import { MergeCustomerButton, type MergeCandidate } from '../components/MergeCustomerButton';
import { formatPhone } from '@/features/platform/lib/phone';
import { emailKey, phoneKey } from '@/features/keystone/utils/customerDuplicates';

type RelationAccess = 'granted' | 'restricted';

type CustomersPageClientProps = {
  data: CustomersProjectionData;
  search: string;
  planSearch: string;
  initialCustomerId: string;
  missingCustomer?: boolean;
  merged?: boolean;
  openMerge?: boolean;
};

type Feedback = { tone: 'status' | 'alert'; text: string } | null;

function fullName(customer?: CustomerHistoryItem | null) {
  return customer?.fullName || [customer?.firstName, customer?.lastName].filter(Boolean).join(' ') || 'Customer';
}

function validDate(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

// Timestamps are shown in the shop's timezone, never the browser's.
function formatDateTime(value: string | null | undefined, timeZone: string, empty = 'Not recorded') {
  const date = validDate(value);
  if (!date) return empty;
  const day = new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric', year: 'numeric' }).format(date);
  const time = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(date);
  return `${day}, ${time}`;
}

function formatDay(value: string | null | undefined, timeZone: string, empty = 'Not recorded') {
  const date = validDate(value);
  if (!date) return empty;
  return new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

function formatMoney(cents?: number | null) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format((cents || 0) / 100);
}

function statusLabel(status?: string | null) {
  return status?.replace(/_/g, ' ') || 'unknown';
}

function listHref(listSlug: string, customerId: string) {
  const params = new URLSearchParams({ '!customer_is': JSON.stringify(customerId) });
  return `/dashboard/${listSlug}?${params.toString()}`;
}

function pageHref(search: string, page: number, planSearch: string) {
  const params = new URLSearchParams();
  if (search) params.set('q', search);
  if (planSearch) params.set('plans', planSearch);
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return `/dashboard/platform/customers${query ? `?${query}` : ''}`;
}

const customerTone: Record<CustomerStatus, Tone> = { active: 'live', vip: 'info', needs_attention: 'wait', blocked: 'alert', archived: 'off' };

function FeedbackMessage({ feedback }: { feedback: Feedback }) {
  return <div aria-live="polite">{feedback && <Notice tone={feedback.tone}>{feedback.text}</Notice>}</div>;
}

/** A form folded behind the action that needs it. */
function Reveal({ label, open, onToggle, children }: { label: ReactNode; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <div className="mt-3">
      {!open && <Pill size="sm" onClick={onToggle} aria-expanded={false}><Plus />{label}</Pill>}
      {open && <div className="space-y-3 rounded-[6px] border p-3">{children}</div>}
    </div>
  );
}

function ViewAll({ href, label }: { href: string; label: string }) {
  return <Link href={href} className="text-xs font-medium text-primary underline-offset-4 hover:underline">{label}</Link>;
}

export function CustomersPageClient({ data, search, planSearch, initialCustomerId, missingCustomer, merged, openMerge }: CustomersPageClientProps) {
  const [selectedId, setSelectedId] = useState(initialCustomerId);
  const { customers, timeZone, page, pageSize, total } = data;
  // Never fall back to another customer when the selection disappears.
  const selected = customers.find((customer) => customer.id === selectedId) || null;
  const pages = Math.ceil(total / pageSize);
  const firstIndex = total === 0 ? 0 : (page - 1) * pageSize + 1;
  // The directory and count are separate reads. A pinned profile isn't a match.
  const matches = customers.length - (data.requestedCustomerId ? 1 : 0);
  const lastIndex = (page - 1) * pageSize + matches;
  const pastEnd = matches === 0 && total > 0 && page > pages;
  const missingRows = matches === 0 && total > 0 && !pastEnd;
  const undercount = matches > 0 && lastIndex > total;
  const range = undercount ? '—' : matches > 0 ? `${firstIndex}–${lastIndex} of ${total}` : total;

  return (
    <div className="flex min-w-0 flex-col gap-6 px-4 pb-24 md:px-6">
      <form action="/dashboard/platform/customers" role="search" className="relative w-full max-w-xl">
        {planSearch && <input type="hidden" name="plans" value={planSearch} />}
        <label htmlFor="customer-search" className="sr-only">Find a customer</label>
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input id="customer-search" name="q" type="search" defaultValue={search} placeholder="Name, phone or email" className="h-10 w-full rounded-[6px] border bg-background pl-9 pr-16 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        {search && <Link href="/dashboard/platform/customers" className="absolute right-1.5 top-1/2 inline-flex h-7 -translate-y-1/2 items-center rounded-[6px] px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Clear</Link>}
      </form>

      <div className="grid min-w-0 grid-cols-1 items-start gap-8 xl:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <section aria-labelledby="customer-directory-heading" className="min-w-0 space-y-3">
          <h2 id="customer-directory-heading" className="text-sm font-semibold">{search ? 'Matches' : 'Customers'}<span className="ml-2 text-xs font-normal tabular-nums text-muted-foreground">{range}</span></h2>
          <div className="relative overflow-hidden rounded-[6px] border bg-background">
            <div aria-hidden="true" className="hidden h-9 grid-cols-[minmax(0,1fr)_7rem_6.5rem] items-center gap-3 border-b bg-muted/40 px-3 text-xs font-medium text-muted-foreground sm:grid">
              <span>Customer</span><span>Status</span><span className="text-right">Last visit</span>
            </div>
            <ul aria-label="Customers">
              {customers.map((customer) => {
                const isSelected = selected?.id === customer.id;
                return (
                  <li key={customer.id} className="border-b last:border-b-0">
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      aria-controls="customer-detail"
                      onClick={() => setSelectedId(customer.id)}
                      className={cn('grid min-h-11 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-2 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:grid-cols-[minmax(0,1fr)_7rem_6.5rem]', isSelected && 'bg-muted hover:bg-muted')}
                    >
                      <span className="min-w-0">
                        <span className={cn('block truncate', isSelected ? 'font-semibold' : 'font-medium')}>{fullName(customer)}</span>
                        <span className="block truncate text-xs text-muted-foreground">{formatPhone(customer.phone) || customer.email || 'No contact'}{data.requestedCustomerId === customer.id ? ' · requested record' : ''}</span>
                      </span>
                      <span className="hidden sm:block"><StatusCell tone={customerTone[customer.status as CustomerStatus] || 'off'}><span className="capitalize">{statusLabel(customer.status)}</span></StatusCell></span>
                      <span className="text-right text-xs tabular-nums text-muted-foreground">{formatDay(customer.lastVisitAt, timeZone, '—')}</span>
                    </button>
                  </li>
                );
              })}
              {pastEnd && (
                <li className="px-3 py-6 text-sm text-muted-foreground">
                  This page is no longer available.{' '}
                  <Link className="font-medium text-foreground underline underline-offset-4" href={pageHref(search, pages, planSearch)}>
                    {search ? 'Back to matches' : 'Back to customers'}
                  </Link>
                </li>
              )}
              {missingRows && <li className="px-3 py-6 text-sm text-muted-foreground">Customer list unavailable.</li>}
              {data.requestedCustomerId && matches === 0 && total === 0 && (
                <li className="px-3 py-6 text-sm text-muted-foreground">{search ? `No customers match “${search}”.` : 'No other customers to display.'}</li>
              )}
              {!customers.length && total === 0 && (
                <li className="px-3 py-6 text-sm text-muted-foreground">
                  {search ? <>No customers match “{search}”.</> : <>No customers yet.</>} <Link className="font-medium text-foreground underline underline-offset-4" href="/dashboard/platform/customers/new">Add a customer</Link>
                </li>
              )}
            </ul>
          </div>
          {undercount && page > 1 && (
            <nav aria-label="Customer pages" className="pt-3">
              <Track><PillLink size="sm" href={pageHref(search, page - 1, planSearch)}>Previous</PillLink></Track>
            </nav>
          )}
          {!pastEnd && !undercount && (
            <Pager label="Customer pages" page={page} pages={pages} prev={page > 1 ? pageHref(search, page - 1, planSearch) : null} next={page * pageSize < total ? pageHref(search, page + 1, planSearch) : null} />
          )}
        </section>

        <section id="customer-detail" aria-label={selected ? `Customer details: ${fullName(selected)}` : 'Customer details'} className="min-w-0">
          {selected
            ? <CustomerDetail key={selected.id} customer={selected} data={data} search={search} planSearch={planSearch} merged={merged && selected.id === initialCustomerId} openMerge={openMerge && selected.id === initialCustomerId} />
            : <div className="rounded-[6px] border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">{missingCustomer && !selectedId ? <>The requested customer is unavailable. <a className="underline" href="">Retry</a></> : customers.length ? 'Choose a customer.' : 'No customer selected.'}</div>}
        </section>
      </div>
    </div>
  );
}

// Keyed by customer id: every draft below belongs to exactly this customer and is
// discarded when the operator explicitly selects someone else.
function CustomerDetail({ customer, data, search, planSearch, merged, openMerge }: { customer: CustomerHistoryItem; data: CustomersProjectionData; search: string; planSearch: string; merged?: boolean; openMerge?: boolean }) {
  const { timeZone, historyPreviewLimit: limit } = data;
  const notesAccess: RelationAccess = data.notesAccess === 'granted' ? 'granted' : 'restricted';
  const appointmentsAccess: RelationAccess = data.appointmentsAccess === 'granted' ? 'granted' : 'restricted';
  const paymentsAccess: RelationAccess = data.paymentsAccess === 'granted' ? 'granted' : 'restricted';
  const membershipsAccess: RelationAccess = data.membershipsAccess === 'granted' ? 'granted' : 'restricted';
  const membershipPlans: MembershipPlanSummary[] | null = membershipsAccess === 'granted' ? data.membershipPlans ?? [] : null;

  const [noteBody, setNoteBody] = useState('');
  const [noteType, setNoteType] = useState('preference');
  const [membershipPlanId, setMembershipPlanId] = useState(membershipPlans?.[0]?.id || '');
  const [waiverTitle, setWaiverTitle] = useState('General service consent');
  const [waiverType, setWaiverType] = useState('general');
  const servicePackages = membershipsAccess === 'granted' ? data.servicePackages ?? [] : null;
  const [servicePackageId, setServicePackageId] = useState(servicePackages?.[0]?.id || '');
  const [profileFeedback, setProfileFeedback] = useState<Feedback>(merged ? { tone: 'status', text: 'Merged. Every appointment, note and payment is on this record now.' } : null);
  const [membershipFeedback, setMembershipFeedback] = useState<Feedback>(null);
  const [consentFeedback, setConsentFeedback] = useState<Feedback>(null);
  const [noteFeedback, setNoteFeedback] = useState<Feedback>(null);
  const [pending, startTransition] = useTransition();
  const [openForm, setOpenForm] = useState<'note' | 'sell' | 'waiver' | null>(planSearch ? 'sell' : null);
  const toggle = (form: 'note' | 'sell' | 'waiver') => setOpenForm((current) => (current === form ? null : form));

  const noteKey = useCommandKey(`customer-note:${customer.id}`);
  const membershipKey = useCommandKey(`customer-membership:${customer.id}`);
  const consentKey = useCommandKey(`customer-consent:${customer.id}`);
  const waiverKey = useCommandKey(`customer-waiver:${customer.id}`);
  const statusKey = useCommandKey(`customer-status:${customer.id}`);

  const interrupted = 'Connection interrupted. The change may have completed. Retry to confirm; the same request will be reused.';

  const run = <T,>(
    setFeedback: (value: Feedback) => void,
    command: () => Promise<CustomerCommandResult<T>>,
    verify: (data: T | null) => boolean,
    success: string,
    settle: () => void,
    onSuccess?: () => void,
  ) => {
    setFeedback(null);
    startTransition(async () => {
      try {
        const result = await command();
        if (!result.success) {
          setFeedback({ tone: 'alert', text: result.error || 'The change was not saved.' });
          return;
        }
        if (!verify(result.data)) {
          setFeedback({ tone: 'alert', text: 'The change reported success but could not be matched to this customer. Refresh before retrying.' });
          return;
        }
        settle();
        setFeedback({ tone: 'status', text: success });
        onSuccess?.();
      } catch {
        setFeedback({ tone: 'alert', text: interrupted });
      }
    });
  };

  const addNote = () => {
    const body = noteBody.trim();
    if (!body) return;
    const submitted = noteBody;
    const input = { customerId: customer.id, body, noteType };
    run(setNoteFeedback, () => addCustomerNoteAction({ ...input, idempotencyKey: noteKey.keyFor(input) }), (result) => Boolean(result?.id), 'Note added.', noteKey.settle,
      // Clear only the exact text that was submitted; newer typing is preserved.
      () => setNoteBody((current) => (current === submitted ? '' : current)));
  };

  const runMembership = (action: 'purchase' | 'purchase_package' | 'renew' | 'pause' | 'resume' | 'cancel', balanceId?: string) => {
    if (action === 'purchase' && !membershipPlanId) return;
    if (action === 'purchase_package' && !servicePackageId) return;
    const input = { action, customerId: customer.id, membershipPlanId: action === 'purchase' ? membershipPlanId : undefined, servicePackageId: action === 'purchase_package' ? servicePackageId : undefined, customerPackageId: balanceId };
    const labels = { purchase: 'Membership purchased with cash.', purchase_package: 'Package sold for cash.', renew: 'Membership renewed with cash.', pause: 'Membership paused.', resume: 'Membership resumed.', cancel: 'Membership cancelled.' } as const;
    run(setMembershipFeedback, () => manageMembershipAction({ ...input, idempotencyKey: membershipKey.keyFor(input) }), (result) => Boolean(result?.id) && (!balanceId || result?.id === balanceId), labels[action], membershipKey.settle);
  };

  const saveConsent = (acceptsMarketing: boolean, preferredContactMethod: string) => {
    const input = { customerId: customer.id, acceptsMarketing, preferredContactMethod };
    run(setConsentFeedback, () => setCustomerConsentAction({ ...input, idempotencyKey: consentKey.keyFor(input) }), (result) => result?.id === customer.id && result?.acceptsMarketing === acceptsMarketing, acceptsMarketing ? `Contact preference recorded by staff: ${statusLabel(preferredContactMethod)} marketing allowed.` : 'Contact preference recorded by staff: no marketing.', consentKey.settle);
  };

  const issueWaiver = () => {
    const title = waiverTitle.trim();
    if (!title) return;
    const input = { customerId: customer.id, title, waiverType, deliveryStatus: 'draft' as const };
    run(setConsentFeedback, () => issueCustomerWaiverAction({ ...input, idempotencyKey: waiverKey.keyFor(input) }), (result) => Boolean(result?.id),
      'Waiver record created. Nothing was sent; signature pending.',
      waiverKey.settle);
  };

  const updateStatus = (status: CustomerStatus) => {
    const input = { customerId: customer.id, status };
    run(setProfileFeedback, () => updateCustomerStatusAction({ ...input, idempotencyKey: statusKey.keyFor(input) }), (result) => result?.id === customer.id && result?.status === status, `Marked ${statusLabel(status)}.`, statusKey.settle);
  };

  const router = useRouter();
  const asCandidate = (row: CustomerHistoryItem): MergeCandidate => ({ id: row.id, name: fullName(row), phone: row.phone, email: row.email, visits: row.appointmentsCount, lastVisitAt: row.lastVisitAt, createdAt: row.createdAt });
  const mergeCandidates = data.customers.filter((other) => other.id !== customer.id).map(asCandidate);
  const [mergeSignal, setMergeSignal] = useState(openMerge ? 1 : 0);
  const duplicate = customer.possibleDuplicate;
  // When a matching record is already listed, the hint opens the dialog in place;
  // otherwise it searches by what matched so both records are listed, then opens it.
  const duplicateListed = Boolean(duplicate) && data.customers.some((other) => other.id !== customer.id && (
    (phoneKey(customer.phone) && phoneKey(other.phone) === phoneKey(customer.phone)) || (emailKey(customer.email) && emailKey(other.email) === emailKey(customer.email))));
  const duplicateHref = duplicate ? `/dashboard/platform/customers?${new URLSearchParams({ q: duplicate.search, customer: customer.id, merge: '1' }).toString()}` : '';
  const mergeInto = (keepCustomerId: string, idempotencyKey: string) => {
    setProfileFeedback(null);
    startTransition(async () => {
      const result = await mergeCustomersAction({ keepCustomerId, duplicateCustomerId: customer.id, idempotencyKey });
      if (!result.success) { setProfileFeedback({ tone: 'alert', text: result.error || interrupted }); return; }
      const params = new URLSearchParams({ customer: keepCustomerId, merged: '1' });
      if (search) params.set('q', search);
      router.push(`/dashboard/platform/customers?${params.toString()}`);
    });
  };

  const noteId = `note-body-${customer.id}`;
  const noteTypeId = `note-type-${customer.id}`;
  const waiverTitleId = `waiver-title-${customer.id}`;
  const waiverTypeId = `waiver-type-${customer.id}`;
  const packageSaleId = `package-sale-${customer.id}`;
  const planId = `membership-plan-${customer.id}`;

  const waiverTone = (waiver: NonNullable<CustomerHistoryItem['waivers']>[number]): Tone => (waiver.signedAt || waiver.status === 'signed' ? 'live' : ['draft', 'sent'].includes(waiver.status) ? 'wait' : 'off');

  const notesSection = (
    <Section id={`notes-${customer.id}`} title="Preferences & notes" count={notesAccess === 'granted' ? customer.notes?.length ?? 0 : undefined} actions={notesAccess === 'granted' ? <ViewAll href={listHref('customer-notes', customer.id)} label="All notes" /> : undefined}>
      <ul>
        {(customer.notes || []).map((note) => (
          <li key={note.id} className="border-b py-2.5 text-sm last:border-b-0">
            <div className="flex flex-wrap items-baseline justify-between gap-2"><Tag>{statusLabel(note.noteType)}</Tag><span className="text-xs tabular-nums text-muted-foreground">{formatDateTime(note.createdAt, timeZone)}</span></div>
            <p className="mt-1 whitespace-pre-wrap break-words">{note.body}</p>
            {note.appointment && <p className="mt-1 text-xs text-muted-foreground">{note.appointment.serviceTitleSnapshot || 'Appointment'} · {formatDateTime(note.appointment.startsAt, timeZone)}</p>}
          </li>
        ))}
      </ul>
      {notesAccess === 'restricted'
        ? <Restricted>Notes restricted for your role.</Restricted>
        : !customer.notes?.length && <Empty>No notes yet.</Empty>}
      {notesAccess === 'granted' && (customer.notes?.length || 0) >= limit && <p className="pt-2 text-xs text-muted-foreground">Latest {limit}</p>}
      {notesAccess === 'granted' && (
        <Reveal label="Add note" open={openForm === 'note'} onToggle={() => toggle('note')}>
          <div className="grid gap-1">
            <Label htmlFor={noteTypeId} className="text-xs text-muted-foreground">Type</Label>
            <select id={noteTypeId} value={noteType} onChange={(event) => setNoteType(event.target.value)} className={selectClass}>
              <option value="preference">Preference</option>
              <option value="formula">Formula / cut detail</option>
              <option value="service_issue">Service issue</option>
              <option value="general">General</option>
            </select>
          </div>
          <Label htmlFor={noteId} className="sr-only">Note</Label>
          <textarea id={noteId} value={noteBody} onChange={(event) => setNoteBody(event.target.value)} placeholder="Guard length, fade height, beard line…" className="min-h-24 w-full rounded-[6px] border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          <Track><Pill size="sm" variant="primary" disabled={pending || !noteBody.trim()} onClick={addNote}>Add note</Pill><Pill size="sm" onClick={() => setOpenForm(null)}>Close</Pill></Track>
          <FeedbackMessage feedback={noteFeedback} />
        </Reveal>
      )}
    </Section>
  );

  return (
    <div className="space-y-8">
      <div className="space-y-3 border-b pb-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-xl font-semibold tracking-tight">{fullName(customer)}</h2>
            <p className="text-sm text-muted-foreground">{formatPhone(customer.phone) || 'No phone'} · {customer.email || 'No email'} · prefers {statusLabel(customer.preferredContactMethod)}</p>
            {data.staffAccess === 'restricted'
              ? <p className="text-sm text-muted-foreground">Preferred barber restricted.</p>
              : customer.preferredBarber && <p className="text-sm">Preferred barber: <span className="font-medium">{customer.preferredBarber.displayName || 'Barber unavailable'}</span></p>}
            <p className="text-sm text-muted-foreground">Last visit {formatDay(customer.lastVisitAt, timeZone, 'not recorded')}</p>
            {duplicate && (
              <p data-possible-duplicate className="text-sm text-muted-foreground">
                Possible duplicate: {duplicate.count === 1 ? '1 other record shares' : `${duplicate.count} other records share`} this {duplicate.matchedOn}.{' '}
                {duplicateListed
                  ? <button type="button" onClick={() => setMergeSignal((value) => value + 1)} className="font-medium text-foreground underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Merge into…</button>
                  : <Link href={duplicateHref} className="font-medium text-foreground underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Merge into…</Link>}
              </p>
            )}
          </div>
          <Track>
            <DrawerForm trigger="Edit details" title={`Edit ${fullName(customer)}`} action={(form) => updateCustomerProfileAction(customer.id, form)}>
              <Field id="customer-first" label="First name"><Input id="customer-first" name="firstName" defaultValue={customer.firstName || ''} required maxLength={80} autoComplete="off" className="h-9 rounded-[6px]" /></Field>
              <Field id="customer-last" label="Last name"><Input id="customer-last" name="lastName" defaultValue={customer.lastName || ''} maxLength={80} autoComplete="off" className="h-9 rounded-[6px]" /></Field>
              <Field id="customer-phone" label="Phone"><Input id="customer-phone" name="phone" type="tel" defaultValue={customer.phone || ''} required maxLength={40} autoComplete="off" className="h-9 rounded-[6px]" /></Field>
              <Field id="customer-email" label="Email"><Input id="customer-email" name="email" type="email" defaultValue={customer.email || ''} maxLength={254} autoComplete="off" className="h-9 rounded-[6px]" /></Field>
            </DrawerForm>
            <MergeCustomerButton customerName={fullName(customer)} current={asCandidate(customer)} candidates={mergeCandidates} timeZone={timeZone} openSignal={mergeSignal} disabled={pending} onConfirm={mergeInto} />
          </Track>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">Status</span>
          <Segmented
            label={`Status for ${fullName(customer)}`}
            value={(customer.status || 'active') as CustomerStatus}
            disabled={pending}
            onChange={(status) => { if (status !== customer.status) updateStatus(status); }}
            options={(['active', 'vip', 'needs_attention', 'blocked', 'archived'] as CustomerStatus[]).map((status) => ({ value: status, label: <span className="capitalize"><StatusDot tone={customerTone[status]} className="mr-1.5" />{status === 'vip' ? 'VIP' : statusLabel(status)}</span> }))}
          />
        </div>
        <FeedbackMessage feedback={profileFeedback} />
      </div>

      <div className="grid min-w-0 gap-8 lg:grid-cols-2">
        {notesSection}

        <Section id={`visits-${customer.id}`} title="Visit history" count={appointmentsAccess === 'granted' ? customer.appointments?.length ?? 0 : undefined} actions={appointmentsAccess === 'granted' ? <ViewAll href={listHref('appointments', customer.id)} label="All visits" /> : undefined}>
          {appointmentsAccess === 'restricted' && <Restricted>Visit history restricted for your role.</Restricted>}
          <ul>
            {(customer.appointments || []).map((appointment) => (
              <li key={appointment.id} className="border-b py-2.5 text-sm last:border-b-0">
                <div className="flex items-baseline justify-between gap-3"><strong className="min-w-0 truncate font-medium">{appointment.serviceTitleSnapshot || 'Service label not recorded'}</strong><span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatDay(appointment.startsAt, timeZone)}</span></div>
                <p className="text-xs text-muted-foreground">{appointment.barberNameSnapshot || 'Barber not recorded'} · {statusLabel(appointment.status)}{appointment.paymentStatus && appointment.paymentStatus !== 'not_required' ? ` · ${statusLabel(appointment.paymentStatus)}` : ''}</p>
                {appointment.transaction && (
                  <p className="mt-1 text-xs">
                    <span className="tabular-nums">{appointment.transaction.formattedTotal || formatMoney(appointment.transaction.total)}</span> {statusLabel(appointment.transaction.paymentMethod)} ·{' '}
                    <Link className="font-medium underline-offset-4 hover:underline" href={`/dashboard/checkout-transactions/${appointment.transaction.id}`}>Receipt</Link>
                  </p>
                )}
              </li>
            ))}
          </ul>
          {appointmentsAccess === 'granted' && paymentsAccess === 'restricted' && Boolean(customer.appointments?.length) && <p className="text-xs text-muted-foreground">Payment details restricted.</p>}
          {appointmentsAccess === 'granted' && !customer.appointments?.length && <Empty>No visits yet.</Empty>}
          {appointmentsAccess === 'granted' && (customer.appointments?.length || 0) >= limit && <p className="pt-2 text-xs text-muted-foreground">Latest {limit}</p>}
          {paymentsAccess === 'granted' && <p className="pt-2"><ViewAll href={listHref('checkout-transactions', customer.id)} label="All receipts" /></p>}
        </Section>
      </div>

      <div className="grid min-w-0 gap-8 lg:grid-cols-2">
        <Section id={`balances-${customer.id}`} title="Memberships & packages" count={membershipsAccess === 'granted' ? customer.packageBalances?.length ?? 0 : undefined} actions={membershipsAccess === 'granted' ? <ViewAll href={listHref('customer-packages', customer.id)} label="All balances" /> : undefined}>
          <ul>
            {(customer.packageBalances || []).map((balance) => {
              const renewable = Boolean(balance.membershipPlan) && ['active', 'paused', 'expired', 'used_up'].includes(String(balance.status));
              return (
                <li key={balance.id} className="border-b py-2.5 text-sm last:border-b-0">
                  <div className="flex items-baseline justify-between gap-3">
                    <strong className="min-w-0 truncate font-medium">{balance.servicePackage?.name || balance.membershipPlan?.name || 'Balance'}</strong>
                    <span className="shrink-0 text-xs tabular-nums">{balance.remainingVisits ?? 0} left</span>
                  </div>
                  <p className="text-xs text-muted-foreground"><StatusDot tone={balance.status === 'active' ? 'live' : balance.status === 'paused' ? 'wait' : 'off'} className="mr-1.5" />{statusLabel(balance.status)}{balance.expiresAt ? ` · ${balance.status === 'expired' ? 'expired' : 'expires'} ${formatDay(balance.expiresAt, timeZone)}` : ''}</p>
                  {balance.membershipPlan && (renewable || ['active', 'paused'].includes(String(balance.status))) && (
                    <Track wrap className="mt-2">
                      {renewable && paymentsAccess === 'granted' && <Pill size="sm" disabled={pending} onClick={() => runMembership('renew', balance.id)}>Renew · {formatMoney(balance.membershipPlan.price)} cash</Pill>}
                      {balance.status === 'active' && <Pill size="sm" disabled={pending} onClick={() => runMembership('pause', balance.id)}>Pause</Pill>}
                      {balance.status === 'paused' && <Pill size="sm" disabled={pending} onClick={() => runMembership('resume', balance.id)}>Resume</Pill>}
                      {['active', 'paused'].includes(String(balance.status)) && <Pill size="sm" variant="danger" disabled={pending} onClick={() => runMembership('cancel', balance.id)}>Cancel</Pill>}
                    </Track>
                  )}
                </li>
              );
            })}
          </ul>
          {membershipsAccess === 'restricted' && <Restricted>Membership details restricted for your role.</Restricted>}
          {membershipsAccess === 'granted' && !customer.packageBalances?.length && <Empty>No package or membership balance.</Empty>}
          {membershipsAccess === 'granted' && membershipPlans && (
            <Reveal label="Sell membership or package" open={openForm === 'sell'} onToggle={() => toggle('sell')}>
              <form action="/dashboard/platform/customers" className="relative" role="search">
                {search && <input type="hidden" name="q" value={search} />}
                <input type="hidden" name="customer" value={customer.id} />
                <Label htmlFor={`plan-search-${customer.id}`} className="sr-only">Find a plan or package</Label>
                <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <input id={`plan-search-${customer.id}`} name="plans" type="search" defaultValue={planSearch} placeholder="Find a plan, then Enter" className="h-9 w-full rounded-[6px] border bg-background pl-8 pr-3 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
              </form>
              {membershipPlans.length > 0 ? (
                <div className="grid gap-1">
                  <Label htmlFor={planId} className="text-xs text-muted-foreground">Membership</Label>
                  <div className="flex flex-wrap items-center gap-2">
                    <select id={planId} value={membershipPlanId} onChange={(event) => setMembershipPlanId(event.target.value)} className={`${selectClass} min-w-48 flex-1`}>
                      {membershipPlans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name} · {formatMoney(plan.price)} / {statusLabel(plan.billingInterval)}</option>)}
                    </select>
                    <Pill size="sm" variant="primary" disabled={pending || !membershipPlanId || paymentsAccess !== 'granted'} onClick={() => runMembership('purchase')}>Sell · cash</Pill>
                  </div>
                </div>
              ) : <p className="text-xs text-muted-foreground">{planSearch ? `No active plans match “${planSearch}”.` : 'No active membership plans.'}</p>}
              {data.membershipPlansTruncated && <p className="text-xs text-muted-foreground">More plans match. Narrow the search.</p>}
              {servicePackages && servicePackages.length > 0 && (
                <div className="grid gap-1">
                  <Label htmlFor={packageSaleId} className="text-xs text-muted-foreground">Package</Label>
                  <div className="flex flex-wrap items-center gap-2">
                    <select id={packageSaleId} value={servicePackageId} onChange={(event) => setServicePackageId(event.target.value)} className={`${selectClass} min-w-48 flex-1`}>
                      {servicePackages.map((pkg) => <option key={pkg.id} value={pkg.id}>{pkg.name} · {pkg.visits} visit{pkg.visits === 1 ? '' : 's'} · {formatMoney(pkg.price)}</option>)}
                    </select>
                    <Pill size="sm" variant="primary" disabled={pending || !servicePackageId || paymentsAccess !== 'granted'} onClick={() => runMembership('purchase_package')}>Sell · cash</Pill>
                  </div>
                  {data.servicePackagesTruncated && <p className="text-xs text-muted-foreground">More packages match. Narrow the search.</p>}
                </div>
              )}
              {paymentsAccess !== 'granted' && <p className="text-xs text-muted-foreground"><StatusDot tone="off" />Selling needs payment access.</p>}
              <div className="flex items-center justify-between gap-2"><p className="text-xs text-muted-foreground">Cash only.</p><Pill size="sm" onClick={() => setOpenForm(null)}>Close</Pill></div>
            </Reveal>
          )}
          <div className="mt-3"><FeedbackMessage feedback={membershipFeedback} /></div>
        </Section>

        <Section id={`consent-${customer.id}`} title="Consent & waivers" actions={<ViewAll href={listHref('waiver-forms', customer.id)} label="All waivers" />}>
          <p className="text-sm"><StatusDot tone={customer.acceptsMarketing ? 'live' : 'off'} />{customer.acceptsMarketing ? `Marketing allowed via ${statusLabel(customer.preferredContactMethod)}` : 'No marketing'} <span className="text-xs text-muted-foreground">· staff-recorded</span></p>
          <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Record the customer's contact preference">
            <Pill size="sm" variant="flat" disabled={pending} onClick={() => saveConsent(true, 'sms')}>Prefers SMS</Pill>
            <Pill size="sm" variant="flat" disabled={pending} onClick={() => saveConsent(true, 'email')}>Prefers email</Pill>
            <Pill size="sm" variant="flat" disabled={pending} onClick={() => saveConsent(false, customer.preferredContactMethod || 'sms')}>Declines marketing</Pill>
          </div>
          <ul className="mt-3">
            {(customer.waivers || []).map((waiver) => <li key={waiver.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b py-2 text-sm last:border-b-0"><span className="min-w-0 break-words"><StatusDot tone={waiverTone(waiver)} />{waiver.title} <span className="text-xs text-muted-foreground">{statusLabel(waiver.waiverType)}</span></span><span className="text-xs text-muted-foreground">{waiver.signedAt || waiver.status === 'signed' ? `signed${waiver.signedAt ? ` ${formatDay(waiver.signedAt, timeZone)}` : ''}` : ['draft', 'sent'].includes(waiver.status) ? 'awaiting signature' : statusLabel(waiver.status)}</span></li>)}
          </ul>
          {!customer.waivers?.length && <Empty>No waivers on record.</Empty>}
          <Reveal label="New waiver record" open={openForm === 'waiver'} onToggle={() => toggle('waiver')}>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1">
                <Label htmlFor={waiverTitleId} className="text-xs text-muted-foreground">Waiver title</Label>
                <Input id={waiverTitleId} className="rounded-[6px]" value={waiverTitle} maxLength={200} onChange={(event) => setWaiverTitle(event.target.value)} />
              </div>
              <div className="grid gap-1">
                <Label htmlFor={waiverTypeId} className="text-xs text-muted-foreground">Waiver type</Label>
                <select id={waiverTypeId} value={waiverType} onChange={(event) => setWaiverType(event.target.value)} className={selectClass}>
                  <option value="general">General</option>
                  <option value="minor_consent">Minor consent</option>
                  <option value="chemical_service">Chemical service</option>
                  <option value="photo_release">Photo release</option>
                </select>
              </div>
            </div>
            <Track><Pill size="sm" variant="primary" disabled={pending || !waiverTitle.trim()} onClick={issueWaiver}>Create waiver record</Pill><Pill size="sm" onClick={() => setOpenForm(null)}>Close</Pill></Track>
          </Reveal>
          <div className="mt-3"><FeedbackMessage feedback={consentFeedback} /></div>
        </Section>
      </div>
    </div>
  );
}
