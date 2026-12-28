// Run with node --test tests/inventory-selection.test.cjs. Render only: no stock commands.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const products = ['A', 'B'].map(id => ({ id, name: 'Clay', sku: 'CL-' + id, inventoryTracked: true, status: 'active', onHand: 3, low: true }));
const supplier = { id: 's', name: 'North', status: 'active' };
const stock = { products, counts: { low: 2 }, suppliers: [] };
const jsx = (type, props) => ({ type, props });
const nodes = n => Array.isArray(n) ? n.flatMap(nodes) : n?.props ? [n, ...nodes(n.props.children)] : [];
const text = n => Array.isArray(n) ? n.map(text).join('') : n?.props ? text(n.props.children) : String(n ?? '');
function screen(name, actions = {}, selected) {
  const fileName = path.join(__dirname, '../features/platform/inventory', name + '.tsx');
  const { outputText } = ts.transpileModule(fs.readFileSync(fileName, 'utf8'), {
    fileName, compilerOptions: { target: 9, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  const ports = {
    react: { useState: initial => [selected ?? initial, () => {}] }, 'react/jsx-runtime': { jsx, jsxs: jsx },
    '../actions/inventory': actions, '../components/InventoryControls': { ReceiveFromSupplierButton: 'picker' },
    '@/features/dashboard/actions/auth': { getAuthenticatedUser: async () => ({ success: false }) },
    '@/features/platform/lib/pageAccess': { canUsePlatformPage: () => false },
    '@/features/platform/lib/phone': { formatPhone: () => '' },
  };
  const out = {};
  Function('exports', 'require', outputText)(out, id => ports[id] || {});
  return out;
}
const suppliers = (data, result = [supplier]) => screen('screens/SuppliersPage', {
  getStockAction: async () => data, getSuppliersAction: async () => ({ suppliers: result }),
}).default();
function picker(page, selected) {
  const props = nodes(page).find(n => n.type === 'picker').props;
  const tree = screen('components/InventoryControls', {}, selected).ReceiveFromSupplierButton(props);
  const select = nodes(tree).find(n => n.props.name === 'productId');
  return { ...select.props, options: nodes(select).filter(n => n.type === 'option') };
}

test('same product name and quantity: distinguish both SKUs and preserve selection after reorder', async () => {
  const page = await suppliers({ ...stock, products: [...products].reverse() });
  const box = picker(page, 'A');
  assert.equal(box.value, 'A');
  assert.deepEqual(box.options.map(n => n.props.value), ['B', 'A']);
  for (const option of box.options) assert.ok(text(option).includes('CL-' + option.props.value));
});

test('removed product never silently becomes the first remaining product', async () => {
  const page = await suppliers({ ...stock, products: [products[0], { ...products[1], status: 'archived' }] });
  const box = picker(page, 'B');
  assert.equal(box.required, true);
  assert.equal(box.value, '');
  assert.equal(box.options[0].props.value, '');
  assert.equal(box.options[0].props.disabled, true);
  assert.match(text(box.options[0]), /unavailable/);
  assert.equal(picker(page, 'A').value, 'A');
  assert.equal(picker(page).value, 'A');
});

test('supplier rows survive failed stock lookup; empty stock is not a failure', async () => {
  const failed = await suppliers(null);
  assert.match(text(failed), /North/);
  assert.match(text(failed), /Products could not be loaded/);
  assert.ok(nodes(failed).some(n => n.props.href === '/dashboard/platform/inventory/suppliers' && text(n) === 'Retry'));
  assert.doesNotMatch(text(await suppliers({ ...stock, products: [] })), /could not be loaded/);
});

test('ambiguous supplier result offers retry without claiming there are no suppliers', async () => {
  const page = await suppliers(stock, []);
  assert.doesNotMatch(text(page), /No suppliers yet/);
  assert.ok(nodes(page).some(n => n.props.href === '/dashboard/platform/inventory/suppliers' && text(n) === 'Retry'));
});

test('inventory retry preserves the search and status without splitting reserved characters', async () => {
  const page = await screen('screens/InventoryPage', { getStockAction: async () => null }).default({
    searchParams: Promise.resolve({ q: 'Clay & Wax+#', status: 'low' }),
  });
  const href = nodes(page).find(n => n.type === 'a' && text(n) === 'Retry')?.props.href;
  assert.ok(href);
  const url = new URL(href, 'https://example.invalid');
  assert.equal(url.pathname, '/dashboard/platform/inventory');
  assert.deepEqual(Object.fromEntries(url.searchParams), { q: 'Clay & Wax+#', status: 'low' });
});
