// Deposit refunds from the booking board. Pure helpers so the rules are testable
// without a browser, database or payment processor.

export type BoardDepositSession = {
  id: string;
  status?: string | null;
  amount?: number | null;
  refundedAmount?: number | null;
  /** Settled by a card processor (Stripe). Offline/in-person sessions are never refunded here. */
  processor?: boolean | null;
};

export type DepositRefundResult = {
  success: boolean;
  error?: string | null;
  paymentSession?: { id?: string | null; status?: string | null; amount?: number | null; refundedAmount?: number | null } | null;
};

const REFUNDABLE = ['captured', 'partially_refunded'];

function remainingOf(session: BoardDepositSession) {
  return Math.max(0, (session.amount || 0) - (session.refundedAmount || 0));
}

/** The one processor-captured deposit that still holds money, if any. */
export function refundableDeposit(sessions?: BoardDepositSession[] | null): (BoardDepositSession & { remaining: number }) | null {
  for (const session of sessions || []) {
    if (!session?.id || !session.processor || !REFUNDABLE.includes(String(session.status))) continue;
    const remaining = remainingOf(session);
    if (remaining > 0) return { ...session, remaining };
  }
  return null;
}

type VisitPayment = { status?: string | null; paymentStatus?: string | null; depositAmount?: number | null; depositSessions?: BoardDepositSession[] | null };

/**
 * What the board says about a visit's money: only what the shop has recorded. A deposit paid on Stripe is recorded a
 * little later, so an unrecorded one is never called unpaid. Sessions also hold card payments taken at the chair, so a
 * refund is called the deposit's only when the visit's own payment status and amount agree.
 */
export function visitPaymentLines(visit: VisitPayment, formatMoney: (cents?: number | null) => string): string[] {
  const deposit = visit.depositAmount || 0;
  const refunds = (visit.depositSessions || []).filter((session) => (session?.refundedAmount || 0) > 0).map((session) => {
    const partly = session.status === 'partially_refunded';
    const ofDeposit = deposit > 0 && session.amount === deposit && visit.paymentStatus === (partly ? 'deposit_paid' : 'refunded');
    return { ofDeposit, text: `${ofDeposit ? 'Deposit' : 'Card payment'} ${partly ? 'partly ' : ''}refunded · ${formatMoney(session.refundedAmount)}` };
  });
  const lines = refunds.map((refund) => refund.text);
  const status = visit.paymentStatus || 'not_required';
  if (status === 'not_required' || refunds.some((refund) => refund.ofDeposit)) return lines;
  if (status !== 'deposit_due') lines.push(status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, ' '));
  else if (['completed', 'cancelled', 'no_show'].includes(String(visit.status))) lines.push('No deposit recorded');
  else lines.push(`Deposit due${deposit > 0 ? ` · ${formatMoney(deposit)}` : ''} · none recorded`);
  return lines;
}

export function depositRefundFeedback(result: DepositRefundResult, paymentSessionId: string, formatMoney: (cents?: number | null) => string) {
  if (!result.success) return result.error || 'Unable to refund this deposit.';
  const session = result.paymentSession;
  if (session?.id !== paymentSessionId || !session.status) {
    return 'The refund reported success, but it could not be matched to this deposit. Refresh the booking board before trying again.';
  }
  if (session.status === 'refunded') return `Deposit refunded: ${formatMoney(session.refundedAmount ?? session.amount)}.`;
  if (session.status === 'partially_refunded') return `Deposit partly refunded: ${formatMoney(session.refundedAmount)} of ${formatMoney(session.amount)}.`;
  return `Deposit is ${session.status.replace(/_/g, ' ')}, not refunded. Refresh the booking board to check it.`;
}
