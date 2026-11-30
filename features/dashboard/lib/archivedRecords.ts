/**
 * Archived customers (and their visits) are kept but left out of the record
 * lists by default. A search, or a filter on the customer status, shows them again.
 */
export function archivedRecordsWhere(listKey: string, params: Record<string, unknown>): Record<string, unknown> | null {
  const keys = Object.keys(params);
  if (listKey === 'Customer') {
    if (params.search || keys.some((key) => key.startsWith('!status_'))) return null;
    return { status: { not: { equals: 'archived' } } };
  }
  if (listKey === 'Appointment') {
    if (keys.some((key) => key.startsWith('!customer_'))) return null;
    return { OR: [{ customer: null }, { customer: { status: { not: { equals: 'archived' } } } }] };
  }
  return null;
}
