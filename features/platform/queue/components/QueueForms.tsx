'use client';

import { useEffect, useId, useMemo, useState, useTransition } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useCommandKey } from '@/features/platform/lib/useCommandKey';
import { Notice, Pill, selectClass as kitSelectClass, Track } from '@/features/platform/lib/ui';
import { assignQueueEntryAction, createStaffQueueEntryAction, type QueueBarberOption, type QueueServiceOption } from '../actions/queue';

const selectClass = kitSelectClass;

function eligibleBarbers(barbers: QueueBarberOption[], service?: QueueServiceOption) {
  return barbers.filter((barber) => !service?.specialistIds.length || service.specialistIds.includes(barber.id));
}

export function AddWalkInForm({ services, barbers, onSaving, onClose }: { services: QueueServiceOption[]; barbers: QueueBarberOption[]; onSaving: (saving: boolean) => void; onClose: () => void }) {
  const id = useId();
  const { keyFor, settle } = useCommandKey('staff-queue-add');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [partySize, setPartySize] = useState('1');
  const [wait, setWait] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [barberId, setBarberId] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const service = services.find((item) => item.id === serviceId);
  const barberOptions = useMemo(() => eligibleBarbers(barbers, service), [barbers, service]);
  // Kept when the service changes. If they do not do the new one, staff see that rather than a silent switch to "Any barber".
  const barberUnavailable = Boolean(barberId) && !barberOptions.some((item) => item.id === barberId);

  // The field to correct. Pressing Add again with the same mistake changes no text, so each refusal also moves there, and the field reads out the reason.
  const [invalid, setInvalid] = useState<{ field: string } | null>(null);
  useEffect(() => { if (invalid) document.getElementById(`${id}-${invalid.field}`)?.focus(); }, [id, invalid]);
  const refuse = (field: string, text: string) => { setError(text); setInvalid({ field }); };
  const described = (field: string) => (invalid?.field === field ? `${id}-message` : undefined);

  const submit = () => {
    setError(null); setStatus(null); setInvalid(null);
    const size = Number(partySize); const minutes = wait.trim() === '' ? null : Number(wait);
    if (name.trim().length < 2) { refuse('name', 'Enter the guest’s name.'); return; }
    if (phone.trim() && phone.replace(/\D/g, '').length < 7) { refuse('phone', 'Enter a phone number with at least 7 digits, or leave it blank.'); return; }
    if (!Number.isInteger(size) || size < 1 || size > 8) { refuse('party', 'Party size must be a whole number from 1 to 8.'); return; }
    if (minutes !== null && (!Number.isInteger(minutes) || minutes < 0 || minutes > 480)) { refuse('wait', 'Quoted wait must be a whole number of minutes from 0 to 480, or blank for no estimate.'); return; }
    if (barberUnavailable) { refuse('barber', 'That barber is not available for this service. Choose another barber or Any barber.'); return; }
    const input = { customerName: name.trim(), phone: phone.trim(), partySize: size, requestedServiceId: serviceId || undefined, requestedBarberId: barberId || undefined, notes: notes.trim(), quotedWaitMinutes: minutes };
    const key = keyFor(input);
    onSaving(true);
    startTransition(async () => {
      try {
        const result = await createStaffQueueEntryAction(input, key);
        if (!result.success || typeof result.data?.queueEntryId !== 'string') { setError(result.error || 'The walk-in could not be confirmed. Refresh the queue before retrying.'); return; }
        settle();
        setStatus(result.data?.replayed ? 'This guest was already added; no duplicate was created.' : `${input.customerName} added to the queue.`);
        setName(''); setPhone(''); setPartySize('1'); setWait(''); setNotes(''); setServiceId(''); setBarberId('');
      } catch {
        setError('Connection interrupted. The guest may have been added. Submit again without changes to check; it will not create a duplicate.');
      } finally {
        onSaving(false);
      }
    });
  };

  return (
    <div className="space-y-3">
      {/* Locked while saving: a success clears these fields, and a retry needs exactly what was sent. */}
      <fieldset disabled={pending} className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="grid gap-1"><Label htmlFor={`${id}-name`}>Guest name</Label><Input className="rounded-[6px]" id={`${id}-name`} aria-describedby={described('name')} value={name} maxLength={120} onChange={(event) => setName(event.target.value)} /></div>
        <div className="grid gap-1"><Label htmlFor={`${id}-phone`}>Phone (optional)</Label><Input className="rounded-[6px]" id={`${id}-phone`} aria-describedby={described('phone')} value={phone} maxLength={40} inputMode="tel" onChange={(event) => setPhone(event.target.value)} /></div>
        <div className="grid gap-1"><Label htmlFor={`${id}-party`}>Party size</Label><Input className="rounded-[6px]" id={`${id}-party`} aria-describedby={described('party')} value={partySize} inputMode="numeric" onChange={(event) => setPartySize(event.target.value)} /></div>
        <div className="grid gap-1">
          <Label htmlFor={`${id}-service`}>Service</Label>
          <select id={`${id}-service`} className={selectClass} value={serviceId} onChange={(event) => setServiceId(event.target.value)}>
            <option value="">Decide later</option>
            {serviceId && !service && <option value={serviceId} disabled>Service (unavailable)</option>}
            {services.map((item) => <option key={item.id} value={item.id}>{item.name || 'Service'}</option>)}
          </select>
        </div>
        <div className="grid gap-1">
          <Label htmlFor={`${id}-barber`}>Barber</Label>
          <select id={`${id}-barber`} aria-describedby={described('barber')} className={selectClass} value={barberId} onChange={(event) => setBarberId(event.target.value)}>
            <option value="">Any barber</option>
            {barberUnavailable && <option value={barberId} disabled>{barbers.find((item) => item.id === barberId)?.displayName || 'Barber'} (unavailable)</option>}
            {barberOptions.map((item) => <option key={item.id} value={item.id}>{item.displayName || 'Barber'}</option>)}
          </select>
        </div>
        <div className="grid gap-1"><Label htmlFor={`${id}-wait`}>Quoted wait, min (optional)</Label><Input className="rounded-[6px]" id={`${id}-wait`} aria-describedby={described('wait')} value={wait} inputMode="numeric" onChange={(event) => setWait(event.target.value)} /></div>
        <div className="grid gap-1 sm:col-span-2 lg:col-span-3"><Label htmlFor={`${id}-notes`}>Notes (optional)</Label><Input className="rounded-[6px]" id={`${id}-notes`} value={notes} maxLength={1000} onChange={(event) => setNotes(event.target.value)} /></div>
      </fieldset>
      <Track>
        <Pill variant="primary" disabled={pending} onClick={submit}>{pending ? 'Adding…' : 'Add to queue'}</Pill>
        <Pill disabled={pending} onClick={onClose}>Close</Pill>
      </Track>
      <div id={`${id}-message`} aria-live="polite">
        {error && <Notice tone="alert">{error}</Notice>}
        {status && <Notice>{status}</Notice>}
      </div>
    </div>
  );
}

