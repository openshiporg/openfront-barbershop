// Inert screen rendering; never load inventory actions or stock controls.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const jsx = (type, props) => ({ type, props });
const nodes = n => Array.isArray(n) ? n.flatMap(nodes) : n?.props ? [n, ...nodes(n.props.children)] : [];
const text = n => Array.isArray(n) ? n.map(text).join('') : n?.props ? text(n.props.children) : String(n ?? '');
function load(file, ports = {}) {
  const fileName = path.resolve(__dirname, '..', file);
  const { outputText, diagnostics } = ts.transpileModule(fs.readFileSync(fileName, 'utf8'), {
    fileName, reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  assert.deepEqual(diagnostics, []);
  const out = {};
  Function('exports', 'require', outputText)(out, id => ports[id] || {});
  return out;
}
const route = '/dashboard/platform/inventory';
const product = { id: 'B', name: 'Clay', sku: 'CL-B', price: 100, cost: 50, onHand: 3, status: 'active' };
const screen = (name, actions) => load('features/platform/inventory/screens/' + name + '.tsx', {
  'react/jsx-runtime': { jsx, jsxs: jsx },
  'next/navigation': { notFound() { throw Error('not found'); } },
  '@/features/shared/shop-time': load('features/shared/shop-time.ts'),
  '../actions/inventory': actions,
  '@/features/dashboard/actions/auth': { getAuthenticatedUser: async () => ({ success: false }) },
  '@/features/platform/lib/pageAccess': { canUsePlatformPage: () => false },
}).default;
function detail(movements, params = {}) {
  const page = screen('ProductStockPage', { getProductDetailAction: async id => {
    assert.equal(id, product.id);
    return { product, movements, timezone: 'America/New_York', lots: [], suppliers: [] };
  } });
  return page({ params: Promise.resolve({ id: product.id }), searchParams: Promise.resolve(params) });
}
const ledger = tree => nodes(tree).find(n => n.props.id === 'product-ledger');
const row = (occurredAt, id) => ({ id: String(id), movementType: 'sale', occurredAt, quantityDelta: -1, quantityAfter: 0 });

test('display distinguishes both occurrences of 1:30 and keeps the shop year', async () => {
  const times = ['2027-01-01T05:00:00Z', '2027-01-01T04:59:00Z', '2026-11-01T06:30:00Z', '2026-11-01T05:30:00Z'];
  const table = ledger(await detail(times.map(row)));
  const labels = nodes(table).filter(n => n.type === 'tr').map(n => text(n.props.children[0]));
  assert.match(labels[0], /Jan 1, 2027/);
  assert.match(labels[1], /Dec 31, 2026/);
  assert.match(labels[2], /1:30 AM GMT-5/);
  assert.match(labels[3], /1:30 AM GMT-4/);
});

test('at the read limit show a window, not an all-time count', async () => {
  const rows = Array.from({ length: 50 }, (_, i) => row('2026-01-01T00:00:00Z', i));
  assert.equal(ledger(await detail(rows)).props.count, 'Latest 50');
  assert.equal(ledger(await detail(rows.slice(1))).props.count, 49);
  assert.match(text(ledger(await detail([]))), /No stock movements yet/);
});

test('list, SKU detail and Inventory breadcrumb round trip the two list filters only', async () => {
  const filters = { status: 'low', q: 'Clay + & #' };
  const list = screen('InventoryPage', { getStockAction: async () => ({
    products: [product], status: filters.status, search: filters.q, suppliers: [], counts: { low: 1 },
  }) });
  const tree = await list({ searchParams: Promise.resolve(filters) });
  const table = nodes(tree).find(n => n.props.label === 'Products');
  const link = nodes(table.type(table.props)).find(n => n.props.href && text(n) === product.name);
  const url = new URL(link.props.href, 'https://shop.invalid');
  assert.equal(url.pathname, route + '/B');
  assert.deepEqual(Object.fromEntries(url.searchParams), filters);
  const view = await detail([], { ...filters, next: '//other.invalid/' });
  assert.match(view.props.header.props.meta, /CL-B/);
  assert.equal(view.props.breadcrumbs[1].href, route + url.search);
  assert.equal((await detail([], { q: ['ignored'] })).props.breadcrumbs[1].href, route);
});

test('a missing detail never renders an empty ledger', async () => {
  const page = screen('ProductStockPage', { getProductDetailAction: async () => null });
  await assert.rejects(page({ params: Promise.resolve({ id: 'missing' }) }), /not found/);
});
