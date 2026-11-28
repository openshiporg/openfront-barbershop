import type { Prisma, PrismaClient } from '@prisma/client';

import { reconcileSessionInTransaction } from '../mutations/reconcilePaymentSession';
import { getPaymentStatus, isOfflinePaymentProvider } from './paymentProviderAdapter';
import { runSerializableTransaction } from './serializableTransaction';

/**
 * Automatic payment reconciliation (Square / Stripe default: a Checkout lives 24h and is settled from the
 * processor, not by a person). Every pending processor session past its expiry is read back from Stripe:
 *  - paid     → reconciled exactly like staff's "Check with Stripe" (session captured, deposit marked paid)
 *  - unpaid   → expired at Stripe and locally, so it can't be paid later
 * The barbershop has no webhook or scheduler, so the sweep rides traffic: storefront reads (booking, services,
 * queue), owner pages, and the Payments "Check all with Stripe" button. Throttled per shop; at most 50 a run.
 */
const lastSweep = new Map<string, number>();
const SWEEP_EVERY_MS = 5 * 60_000;
const DEFAULT_LIFETIME_MS = 24 * 3600_000;
const running = new Set<string>();

export type SweepResult = { expired: number; reconciled: number; checked: number };

export async function expireAtStripe(checkoutId: string) {
  if (!checkoutId || !process.env.STRIPE_SECRET_KEY) return;
  await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(checkoutId)}/expire`, {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}` }, redirect: 'error',
  }).catch(() => undefined);
}

/**
 * A cancelled visit must not stay payable. Closes the appointment's open online deposit checkouts
 * inside the cancel transaction and returns the processor ids to expire once it commits.
 * Pay-in-person and desk-card sessions are left to their own flows.
 */
export async function closeOpenDepositSessions(tx: Prisma.TransactionClient, appointmentId: string): Promise<string[]> {
  const open = await tx.paymentSession.findMany({ where: { appointmentId, status: 'pending' }, include: { paymentProvider: true } });
  const online = open.filter((row) => (row.metadata as Record<string, unknown> | null)?.purpose !== 'desk_card'
    && row.paymentProvider && !isOfflinePaymentProvider(row.paymentProvider));
  if (!online.length) return [];
  await tx.paymentSession.updateMany({ where: { id: { in: online.map((row) => row.id) }, status: 'pending' }, data: { status: 'expired', cancelledAt: new Date() } });
  return online.map((row) => row.providerPaymentId).filter((id): id is string => Boolean(id));
}

/**
 * After a cancel commits: close each checkout at Stripe, then read it back. One that was already paid (the guest
 * paid and the shop page had not recorded it yet) is recorded as a captured deposit on the cancelled visit, so the
 * board offers "Refund deposit". One Stripe could not confirm as closed goes back to pending for the next settle run.
 */
export async function expireClosedCheckouts(prisma: PrismaClient, checkoutIds: string[]) {
  for (const checkoutId of checkoutIds) {
    try {
      await expireAtStripe(checkoutId);
      const session = await prisma.paymentSession.findFirst({ where: { providerPaymentId: checkoutId, status: 'expired' }, include: { paymentProvider: { select: { code: true } } } });
      if (!session?.paymentProvider) continue;
      const remote = await getPaymentStatus({ provider: { code: session.paymentProvider.code }, paymentId: checkoutId }).catch(() => null) as { status?: string } | null;
      if (remote?.status === 'expired') continue;
      const reopened = await prisma.paymentSession.updateMany({ where: { id: session.id, status: 'expired' }, data: { status: 'pending', cancelledAt: null } });
      if (!reopened.count || remote?.status !== 'captured') continue;
      await runSerializableTransaction(prisma, (client) => reconcileSessionInTransaction(client as Prisma.TransactionClient, {
        shopId: session.shopId, paymentSessionId: session.id, eventKey: `payment-reconciliation:auto:${session.id}:captured:v1`, actorId: null,
      }));
    } catch (error) {
      console.error('Closing a cancelled visit\'s checkout failed:', error instanceof Error ? error.message : error);
    }
  }
}

/** Fire-and-forget from read paths (storefront, dashboard). Never blocks or fails the page. */
export function triggerPaymentSweep(prisma: PrismaClient, shopId: string | null | undefined) {
  if (!shopId || process.env.NODE_ENV === 'test') return;
  const last = lastSweep.get(shopId) || 0;
  if (Date.now() - last < SWEEP_EVERY_MS || running.has(shopId)) return;
  void expireStalePaymentSessions(prisma, shopId).catch((error) => console.error('Payment sweep failed:', error));
}

export async function expireStalePaymentSessions(prisma: PrismaClient | Prisma.TransactionClient, shopId: string, now = new Date(), options: { force?: boolean } = {}): Promise<number> {
  return (await sweepStalePaymentSessions(prisma, shopId, now, options)).expired;
}

export async function sweepStalePaymentSessions(prisma: PrismaClient | Prisma.TransactionClient, shopId: string, now = new Date(), options: { force?: boolean } = {}): Promise<SweepResult> {
  const result: SweepResult = { expired: 0, reconciled: 0, checked: 0 };
  const last = lastSweep.get(shopId) || 0;
  if (!options.force && now.getTime() - last < SWEEP_EVERY_MS) return result;
  if (running.has(shopId)) return result;
  lastSweep.set(shopId, now.getTime());
  running.add(shopId);
  try {
    const stale = await prisma.paymentSession.findMany({
      where: { shopId, status: { in: ['pending', 'authorized'] }, OR: [{ expiresAt: { lt: now } }, { expiresAt: null, createdAt: { lt: new Date(now.getTime() - DEFAULT_LIFETIME_MS) } }] },
      include: { paymentProvider: { select: { code: true } } }, take: 50, orderBy: { createdAt: 'asc' },
    });
    for (const session of stale) {
      if (!session.paymentProvider || isOfflinePaymentProvider(session.paymentProvider)) continue;
      result.checked += 1;
      try {
        if (session.providerPaymentId) {
          const remote = await getPaymentStatus({ provider: { code: session.paymentProvider.code }, paymentId: session.providerPaymentId }) as { status?: string };
          if (remote.status === 'captured' || remote.status === 'paid' || remote.status === 'succeeded') {
            // Paid but never recorded: settle it the same way staff would, once (keyed per session).
            if ('$transaction' in prisma) {
              const row = await runSerializableTransaction(prisma as PrismaClient, (client) => reconcileSessionInTransaction(client as Prisma.TransactionClient, {
                shopId, paymentSessionId: session.id, eventKey: `payment-reconciliation:auto:${session.id}:captured:v1`, actorId: null,
              }));
              if (row.changed) result.reconciled += 1;
            }
            continue;
          }
          if (remote.status !== 'expired') await expireAtStripe(session.providerPaymentId);
        }
        const updated = await prisma.paymentSession.updateMany({ where: { id: session.id, status: { in: ['pending', 'authorized'] } }, data: { status: 'expired', cancelledAt: now } });
        result.expired += updated.count;
      } catch {
        // Leave it for the next sweep or a manual check.
      }
    }
  } finally {
    running.delete(shopId);
  }
  return result;
}
