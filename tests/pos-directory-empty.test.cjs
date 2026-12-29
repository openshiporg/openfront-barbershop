// node --test tests/pos-directory-empty.test.cjs
// Render the three directory boundaries, without loading actions or payment components.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const blank = () => null;
const imports = {
  react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
  'next/link': { default: 'a' }, 'lucide-react': { Search: blank },
  '@/features/shared/shop-time': { shopDateKey: () => '2026-01-01' },
  '@/features/platform/lib/useCommandKey': { useCommandKey: () => ({}) },
  '@/lib/utils': { cn: () => '' },
  '@/features/platform/lib/ui': { Empty: 'p', Pager: blank, PillLink: blank },
  '@/features/platform/booking/components/FloorKit': { LocalTabs: blank },
};
const fileName = 'features/platform/pos/screens/PosPageClient.tsx';
const built = ts.transpileModule(readFileSync(fileName, 'utf8'), {
  fileName, reportDiagnostics: true,
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
});
assert.deepEqual(built.diagnostics, []);
const client = {};
Function('exports', 'require', built.outputText)(client, id => imports[id] || {});

function directory(field, page, total, filter) {
  const empty = { page: 1, pageSize: 25, total: 0, search: '', receiptId: '' };
  const data = {
    appointments: [], products: [], productLines: [], receipts: [], timeZone: 'UTC',
    tickets: empty, sales: empty, receiptPaging: empty,
    [field]: { ...empty, page, total, [field === 'receiptPaging' ? 'receiptId' : 'search']: filter },
  };
  const query = field === 'tickets' ? { ticketPage: page, ticketSearch: filter }
    : field === 'sales' ? { salePage: page, saleSearch: filter }
    : { receiptPage: page, receiptId: filter };
  const html = renderToStaticMarkup(React.createElement(client.PosPageClient, { data, query }));
  const section = field === 'tickets' ? html.match(/<ul aria-label="Open tickets">(.*?)<\/ul>/)
    : html.match(/<div role="tabpanel".*$/);
  assert.ok(section);
  return section[0].replace(/<[^>]+>/g, '');
}

for (const [field, zero, filtered] of [
  ['tickets', 'No checked-in or in-chair visits.', 'No open tickets match “Lee”.'],
  ['sales', 'No retail sales recorded.', 'No sales match “Lee”.'],
  ['receiptPaging', 'No appointment receipts yet.', 'No receipt with that number in this shop.'],
]) {
  for (const filter of ['', 'Lee']) {
    const name = field + (filter ? ' filtered' : ' unfiltered');
    test(name + ': stale page is not an empty directory', () => {
      const exact = field === 'receiptPaging' && filter;
      const text = directory(field, 2, exact ? 1 : 25, filter);
      assert.ok(text.includes('This page is outside the results.'));
      assert.ok(!text.includes(filter ? filtered : zero));
    });
    test(name + ': positive count but missing rows on a valid page', () => {
      const exact = field === 'receiptPaging' && filter;
      const text = directory(field, exact ? 1 : 2, exact ? 1 : 26, filter);
      assert.ok(text.includes('Results are unavailable on this page.'));
      assert.ok(!text.includes(filter ? filtered : zero));
    });
    test(name + ': zero retains its own message', () => {
      assert.ok(directory(field, 2, 0, filter).includes(filter ? filtered : zero));
    });
  }
}
