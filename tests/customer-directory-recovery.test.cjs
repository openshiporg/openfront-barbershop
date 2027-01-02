// node --test tests/customer-directory-recovery.test.cjs
// Render the directory and shared pager, stopping at the customer-detail boundary.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const runtime = require('react/jsx-runtime');
const imports = {
  react: React,
  'next/link': { default: 'a' },
  'lucide-react': { Search: () => null },
  '@/lib/utils': { cn: () => '' },
  '@/features/platform/lib/phone': { formatPhone: value => value },
  'react/jsx-runtime': {
    ...runtime,
    jsx: (type, props, key) => type?.name === 'CustomerDetail'
      ? React.createElement('output', { key }, props.customer.id)
      : runtime.jsx(type, props, key),
  },
};
function load(fileName, ports = imports) {
  const out = ts.transpileModule(readFileSync(fileName, 'utf8'), {
    fileName, reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  assert.deepEqual(out.diagnostics, []);
  const mod = {};
  Function('exports', 'require', out.outputText)(mod, name => ports[name] || {});
  return mod;
}
imports['@/features/platform/lib/ui'] = load('features/platform/lib/ui.tsx');
const { CustomersPageClient } = load('features/platform/customers/screens/CustomersPageClient.tsx');
const route = '/dashboard/platform/customers';

async function directory(params, result) {
  const Page = load('features/platform/customers/screens/CustomersPage.tsx', {
    ...imports,
    '../actions/customers': { getCustomerHistoryData: async () => result },
    './CustomersPageClient': { CustomersPageClient },
    '@/features/dashboard/components/PageContainer': { PageContainer: ({ children }) => children },
    '@/components/ui/alert': { Alert: 'div', AlertDescription: 'div' },
  }).default;
  const page = await Page({ searchParams: Promise.resolve(params) });
  return renderToStaticMarkup(page);
}

const sameName = id => ({ id, firstName: 'Alex', lastName: 'Lee', email: id + '@example.invalid', status: 'active' });
function response(ids, requestedCustomerId = null) {
  return { success: true, data: {
    customers: ids.map(sameName), requestedCustomerId, timeZone: 'UTC', page: 1, pageSize: 25,
    total: ids.length - (requestedCustomerId ? 1 : 0),
  } };
}

test('an absent profile link never opens the first same-name match', async () => {
  const html = await directory({ q: 'Alex', customer: 'b' }, response(['a']));
  assert.match(html, /a@example.invalid/);
  assert.match(html, /requested customer is unavailable/);
  assert.match(html, /aria-pressed="false"/);
  assert.doesNotMatch(html, /<output>/);
  assert.match(html, /href="">Retry/);
});

test('ordinary, explicitly requested, and off-page profiles resolve by ID', async () => {
  const both = response(['a', 'b']);
  assert.match(await directory({}, both), /<output>a<[/]output>/);
  assert.match(await directory({ customer: 'b' }, both), /<output>b<[/]output>/);
  const pinned = await directory({ q: 'other', customer: 'b' }, response(['b'], 'b'));
  assert.match(pinned, /<output>b<[/]output>/);
  assert.match(pinned, /No customers match/);
  assert.doesNotMatch(pinned, /Add a customer/);
});

test('temporary read failures retry the current address, not an empty or forbidden page', async () => {
  const params = { q: 'Alex + Lee', page: '2', customer: 'b' };
  const failed = await directory(params, { success: false, kind: 'unavailable', error: 'Offline' });
  assert.match(failed, /href="">Retry/);
  assert.doesNotMatch(failed, /No customers|<output>/);
  const blocked = await directory(params, { success: false, kind: 'forbidden' });
  assert.match(blocked, /do not have access/);
  assert.doesNotMatch(blocked, /Retry/);
});
test('a count without page rows is not a confirmed empty search, even beside a pinned profile', async () => {
  for (const q of ['', 'Alex']) {
    for (const customer of ['', 'b']) {
      const result = response(customer ? [customer] : [], customer || null);
      Object.assign(result.data, { page: 2, total: 26 });
      const html = await directory({ page: '2', q, customer }, result);
      assert.match(html, /Customer list unavailable/);
      assert.doesNotMatch(html, /26–25|No customers|Add a customer/);
      assert.match(html, /Previous/);
      if (customer) assert.match(html, /<output>b<[/]output>/);
    }
  }
});

test('a shrinking count cannot hide rows or understate their range', async () => {
  for (const total of [0, 1]) {
    const result = response(['b', 'a', 'c'], 'b');
    result.data.total = total;
    const html = await directory({ customer: 'b' }, result);
    assert.match(html, /customer-directory-heading" class="[^"]*">Customers<span[^>]*>—/);
    assert.doesNotMatch(html, /No other customers|Customer list unavailable/);
    assert.match(html, /c@example.invalid/);
  }
});

test('a matching row on a later page outweighs a smaller count and keeps filtered Previous', async () => {
  for (const [page, total] of [[2, 0], [2, 25], [3, 25], [3, 50], [3, 51]]) {
    for (const customer of ['', 'pin']) {
      const result = response(customer ? ['pin', 'a', 'b'] : ['a', 'b'], customer || null);
      Object.assign(result.data, { page, total });
      const html = await directory({ q: 'A+B', plans: 'X & Y', page: String(page), customer }, result);
      assert.match(html, /a@example.invalid/);
      assert.doesNotMatch(html, /no longer available|No customers match|Back to matches|Customer list unavailable|\d+ \/ \d+/);
      const previous = route + '?q=A%2BB&amp;plans=X+%26+Y' + (page === 3 ? '&amp;page=2' : '');
      assert.ok(html.includes('href="' + previous + '"'));
      assert.match(html, /Previous/);
    }
  }
});

test('a pinned profile alone does not keep an out-of-range page open', async () => {
  const result = response(['pin'], 'pin');
  Object.assign(result.data, { page: 2, total: 25 });
  const html = await directory({ q: 'Lee', page: '2', customer: 'pin' }, result);
  assert.match(html, /Back to matches/);
  assert.doesNotMatch(html, /Previous/);
});

function show(page, total, search = 'A+B & C', planSearch = '', requestedCustomerId = null) {
  const offset = (page - 1) * 25;
  const customers = Array.from({ length: Math.min(25, Math.max(0, total - offset)) },
    (_, i) => ({ id: 'row-' + (offset + i), status: 'active' }));
  if (requestedCustomerId) customers.unshift({ id: requestedCustomerId, status: 'active' });
  return renderToStaticMarkup(React.createElement(CustomersPageClient, {
    search, planSearch, initialCustomerId: customers[0]?.id || '',
    data: { page, total, pageSize: 25, customers, requestedCustomerId, timeZone: 'UTC' },
  }));
}

test('one remaining match on a stale second page is reachable without clearing the search', () => {
  const html = show(2, 1);
  assert.doesNotMatch(html, /26–1 of 1|No customers match|Add a customer/);
  assert.ok(html.includes('href="' + route + '?q=A%2BB+%26+C"'));
  assert.match(show(1, 1), /1–1 of 1/);
  assert.match(show(1, 1), /<output>row-0<[/]output>/);
});

test('far-out page links straight to the last page and preserves both filters', () => {
  const html = show(9, 26, 'Lee', 'A & B');
  assert.ok(html.includes('href="' + route + '?q=Lee&amp;plans=A+%26+B&amp;page=2"'));
  assert.doesNotMatch(html, /201–26|No customers match/);
  assert.match(show(2, 26), /26–26 of 26/);
});

test('a pinned off-page record stays selected without counting as a match', () => {
  const html = show(3, 4, '', '', 'pinned');
  assert.match(html, /<output>pinned<[/]output>/);
  assert.match(html, /requested record/);
  assert.ok(html.includes('href="' + route + '"'));
  assert.doesNotMatch(html, /51–4/);
});

test('normal navigation and genuine no-match state remain distinct', () => {
  assert.match(show(1, 26), /1–25 of 26/);
  assert.match(show(1, 26), /Next/);
  assert.match(show(2, 26), /Previous/);
  assert.match(show(1, 0), /No customers match/);
  assert.match(show(1, 0, ''), /No customers yet/);
});
