/**
 * Get List Counts - dashboard server action to fetch item counts for all lists
 * Matches Dashboard1 implementation but uses dashboard's keystoneClient
 */

'use server'

import { keystonePartialQuery } from '../lib/keystoneClient'
import { archivedRecordsWhere } from '../lib/archivedRecords'

// Writes a filter object as a GraphQL input literal. Values here are fixed keys, enum names and null, never user input.
function graphqlLiteral(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return `[${value.map(graphqlLiteral).join(', ')}]`
  if (typeof value === 'object') return `{ ${Object.entries(value as Record<string, unknown>).map(([key, inner]) => `${key}: ${graphqlLiteral(inner)}`).join(', ')} }`
  if (typeof value === 'string') return /^[a-z_]+$/.test(value) ? value : JSON.stringify(value)
  return String(value)
}

export async function getListCounts(
  lists: Array<{
    key: string;
    isSingleton?: boolean;
    fields?: Array<{ path: string; isFilterable?: unknown }> | Record<string, { isFilterable?: unknown }>;
    graphql?: {
      names: {
        listQueryCountName: string;
      };
    };
  }>
) {
  try {
    // Skip counting for singleton lists
    const listsToCount = lists.filter((list) => !list.isSingleton)

    if (listsToCount.length === 0) return { success: true, data: {} }

    // Build a query to get counts for all non-singleton lists at once
    // A card counts what its list shows when opened: the same default filter (archived records left out).
    const countQueries = listsToCount.map((list) => {
      const countName = list.graphql?.names?.listQueryCountName
      const fields = Array.isArray(list.fields) ? Object.fromEntries(list.fields.map((field) => [field.path, field])) : list.fields || {}
      const where = archivedRecordsWhere(list.key, {}, fields)
      return where ? `${list.key}: ${countName}(where: ${graphqlLiteral(where)})` : `${list.key}: ${countName}`
    })

    const query = `query GetListCounts { ${countQueries.join('\n')} }`
    
    // Each count is independent: a list this role cannot read, or a transient failure on one list, leaves that
    // card without a count and keeps every other count.
    const response = await keystonePartialQuery<Record<string, any>>(query)
    if (!response.success) return response
    const data: Record<string, any> = {}
    for (const [key, value] of Object.entries(response.data)) if (value !== null && value !== undefined) data[key] = value
    return { success: true as const, data }
  } catch (error: unknown) {
    console.error("Dashboard operation failed (details redacted).")
    const errorMessage =
      "Could not load list counts"
    return { success: false, error: errorMessage }
  }
}