/** A change not yet on the guest: only picked, or being saved. */
export type ChangeDraft = 'unsaved' | 'saving' | null;

export function AssignQueueEntryForm({ queueEntryId, currentServiceId, currentBarberId, currentBarberName, services, barbers, onDraft, onClose }: { queueEntryId: string; currentServiceId?: string | null; currentBarberId?: string | null; currentBarberName?: string | null; services: QueueServiceOption[]; barbers: QueueBarberOption[]; onDraft: (draft: ChangeDraft) => void; onClose: () => void }) {
  const id = useId();
  const { keyFor, settle } = useCommandKey(`staff-queue-assign:${queueEntryId}`);
  const [serviceId, setServiceId] = useState(currentServiceId || '');
  const [barberId, setBarberId] = useState(currentBarberId || '');
  const [error, setError] = useState<string | null>(null);
  // What was last saved, so the confirmation goes once the form shows another choice.
  const [saved, setSaved] = useState<{ serviceId: string; barberId: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const service = services.find((item) => item.id === serviceId);
  const barberOptions = useMemo(() => eligibleBarbers(barbers, service), [barbers, service]);

  // The guest's barber may since have stopped taking bookings or this service. Show that, so "Any barber" is only ever a choice.
  const barberUnavailable = Boolean(barberId) && !barberOptions.some((item) => item.id === barberId);

  const draft: ChangeDraft = pending ? 'saving' : serviceId !== (currentServiceId || '') || barberId !== (currentBarberId || '') ? 'unsaved' : null;
  useEffect(() => { onDraft(draft); return () => onDraft(null); }, [draft, onDraft]);

  const submit = () => {
    setError(null); setSaved(null);
    if (!serviceId) { setError('Choose a service.'); return; }
    if (barberUnavailable) { setError('That barber is not available for this service. Choose another barber or Any barber.'); return; }
    const input = { queueEntryId, requestedServiceId: serviceId, requestedBarberId: barberId || undefined };
    const key = keyFor(input);
    startTransition(async () => {
      try {
        const result = await assignQueueEntryAction(input, key);
        if (!result.success || result.data?.queueEntryId !== queueEntryId) { setError(result.error || 'The change could not be confirmed. Refresh the queue before retrying.'); return; }
        settle();
        setSaved({ serviceId, barberId });
      } catch {
        setError('Connection interrupted. The change may have been saved. Submit again without edits to check.');
      }
    });
  };

  return (
    <div className="mt-3 space-y-2 border-t pt-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="grid gap-1">
          <Label htmlFor={`${id}-service`}>Service</Label>
          <select id={`${id}-service`} className={selectClass} value={serviceId} onChange={(event) => setServiceId(event.target.value)}>
            <option value="">Choose a service</option>
            {serviceId && !service && <option value={serviceId} disabled>Service (unavailable)</option>}
            {services.map((item) => <option key={item.id} value={item.id}>{item.name || 'Service'}</option>)}
          </select>
        </div>
        <div className="grid gap-1">
          <Label htmlFor={`${id}-barber`}>Barber</Label>
          <select id={`${id}-barber`} className={selectClass} value={barberId} onChange={(event) => setBarberId(event.target.value)}>
            <option value="">Any barber</option>
            {barberUnavailable && <option value={barberId} disabled>{barbers.find((item) => item.id === barberId)?.displayName || (barberId === currentBarberId && currentBarberName) || 'Barber'} (unavailable)</option>}
            {barberOptions.map((item) => <option key={item.id} value={item.id}>{item.displayName || 'Barber'}{item.chairNumber ? ` · Chair ${item.chairNumber}` : ''}</option>)}
          </select>
        </div>
      </div>
      <Track>
        <Pill size="sm" variant="primary" disabled={pending} onClick={submit}>{pending ? 'Saving…' : 'Save'}</Pill>
        <Pill size="sm" disabled={pending} onClick={onClose}>Close</Pill>
      </Track>
      <div aria-live="polite">
        {error && <Notice tone="alert">{error}</Notice>}
        {service && !barberUnavailable && saved?.serviceId === serviceId && saved.barberId === barberId && <Notice>Service and barber saved.</Notice>}
      </div>
    </div>
  );
}
