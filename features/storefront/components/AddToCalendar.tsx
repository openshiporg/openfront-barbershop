'use client';

import { CalendarPlus } from 'lucide-react';

type AddToCalendarProps = {
  /** Stable id, so adding the same visit twice updates it instead of duplicating it. */
  uid: string;
  title: string;
  startsAt: string;
  durationMinutes: number;
  location?: string | null;
  details?: string | null;
  url?: string | null;
  className?: string;
};

const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const text = (value: string) => value.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');

/** Saves the visit as a calendar file (.ics), which Apple, Google and Outlook calendars all open. */
export function AddToCalendar({ uid, title, startsAt, durationMinutes, location, details, url, className = 'sf-btn' }: AddToCalendarProps) {
  const start = new Date(startsAt);
  if (Number.isNaN(start.getTime()) || !(durationMinutes > 0)) return null;

  const save = () => {
    const end = new Date(start.getTime() + durationMinutes * 60_000);
    const lines = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Openfront//Barbershop//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      `UID:${text(uid)}@${window.location.hostname}`,
      `DTSTAMP:${stamp(new Date())}`,
      `DTSTART:${stamp(start)}`,
      `DTEND:${stamp(end)}`,
      `SUMMARY:${text(title)}`,
      location ? `LOCATION:${text(location)}` : '',
      details ? `DESCRIPTION:${text(details)}` : '',
      url ? `URL:${url}` : '',
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${text(title)}`, 'TRIGGER:-PT1H', 'END:VALARM',
      'END:VEVENT', 'END:VCALENDAR',
    ].filter(Boolean);
    const href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = href;
    link.download = 'appointment.ics';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
  };

  return <button type="button" onClick={save} className={className}><CalendarPlus aria-hidden="true" className="size-[1.1em]" />Add to calendar</button>;
}
