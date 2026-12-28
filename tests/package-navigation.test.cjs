// node --test tests/package-navigation.test.cjs
// Render real form functions with local hook slots. No server actions or shop data.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const jsx = (type, props) => ({ type, props });
const nodes = n => Array.isArray(n) ? n.flatMap(nodes) : n?.props ? [n, ...nodes(n.props.children)] : [];
const text = n => Array.isArray(n) ? n.map(text).join('') : n?.props ? text(n.props.children) : String(n ?? '');
function screen(file, ports) {
  const fileName = path.join(__dirname, '../features/platform', file + '.tsx');
  const js = ts.transpileModule(fs.readFileSync(fileName, 'utf8'), {
    fileName, compilerOptions: { target: 9, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const out = {};
  Function('exports', 'require', 'FormData', js)(out, id => ports[id] || (id === 'react/jsx-runtime' ? { jsx, jsxs: jsx } : {}), class {});
  return out;
}
const anchor = '/dashboard/platform/services#svc-plans';
const record = { id: 'x', name: 'Club', status: 'active', price: 1000, items: [
  { serviceId: 'a', quantity: 1 }, { serviceId: 'b', quantity: 2 },
] };
const services = ['a', 'b'].map(id => ({ id, name: 'Cut' }));
function form(kind, choices, item = record, refresh = () => {}) {
  const { CatalogForm } = screen('records/screens/CatalogForm', {
    react: { useState: value => [typeof value === 'function' ? value() : value, assert.fail],
      useTransition: () => [false, assert.fail] },
    'next/navigation': { useRouter: () => ({ refresh }) },
    '@/features/platform/lib/forms': { toDollars: () => '' },
  });
  return CatalogForm({ kind, record: item, options: { services: choices, barbers: [], categories: [] } });
}

test('same-name package and plan have different mobile labels on the correct links', async () => {
  const data = { categories: [], uncategorizedServices: [], products: [], packages: [record], memberships: [{ ...record, id: 'y' }] };
  const page = screen('services/screens/ServicesPage', {
    '@/features/dashboard/lib/keystoneClient': { keystoneClient: async () => ({ success: true, data: { platformServices: { success: true, data } } }) },
  }).default;
  const links = nodes(await page()).filter(n => n.props.href && text(n).includes('Club'));
  for (const [suffix, label] of [['packages/x', 'Package'], ['plans/y', 'Membership']]) {
    const link = links.find(n => n.props.href.endsWith(suffix));
    assert.ok(nodes(link).some(n => text(n) === label && n.props.className?.includes('sm:hidden')));
  }
});

for (const [kind, label] of [['package', 'Package'], ['plan', 'Membership plan']]) {
  test(kind + ' detail identifies its type and returns to the originating section', async () => {
    const { CatalogPage } = screen('records/screens/CatalogPage', {
      '../actions/catalog': { getCatalogOptionsAction: async () => ({}), getCatalogRecordAction: async () => record },
    });
    const page = await CatalogPage({ kind, params: Promise.resolve({ id: 'x' }) });
    assert.equal(page.props.header.props.meta, label);
    assert.equal(page.props.breadcrumbs[1].href, anchor);
    for (const item of [record, null]) {
      const link = nodes(form(kind, services, item)).find(n => text(n) === (item ? 'Back' : 'Cancel') && n.props.href);
      assert.equal(link.props.href, anchor);
    }
  });
}

test('missing service is identified by line and ID, not the name of a remaining choice', () => {
  let retries = 0;
  const missing = form('package', services.slice(0, 1), record, () => retries++);
  assert.match(text(missing), /Service unavailable on line 2/);
  const retry = nodes(missing).find(n => n.type === 'button' && text(n) === 'Retry');
  assert.equal(retry.props.type, 'button');
  retry.props.onClick();
  assert.equal(retries, 1);
  assert.match(text(form('package', [])), /Service unavailable on lines 1, 2/);
  assert.doesNotMatch(text(form('package', [...services].reverse())), /Service unavailable/);
  assert.doesNotMatch(text(form('plan', [])), /Service unavailable/);
});

const saveButton = tree => nodes(tree).find(n => n.props.type === 'submit');

test('missing package services keep a matching unavailable choice and disable Save', () => {
  for (const items of [record.items, [...record.items].reverse(), [{ serviceId: '', quantity: 3 }]]) {
    for (const options of [services.slice(0, 1), []]) {
      const tree = form('package', options, { ...record, items });
      const selects = nodes(tree).filter(n => n.props.name === 'itemService');
      assert.equal(selects.length, items.length);
      for (const [i, select] of selects.entries()) {
        const id = items[i].serviceId;
        assert.equal(select.props.value, id);
        const choice = nodes(select).find(n => n.type === 'option' && n.props.value === id);
        assert.ok(choice);
        const available = options.some(s => s.id === id);
        assert.equal(Boolean(choice.props.disabled), !available);
        assert.equal(text(choice), available ? 'Cut' : 'Service unavailable');
      }
      assert.equal(saveButton(tree).props.disabled, true);
    }
  }
});

test('implicit submit stops before dispatch even when just one line is missing', () => {
  for (const options of [services.slice(0, 1), []]) {
    const tree = form('package', options);
    let prevented = false;
    // This fixture fails on any state setter or transition.
    tree.props.onSubmit({ preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
  }
});

test('restored choices and unrelated editors are not blocked', () => {
  assert.equal(saveButton(form('package', [...services].reverse())).props.disabled, false);
  for (const kind of ['plan', 'product', 'service']) {
    assert.equal(saveButton(form(kind, [])).props.disabled, false);
  }
});
