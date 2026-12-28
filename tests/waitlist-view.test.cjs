// Read-only rendering. No action or booking modules loaded.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const jsx = (type, props) => ({ type, props });
function load(screen, ports) {
  const fileName = path.join(__dirname, '../features/platform/barbershop/screens', screen + '.tsx');
  const { outputText, diagnostics } = ts.transpileModule(fs.readFileSync(fileName, 'utf8'), {
    fileName, reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  assert.deepEqual(diagnostics, []);
  const out = {};
  Function('exports', 'require', outputText)(out, id => id === 'react/jsx-runtime' ? { jsx, jsxs: jsx } : ports[id] || {});
  return out;
}
function nodes(n) {
  if (Array.isArray(n)) return n.flatMap(nodes);
  return n?.props ? [n, ...nodes(n.props.children)] : [n];
}

test('the header uses all open requests, not just the first 20', async () => {
  const data = { shop: {}, policies: null, paymentSessions: [], commissions: [], metrics: {},
    waitlist: Array.from({ length: 20 }, () => ({ status: 'waiting' })), counts: { waitlist: 23 } };
  let response = { success: true, data: { platformOperations: { success: true, data } } };
  const page = load('BarbershopOperationsPage', {
    '@/features/dashboard/lib/keystoneClient': { keystoneClient: async () => response },
  }).default;
  assert.match((await page()).props.header.props.meta, /23 on the waitlist/);
  data.waitlist = null;
  const restricted = await page();
  assert.doesNotMatch(restricted.props.header.props.meta, /on the waitlist/);
  assert.ok(nodes(restricted).includes('Waitlist restricted for your role.'));
  response = { success: false, error: 'Read failed' };
  assert.ok(nodes(await page()).includes('Read failed'));
  response = { success: true, data: { platformOperations: { success: true, data: { ...data, waitlist: [], counts: { waitlist: 0 } } } } };
  assert.doesNotMatch((await page()).props.header.props.meta, /on the waitlist/);
});

for (const kind of ['service', 'barber']) {
  test(kind + ' selection does not display Any when a same-name choice disappears', () => {
    let index;
    const slots = [];
    const { WaitlistControls } = load('WaitlistControls', {
      react: { useId: () => 'test', useTransition: () => [false, () => assert.fail('unexpected action')],
        useState(initial) {
          const i = index++;
          if (!(i in slots)) slots[i] = initial;
          return [slots[i], value => { slots[i] = value; }];
        } },
      '@/features/platform/lib/useCommandKey': { useCommandKey: () => ({}) },
    });
    const a = { id: 'a', name: 'Same' }, b = { id: 'b', name: 'Same' };
    function render(items) {
      index = 0;
      return nodes(WaitlistControls({ entries: [], services: items, barbers: items }));
    }
    const select = items => render(items).find(n => n?.props?.id === 'test-' + kind).props;
    const chosen = items => {
      const field = select(items);
      return nodes(field.children).find(n => n?.type === 'option' && n.props.value === field.value)?.props;
    };
    const first = render([a, b]);
    assert.ok(first.includes('No one is waiting.'));
    first.find(n => n?.props?.children === 'Add to waitlist').props.onClick();
    select([a, b]).onChange({ target: { value: 'b' } });
    assert.equal(chosen([b, a]).value, 'b');
    assert.equal(chosen([a])?.disabled, true);
    assert.match(chosen([]).children, new RegExp(kind + ' unavailable', 'i'));
    assert.equal(chosen([a, { ...b, name: 'Renamed' }]).children, 'Renamed');
    select([a]).onChange({ target: { value: '' } });
    assert.equal(chosen([a, b]).children, 'Any ' + kind);
  });
}
