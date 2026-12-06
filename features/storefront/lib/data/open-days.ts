'use server';

import { storefrontClient } from '../config';
import type { StorefrontTimeSlot } from './availability';

export type OpenDay = { date: string; count: number; first: StorefrontTimeSlot | null; firstBarberId: string | null };

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 14;
const MAX_BARBERS = 12;
const MAX_CHECKS = 12;

/**
 * Open start times per shop day for one service, across the given barbers, in one request.
 * Returns null when the answer is unknown (a failed request is never "no times").
 */
export async function getOpenDays(serviceId: string, durationMinutes: number, barberIds: string[], dates: string[]): Promise<OpenDay[] | null> {
  const days = dates.filter((date) => DATE.test(date)).slice(0, MAX_DAYS);
  const barbers = barberIds.filter((id) => ID.test(id)).slice(0, MAX_BARBERS);
  const duration = Math.floor(Number(durationMinutes));
  if (!ID.test(serviceId) || !Number.isFinite(duration) || duration < 5 || !days.length || !barbers.length) return [];

  try {
    // At most MAX_CHECKS availability checks per request, so one visitor never ties up the server.
    const step = Math.max(1, Math.floor(MAX_CHECKS / barbers.length));
    const result: OpenDay[] = [];
    for (let start = 0; start < days.length; start += step) result.push(...await openDaysRequest(serviceId, duration, barbers, days.slice(start, start + step)));
    return result;
  } catch {
    return null;
  }
}

async function openDaysRequest(serviceId: string, duration: number, barbers: string[], days: string[]): Promise<OpenDay[]> {
  // Every value is passed as a variable; aliases only name the day and barber.
  const variables: Record<string, string | number> = { service: serviceId, duration };
  const declarations = ['$service: ID', '$duration: Int!'];
  days.forEach((date, index) => { variables[`d${index}`] = date; declarations.push(`$d${index}: String!`); });
  barbers.forEach((id, index) => { variables[`b${index}`] = id; declarations.push(`$b${index}: ID!`); });
  const fields = days.flatMap((_, day) => barbers.map((__, barber) => `d${day}b${barber}: checkBarberAvailability(barberId: $b${barber}, date: $d${day}, serviceDuration: $duration, serviceId: $service) { time startsAt available }`));

  const data = await storefrontClient.request<Record<string, { time: string; startsAt?: string | null; available: boolean }[]>>(`query OpenDays(${declarations.join(', ')}) { ${fields.join('\n')} }`, variables);
  return days.map((date, day) => {
    const starts = new Map<string, { label: string; barberId: string }>();
    barbers.forEach((barberId, barber) => {
      for (const slot of data[`d${day}b${barber}`] || []) {
        if (slot.available && typeof slot.startsAt === 'string' && !starts.has(slot.startsAt)) starts.set(slot.startsAt, { label: slot.time, barberId });
      }
    });
    const first = [...starts.keys()].sort()[0];
    return { date, count: starts.size, first: first ? { startsAt: first, label: starts.get(first)!.label } : null, firstBarberId: first ? starts.get(first)!.barberId : null };
  });
}
