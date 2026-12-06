import { Suspense } from 'react';
import Link from 'next/link';
import { BarberCard } from '../components/BarberCard';
import { getAllBarbers, getAllServices, type StorefrontService } from '../lib/data/services';
import { getOpenDays } from '../lib/data/open-days';
import { getOnlineDepositsEnabled } from '../lib/data/deposits';
import { shopDateKey } from '../../shared/shop-time';
import { getPublicStorefrontSettings } from '../lib/data/settings';
import { getStorefrontOnNowBarberIds } from '../lib/data/queue';
import { StorefrontShell } from './StorefrontShell';

/** The next seven shop days, today first. */
function weekAhead(timeZone: string) {
  try {
    const today = shopDateKey(new Date(), timeZone);
    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date(`${today}T12:00:00Z`);
      date.setUTCDate(date.getUTCDate() + index);
      return date.toISOString().slice(0, 10);
    });
  } catch { return []; }
}

function dayWord(date: string, days: string[]) {
  if (date === days[0]) return 'Today';
  if (date === days[1]) return 'Tomorrow';
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${date}T12:00:00Z`));
}

async function NextOpen({ barberId, all }: { barberId: string; all: Promise<Map<string, string>> }) {
  const label = (await all.catch(() => null))?.get(barberId);
  return label ? <p className="sf-chair-next"><span>Next open</span>{label}</p> : null;
}

export default async function BarbersPage() {
  const [barbers, settings, onNowIds, services, onlineDeposits] = await Promise.all([getAllBarbers(), getPublicStorefrontSettings(), getStorefrontOnNowBarberIds(), getAllServices().catch(() => [] as StorefrontService[]), getOnlineDepositsEnabled()]);
  if (!settings) return <StorefrontShell><></></StorefrontShell>;

  // Each barber's earliest open start this week, for the shortest service they can be booked for online.
  // Looked up after the page is sent, one barber at a time, so the page never waits on it.
  const days = weekAhead(settings.timezone);
  const nextOpen = (async () => {
    const found = new Map<string, string>();
    for (const barber of barbers) {
      const service = services
        .filter((item) => (!item.depositRequired || onlineDeposits) && (!item.specialists?.length || item.specialists.some((specialist) => specialist.id === barber.id)))
        .sort((x, y) => x.durationMinutes - y.durationMinutes)[0];
      if (!service || !days.length) continue;
      const first = (await getOpenDays(service.id, service.durationMinutes, [barber.id], days))?.find((day) => day.first);
      if (first?.first) found.set(barber.id, `${dayWord(first.date, days)} · ${first.first.label}`);
    }
    return found;
  })();

  return (
    <StorefrontShell>
      <main id="main-content">
        <section className="sf-container sf-page-head">
          <div className="sf-page-head-row">
            <h1 className="sf-display">Barbers</h1>
            <div className="sf-actions">
              <Link href="/queue" className="sf-btn">Join the line</Link>
              <Link href="/book" className="sf-btn is-primary">Book first available</Link>
            </div>
          </div>
          <p className="sf-lead">{barbers.length} {barbers.length === 1 ? 'chair' : 'chairs'}. Pick a barber to see their week and what they cut.</p>
        </section>

        <section className="sf-container sf-section is-tight">
          {barbers.length ? (
            <div className="sf-chair-grid">
              {barbers.map((barber, index) => <BarberCard key={barber.id} barber={barber} priority={index < 3} onFloor={onNowIds ? onNowIds.includes(barber.id) : undefined} nextOpen={<Suspense fallback={null}><NextOpen barberId={barber.id} all={nextOpen} /></Suspense>} />)}
            </div>
          ) : (
            <p className="sf-muted">No barbers listed online.</p>
          )}
        </section>
      </main>
    </StorefrontShell>
  );
}
