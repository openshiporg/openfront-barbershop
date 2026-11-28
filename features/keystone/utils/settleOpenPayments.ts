import type { Prisma, PrismaClient } from '@prisma/client';

import { reconcileSessionInTransaction } from '../mutations/reconcilePaymentSession';
import { settleGiftCard } from '../mutations/giftCards';
import { settleProductOrder } from '../mutations/productOrders';
import { getPaymentStatus, isOfflinePaymentProvider } from './paymentProviderAdapter';
import { runSerializableTransaction } from './serializableTransaction';
import { buildCommandReceipt, recordCommandReceipt } from './commandReceipt';
import { closeOpenDepositSessions, expireClosedCheckouts, sweepStalePaymentSessions } from './expireStalePaymentSessions';

/**
 * Server-side settlement without a webhook (the shared Stripe account has no endpoint slot for this site):
 * every open Checkout is read back from Stripe and a paid one is recorded through the same code the return
 * page and "Check with Stripe" use. Idempotent: each path claims the session once (status guard + event key).
 * Runs in the web process once a minute (instrumentation.ts); it is not a separate worker service.
 */
const RECENT_MS = 25 * 3600_000;
/** An online booking that owes a deposit holds its time this long. Unpaid after that, the time goes back on sale. */
export const DEPOSIT_HOLD_MINUTES = 30;
// Arbitrary constant naming the settle job in pg advisory locks.
const SETTLE_LOCK_KEY = 7_301_122_001;

export async function settleOpenPayments(prisma: PrismaClient) {
  const open = await prisma.paymentSession.findMany({
    where: { status: 'pending', providerPaymentId: { not: '' }, createdAt: { gt: new Date(Date.now() - RECENT_MS) } },
    include: { paymentProvider: { select: { code: true } }, from_GiftCard_paymentSession: { select: { id: true }, take: 1 } },
    orderBy: { createdAt: 'desc' }, take: 40,
  });
  let settled = 0;
  for (const session of open) {
    if (!session.paymentProvider || isOfflinePaymentProvider(session.paymentProvider)) continue;
    const purpose = String((session.metadata as Record<string, unknown> | null)?.purpose || '');
    try {
      if (purpose === 'product_order') { if ((await settleProductOrder(prisma, session.id)).status === 'captured') settled += 1; continue; }
      if (purpose === 'gift_card') { const card = session.from_GiftCard_paymentSession[0]; if (card && (await settleGiftCard(prisma, card.id)).status === 'active') settled += 1; continue; }
      // The desk card screen records its own sale with the ticket; deposits are settled here.
      if (purpose === 'desk_card' || !session.appointmentId) continue;
      const remote = await getPaymentStatus({ provider: { code: session.paymentProvider.code }, paymentId: session.providerPaymentId }) as { status?: string };
      if (remote.status !== 'captured' && remote.status !== 'paid' && remote.status !== 'succeeded') continue;
      const row = await runSerializableTransaction(prisma, (client) => reconcileSessionInTransaction(client as Prisma.TransactionClient, {
        shopId: session.shopId, paymentSessionId: session.id, eventKey: `payment-reconciliation:auto:${session.id}:captured:v1`, actorId: null,
      }));
      if (row.changed) settled += 1;
    } catch (error) {
      console.error('Payment settle skipped', session.id, error instanceof Error ? error.message : error);
    }
  }
  await releaseUnpaidDepositHolds(prisma).catch((error) => console.error('Deposit hold release failed:', error instanceof Error ? error.message : error));
  // Expired, unpaid checkouts are closed on the existing schedule.
  const shops = await prisma.shop.findMany({ select: { id: true } });
  for (const shop of shops) await sweepStalePaymentSessions(prisma, shop.id).catch(() => undefined);
  return settled;
}

/**
 * Booksy and Squire take the deposit while booking, so an unpaid booking never holds a chair. Here the guest books
 * first and pays on Stripe next, so a request whose deposit is still unpaid after the hold window is cancelled and
 * its time offered again. Stripe is asked first; a paid checkout is left for the settle run above.
 */
export async function releaseUnpaidDepositHolds(prisma: PrismaClient, now = new Date()) {
  const held = await prisma.appointment.findMany({
    where: { status: 'requested', paymentStatus: 'deposit_due', source: 'online', createdAt: { lt: new Date(now.getTime() - DEPOSIT_HOLD_MINUTES * 60_000) } },
    select: { id: true, shopId: true }, orderBy: { createdAt: 'asc' }, take: 25,
  });
  let released = 0;
  for (const appointment of held) {
    try {
      const open = await prisma.paymentSession.findMany({ where: { appointmentId: appointment.id, status: 'pending' }, include: { paymentProvider: { select: { code: true } } } });
      let paid = false;
      for (const session of open) {
        if (!session.paymentProvider || isOfflinePaymentProvider(session.paymentProvider) || !session.providerPaymentId) continue;
        const remote = await getPaymentStatus({ provider: { code: session.paymentProvider.code }, paymentId: session.providerPaymentId }) as { status?: string };
        if (remote.status === 'captured') { paid = true; break; }
      }
      if (paid) continue;
      const checkouts = await prisma.$transaction(async (tx) => {
        const moved = await tx.appointment.updateMany({ where: { id: appointment.id, status: 'requested', paymentStatus: 'deposit_due' }, data: { status: 'cancelled', cancellationReason: 'Deposit not paid in time' } });
        if (!moved.count) return null;
        const ids = await closeOpenDepositSessions(tx, appointment.id);
        await recordCommandReceipt(tx, buildCommandReceipt({
          eventKey: `appointment:${appointment.id}:deposit-hold-released:v1`, eventType: 'appointment.deposit_hold_released', aggregateType: 'appointment', aggregateId: appointment.id,
          shopId: appointment.shopId, occurredAt: now, data: { appointmentId: appointment.id, holdMinutes: DEPOSIT_HOLD_MINUTES },
        }));
        return ids;
      });
      if (!checkouts) continue;
      released += 1;
      await expireClosedCheckouts(prisma, checkouts);
    } catch (error) {
      console.error('Deposit hold release skipped', appointment.id, error instanceof Error ? error.message : error);
    }
  }
  if (released) console.log(`Deposit holds: released ${released} unpaid booking(s).`);
  return released;
}

export function startPaymentSettler(prisma: PrismaClient) {
  // One timer per process: register() can run again on a hot reload, and the globalThis slot survives it.
  const state = globalThis as unknown as { __paymentSettler?: ReturnType<typeof setInterval> };
  if (state.__paymentSettler || process.env.NODE_ENV === 'test') return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      // One tick across all processes: with more than one replica, only the holder of this Postgres
      // transaction lock settles; the others skip the minute. (Each record is idempotent anyway.)
      const settled = await prisma.$transaction(async (tx) => {
        const [lock] = await tx.$queryRaw<Array<{ ok: boolean }>>`SELECT pg_try_advisory_xact_lock(${SETTLE_LOCK_KEY}::bigint) AS ok`;
        return lock?.ok ? settleOpenPayments(prisma) : 0;
      }, { timeout: 55_000, maxWait: 5_000 });
      if (settled) console.log(`Payment settle: recorded ${settled} paid checkout(s).`);
    } catch (error) {
      console.error('Payment settle failed:', error instanceof Error ? error.message : error);
    } finally { running = false; }
  };
  state.__paymentSettler = setInterval(tick, 60_000);
  setTimeout(tick, 15_000);
}
