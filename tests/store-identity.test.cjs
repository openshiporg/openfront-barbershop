// Offline store settings client. Keep hook slots between renders and control
// the timing of the response without importing any server module.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const fileName = path.join(__dirname, '../features/platform/store-settings/screens/StoreSettingsPageClient.tsx');
const { outputText, diagnostics } = ts.transpileModule(fs.readFileSync(fileName, 'utf8'), {
  fileName, reportDiagnostics: true,
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
});
assert.deepEqual(diagnostics, []);
const jsx = (type, props) => ({ type, props });
function flatten(n) {
  if (Array.isArray(n)) return n.flatMap(flatten);
  return n?.props ? [n, ...flatten(n.props.children)] : [n];
}
const shop = { id: 'one', name: 'Original', timezone: 'UTC', currencyCode: 'USD' };
function fixture() {
  let index, finish;
  const slots = [], calls = [];
  function useState(initial) {
    const i = index++;
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
    return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
  }
  const ports = {
    react: { useState, useEffect() {}, useRef: current => useState({ current })[0] },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    '@/lib/utils': { cn: () => '' },
    '@/features/shared/shop-hours': { SHOP_HOURS_DAYS: [] },
    '@/features/shared/sanitize-store-logo': { sanitizeStoreLogoSvg: () => 'valid' },
    '@/features/shared/storefront-settings': { STOREFRONT_BRAND_COLOR_OPTIONS: [] },
    '@/features/platform/lib/phone': { formatPhone: value => value },
    '../lib/icon-registry': { LOGO_ICONS: [], HUE_PRESETS: [] },
    '../actions/settings': { updateActiveShopStorefrontSettingsAction(...args) {
      calls.push(args);
      return new Promise(resolve => { finish = resolve; });
    } },
  };
  const out = {};
  Function('exports', 'require', outputText)(out, id => ports[id] || {});
  function render(initialData = shop, initialError = null) {
    index = 0;
    const propsIn = { initialData, initialError, shopChoices: { success: true, activeShop: { id: shop.id } } };
    // Include the immediate rerender after a changed read.
    out.StoreSettingsPageClient(propsIn);
    index = 0;
    const nodes = flatten(out.StoreSettingsPageClient(propsIn));
    const props = id => nodes.find(n => n?.props?.id === id)?.props;
    return {
      nodes, name: props('store-name'),
      save: () => props('store-settings-form').onSubmit({ preventDefault() {} }),
      status: nodes.find(n => n?.props?.role === 'status')?.props.children.at(-1),
    };
  }
  return { render, calls, respond: response => finish(response) };
}

test('failed read retries the same address; no active shop is a separate state', () => {
  const failed = fixture().render(null, 'Read failed');
  assert.ok(failed.nodes.includes('Read failed'));
  assert.equal(failed.name, undefined);
  assert.equal(failed.nodes.find(n => n?.type === 'a' && n.props.children === 'Retry')?.props.href, '');
  const empty = fixture().render(null);
  assert.ok(empty.nodes.includes('Select an active shop to edit its settings.'));
  assert.ok(!empty.nodes.some(n => n?.type === 'a'));
});

test('a late confirmation does not claim a newer identity draft was saved', async () => {
  const { render, calls, respond } = fixture();
  render().name.onChange({ target: { value: 'First' } });
  const saving = render().save();
  assert.equal(render().status, 'Saving…');
  render().name.onChange({ target: { value: 'Second' } });
  const first = { ...shop, ...calls[0][2] };
  assert.equal(first.name, 'First');
  assert.equal(render(first).name.value, 'Second');
  respond({ success: true, data: first });
  await saving;
  assert.equal(render(first).name.value, 'Second');
  assert.equal(render(first).status, 'Unsaved changes');
  const retry = render(first).save();
  assert.equal(calls[1][1], first);
  assert.equal(calls[1][2].name, 'Second');
  respond({ success: true, data: { ...first, ...calls[1][2] } });
  await retry;
  assert.equal(render().status, 'Store settings saved.');
});

test('a refusal retains the draft and the original save arguments for retry', async () => {
  const { render, calls, respond } = fixture();
  render().name.onChange({ target: { value: 'New' } });
  for (let i = 0; i < 2; i++) {
    const saving = render().save();
    respond({ success: false, error: 'Refused' });
    await saving;
    assert.ok(render().nodes.includes('Refused'));
    assert.equal(render().name.value, 'New');
    assert.equal(render().status, 'Unsaved changes');
  }
  assert.deepEqual(calls[1], calls[0]);
});

const original = { ...shop, updatedAt: '2026-12-01T00:00:00.000Z' };
const fresh = { ...original, name: 'Fresh', updatedAt: '2026-12-02T00:00:00.000Z' };

test('a newer clean read replaces the display and expected snapshot together', async () => {
  for (const next of [fresh, { ...fresh, name: original.name }]) {
    const { render, calls, respond } = fixture();
    render(original);
    assert.equal(render(next).name.value, next.name);
    assert.equal(render(original).name.value, next.name);
    assert.equal(calls.length, 0);
    render(original).name.onChange({ target: { value: 'Edited' } });
    const saving = render(original).save();
    assert.equal(calls[0][1], next);
    assert.equal(calls[0][2].name, 'Edited');
    respond({ success: false, error: 'Refused' });
    await saving;
  }
});

test('dirty drafts retain their expected snapshot even after a newer read', async () => {
  const { render, calls, respond } = fixture();
  render(original).name.onChange({ target: { value: 'Draft' } });
  assert.equal(render(fresh).name.value, 'Draft');
  const saving = render(fresh).save();
  assert.equal(calls[0][1], original);
  respond({ success: false, error: 'Refused' });
  await saving;
  assert.equal(render(fresh).name.value, 'Draft');
  assert.equal(calls.length, 1);
});

test('late reads cannot roll back a more recent save confirmation', async () => {
  const { render, calls, respond } = fixture();
  render(original).name.onChange({ target: { value: 'Mine' } });
  const saving = render(original).save();
  respond({ success: true, data: { ...fresh, name: 'Mine', updatedAt: '2026-12-03T00:00:00.000Z' } });
  await saving;
  assert.equal(render(fresh).name.value, 'Mine');
  assert.equal(render(fresh).status, 'Store settings saved.');
  assert.equal(calls.length, 1);
});

for (const pending of [false, true]) {
  test('skipped newer read fences delayed props after ' + (pending ? 'acknowledgment' : 'undo'), async () => {
    const { render, calls, respond } = fixture();
    const middle = { ...original, name: 'Middle', updatedAt: '2026-12-03T00:00:00.000Z' };
    const skipped = { ...original, name: 'Latest', updatedAt: '2026-12-04T00:00:00.000Z' };
    const later = { ...original, name: 'Later', updatedAt: '2026-12-05T00:00:00.000Z' };
    render(original).name.onChange({ target: { value: 'Mine' } });
    const saving = pending && render(original).save();
    assert.equal(render(skipped).name.value, 'Mine');
    if (saving) {
      respond({ success: true, data: { ...fresh, name: 'Mine' } });
      await saving;
    } else {
      render(skipped).name.onChange({ target: { value: original.name } });
    }
    for (const read of [skipped, middle, { ...skipped }]) {
      assert.equal(render(read).name.value, pending ? 'Mine' : original.name);
    }
    assert.equal(render(later).name.value, 'Later');
    assert.equal(calls.length, pending ? 1 : 0);
    render(later).name.onChange({ target: { value: 'Edited' } });
    const save = render(later).save();
    assert.equal(calls.at(-1)[1], later);
    respond({ success: false, error: 'Refused' });
    await save;
  });
}
