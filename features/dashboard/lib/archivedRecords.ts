/**
 * Archived customers (and their visits), and customer sign-up accounts on the Users page, are kept
 * but left out of the record lists by default. A search, or a filter on the customer status, shows them again.
 */
export function archivedRecordsWhere(
  listKey: string,
  params: Record<string, unknown>,
  fields: Record<string, { isFilterable?: unknown } | undefined> = {},
): Record<string, unknown> | null {
  // A default filter is added only on fields the signed-in role may filter on; otherwise the list would fail to load.
  const canFilter = (...paths: string[]) => paths.every((path) => fields[path]?.isFilterable === true);
  const keys = Object.keys(params);
  if (listKey === 'Customer') {
    if (!canFilter('status') || params.search || keys.some((key) => key.startsWith('!status_'))) return null;
    return { status: { not: { equals: 'archived' } } };
  }
  if (listKey === 'Appointment') {
    if (!canFilter('customer') || keys.some((key) => key.startsWith('!customer_'))) return null;
    return { OR: [{ customer: null }, { customer: { status: { not: { equals: 'archived' } } } }] };
  }
  if (listKey === 'User') {
    // The Users page is for the people who work in the shop. Customers who sign up get an account too; they
    // are kept and shown with a search or a role filter, and they are managed under Customers.
    // Staff who may not filter by role see only their own account, so there is nothing to leave out for them.
    if (!canFilter('role', 'shopMemberships') || params.search || keys.some((key) => key.startsWith('!role_') || key.startsWith('!shopMemberships_'))) return null;
    return { OR: [{ NOT: [{ role: null }] }, { shopMemberships: { some: {} } }] };
  }
  return null;
}
