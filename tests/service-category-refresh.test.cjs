// node --test tests/service-category-refresh.test.cjs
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
const one = { id: 'a', name: 'Cut' }, two = { id: 'b', name: 'Cut and style' };
function mount(name) {
  const slots = [];
  let cursor, retries = 0;
  const Form = screen('records/screens/' + name, {
    react: {
      useState(initial) {
        const i = cursor++;
        if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
        return [slots[i], value => { slots[i] = value; }];
      },
      useTransition: () => [false, () => assert.fail('unexpected dispatch')],
    },
    'next/navigation': { useRouter: () => ({ refresh() { retries++; } }) },
    '@/features/platform/lib/forms': { toDollars: () => '' },
    '../lib/recordKinds': { RECORD_RETURN: { service: '/dashboard/platform/services' } },
  })[name];
  return (categories, kind = 'service') => {
    cursor = 0;
    const tree = Form({ kind, record: { id: 'cut', name: 'Cut', categoryId: 'b' }, options: { categories, services: [], barbers: [], chairs: [] } });
    const find = predicate => nodes(tree).find(n => predicate(n.props, n))?.props;
    return {
      select: find(p => p.name === 'categoryId'), save: find(p => p.type === 'submit'),
      submit: () => tree.props.onSubmit({ preventDefault() {} }),
      retry: find((p, n) => n.type === 'button' && text(n) === 'Retry'), count: () => retries,
    };
  };
}
for (const name of ['CatalogForm', 'NewRecordForm']) {
  test(name + ': missing selection stays visible and cannot silently become No category', () => {
    const render = mount(name);
    const before = render([one, two]);
    if (name === 'NewRecordForm') before.select.onChange({ target: { value: 'b' } });
    const stale = render([one]);
    assert.equal(stale.save.disabled, true);
    assert.equal(stale.select.value, 'b');
    assert.ok(nodes(stale.select.children).some(n => n.props.value === 'b' && n.props.disabled && /unavailable/.test(text(n))));
    stale.submit();
    assert.equal(stale.retry.type, 'button');
    stale.retry.onClick();
    assert.equal(stale.count(), 1);
    const restored = render([two, one]);
    assert.equal(restored.select.value, 'b');
    assert.equal(restored.save.disabled, false);
    assert.equal(restored.retry, undefined);
    render([]).select.onChange({ target: { value: '' } });
    assert.equal(render([]).save.disabled, false);
    assert.equal(render([]).select.value, '');
  });
}
test('non-service editors are not gated by category choices', () => {
  for (const name of ['CatalogForm', 'NewRecordForm']) {
    const page = mount(name)([], 'product');
    assert.equal(page.save.disabled, false);
    assert.equal(page.retry, undefined);
  }
});
test('a failed first options read does not detach an existing category', () => {
  const page = mount('CatalogForm')([]);
  assert.equal(page.select.value, 'b');
  assert.equal(page.save.disabled, true);
});
test('the service list offers its own retry on failed read', async () => {
  const page = await screen('services/screens/ServicesPage', {
    '@/features/dashboard/lib/keystoneClient': { keystoneClient: async () => ({ success: false }) },
  }).default();
  assert.ok(nodes(page).some(n => text(n) === 'Retry' && n.props.href === '/dashboard/platform/services'));
});
test('a failed category read has the same shape as an empty list; avoid a false claim', async () => {
  const page = await screen('services/screens/CategoriesPage', {
    '../actions/categories': { getCategoriesAction: async () => ({ categories: [] }) },
  }).default();
  assert.doesNotMatch(text(page), /No categories yet/);
  assert.ok(nodes(page).some(n => text(n) === 'Retry' && n.props.href === '/dashboard/platform/services/categories'));
});
