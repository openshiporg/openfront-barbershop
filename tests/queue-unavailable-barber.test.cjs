// Run from the repository root: node --test tests/queue-unavailable-barber.test.cjs
// A waiting guest keeps the barber they asked for even after that barber stops taking bookings or the service.
// The real change form; React's hooks and the save command are stand-ins, so no queue entry is changed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const file = path.join(__dirname, '..', 'features/platform/queue/components/QueueForms.tsx');
const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
});
const text = (node) => (Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '');
const nodes = (node) => (Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : []);

const SAM = { id: 'sam', displayName: 'Sam', chairNumber: '1' }, LEE = { id: 'lee', displayName: 'Lee', chairNumber: '2' };
const CUT = { id: 'cut', name: 'Cut', specialistIds: [] }, SHAVE = { id: 'shave', name: 'Shave', specialistIds: ['lee'] };

function form(props) {
  const slots = [], sent = [];
  let index = 0;
  const jsx = (type, own) => ({ type, props: own });
  const ports = {
    react: {
      useId: () => 'id', useMemo: (make) => make(), useTransition: () => [false, (run) => run()],
      useState(initial) { const slot = slots[index++] ??= { value: initial }; return [slot.value, (value) => { slot.value = value; }]; },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx }, '@/components/ui/input': {}, '@/components/ui/label': { Label: 'label' },
    '@/features/platform/lib/useCommandKey': { useCommandKey: () => ({ keyFor: () => 'key', settle() {} }) },
    '@/features/platform/lib/ui': { Notice: 'p', Pill: 'button', Track: 'div', selectClass: '' },
    '../actions/queue': { assignQueueEntryAction: async (input) => { sent.push([input.requestedServiceId, input.requestedBarberId]); return { success: true, data: { queueEntryId: 'zed' } }; } },
  };
  const out = {};
  Function('exports', 'require', outputText)(out, (id) => ports[id]);
  const view = () => { index = 0; return nodes(out.AssignQueueEntryForm({ queueEntryId: 'zed', currentServiceId: 'cut', currentBarberId: 'sam', currentBarberName: 'Sam', services: [CUT, SHAVE], barbers: [SAM, LEE], onClose() {}, ...props })); };
  const select = (name) => view().find((node) => node.type === 'select' && node.props.id === `id-${name}`);
  const options = (name) => nodes(select(name)).filter((node) => node.type === 'option');
  return {
    sent, refresh(next) { props = { ...props, ...next }; },
    options: () => options('barber').map(text),
    /** What the box reads: a select whose value matches no option falls back to its first one. */
    shows(name) { const list = options(name), { value } = select(name).props; return text(list.find((node) => node.props.value === value) ?? list[0]); },
    /** Browsers send no change when the option already shown is picked, or when it is disabled. */
    pick(name, label) {
      const option = options(name).find((node) => text(node) === label);
      assert.ok(option, `${label} is offered`);
      if (this.shows(name) !== label && !option.props.disabled) select(name).props.onChange({ target: { value: option.props.value } });
    },
    async save() { view().find((node) => node.type === 'button' && text(node) === 'Save').props.onClick(); await new Promise(setImmediate); return view().filter((node) => node.type === 'p').map(text).join(); },
  };
}

for (const [why, props] of [['stopped taking bookings', { barbers: [LEE] }], ['no longer does the service', { currentServiceId: 'shave' }]]) {
  test(`a requested barber who ${why} is shown as unavailable, and Any barber can then be chosen`, async () => {
    const zed = form(props);
    assert.equal(zed.shows('barber'), 'Sam (unavailable)');
    assert.match(await zed.save(), /not available for this service\. Choose another barber or Any barber/);
    assert.deepEqual(zed.sent, []);
    zed.pick('barber', 'Any barber');
    assert.equal(zed.shows('barber'), 'Any barber');
    assert.match(await zed.save(), /saved/);
    assert.deepEqual(zed.sent, [[props.currentServiceId ?? 'cut', undefined]]);
    assert.ok(!zed.options().some((label) => label.includes('unavailable')));
  });
}

test('another barber can be chosen instead', async () => {
  const zed = form({ barbers: [LEE] });
  zed.pick('barber', 'Lee · Chair 2');
  await zed.save();
  assert.deepEqual(zed.sent, [['cut', 'lee']]);
});

test('a barber picked in the form who then becomes unavailable is not renamed or replaced', async () => {
  const zed = form({});
  zed.pick('barber', 'Lee · Chair 2');
  zed.refresh({ barbers: [SAM] });
  assert.equal(zed.shows('barber'), 'Barber (unavailable)');
  await zed.save();
  assert.deepEqual(zed.sent, []);
});

test('available, unset and re-chosen barbers behave as before', async () => {
  const zed = form({});
  assert.deepEqual(zed.options(), ['Any barber', 'Sam · Chair 1', 'Lee · Chair 2']);
  assert.equal(zed.shows('barber'), 'Sam · Chair 1');
  await zed.save();
  zed.pick('service', 'Shave');
  assert.equal(zed.shows('barber'), 'Any barber');
  assert.deepEqual(zed.options(), ['Any barber', 'Lee · Chair 2']);
  await zed.save();
  assert.deepEqual(zed.sent, [['cut', 'sam'], ['shave', undefined]]);
  const open = form({ currentBarberId: null, currentBarberName: null });
  assert.equal(open.shows('barber'), 'Any barber');
  await open.save();
  assert.deepEqual(open.sent, [['cut', undefined]]);
});
