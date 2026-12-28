const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

// Exercise the page at its read boundary without loading the server action.
const fileName = path.join(__dirname, '../features/platform/reports/screens/ReportsPage.tsx');
const { outputText, diagnostics } = ts.transpileModule(fs.readFileSync(fileName, 'utf8'), {
  fileName, reportDiagnostics: true,
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
});
assert.deepEqual(diagnostics, []);
const childrenOnly = ({ children }) => children;
const first = { start: '2026-10-01', end: '2026-10-31' };
async function page(params, result) {
  const ports = {
    'react/jsx-runtime': require('react/jsx-runtime'),
    '@/components/ui/alert': { Alert: childrenOnly, AlertDescription: 'aside' },
    '@/components/ui/label': { Label: 'label' },
    '@/components/ui/input': { Input: 'input' },
    '@/features/dashboard/components/PageContainer': { PageContainer: childrenOnly },
    '@/features/dashboard/lib/config': { basePath: '/dashboard' },
    '@/features/platform/lib/ui': { Section: childrenOnly, Pill: 'button', Empty: 'p', PageHeader: 'header' },
    '../actions/reports': { getReportsSummary: async range => {
      assert.deepEqual(range, { startDate: params.start, endDate: params.end });
      return result;
    } },
  };
  const out = {};
  Function('exports', 'require', outputText)(out, id => ports[id]);
  return out.default({ searchParams: Promise.resolve(params) });
}
function zero({ start, end }) {
  return { ok: true, data: {
    range: { startDate: start, endDate: end, currencyCode: 'USD' },
    appointments: {}, queue: {}, revenue: { paidTotal: 0, tips: 0, transactionCount: 0, productSales: 0 },
    payouts: { total: 0 }, liabilities: { memberships: 0, activeBalances: 0 },
    barberPerformance: [], servicePerformance: [],
  } };
}
// React preserves dirty defaultValue inputs unless the form or its parent remounts.
function identity(tree) {
  const range = React.Children.toArray(tree.props.children.props.children)[0];
  const form = range.type(range.props);
  return [range.key, form.key];
}
const failure = { ok: false, kind: 'unavailable' };

test('either applied boundary resets dirty fields, while the same range is stable', async () => {
  const original = identity(await page(first, zero(first)));
  assert.deepEqual(identity(await page(first, zero(first))), original);
  for (const params of [{ ...first, start: '2026-10-02' }, { ...first, end: '2026-10-30' }]) {
    assert.notDeepEqual(identity(await page(params, zero(params))), original);
  }
  assert.notDeepEqual(identity(await page(first, failure)), original);
});

test('unavailable keeps both filters and retries the requested URL, not an edited draft', async () => {
  const html = renderToStaticMarkup(await page(first, failure));
  assert.match(html, /temporarily unavailable/);
  assert.match(html, /name="start"[^>]*value="2026-10-01"/);
  assert.match(html, /name="end"[^>]*value="2026-10-31"/);
  assert.match(html, /href="">Retry original range/);
  assert.doesNotMatch(html, /Checkout receipts|No settled/);
});

test('zero, invalid and restricted are not retryable outages', async () => {
  const html = renderToStaticMarkup(await page({}, zero(first)));
  assert.match(html, /No settled/);
  assert.match(html, /Checkout receipts/);
  assert.match(html, /2026-10-31/);
  assert.match(html, /autocomplete="off"/i);
  assert.doesNotMatch(html, /Retry/);
  const invalid = renderToStaticMarkup(await page(first, { ok: false, kind: 'invalid', message: 'Invalid dates' }));
  assert.match(invalid, /Invalid dates/);
  assert.match(invalid, /Show range/);
  assert.doesNotMatch(invalid, /Retry|Checkout receipts/);
  const restricted = renderToStaticMarkup(await page(first, { ok: false, kind: 'forbidden' }));
  assert.match(restricted, /access restricted/);
  assert.doesNotMatch(restricted, /Retry|<form|Checkout receipts/);
});
