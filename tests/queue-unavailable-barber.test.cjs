// Run from the repository root: node --test tests/queue-unavailable-barber.test.cjs
// A guest keeps the barber they asked for when the service changes, or that barber stops taking bookings or the service.
// The real add and change forms; React's hooks and the save command are stand-ins, so no queue entry is changed.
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
const BEARD = { id: 'beard', name: 'Beard', specialistIds: ['sam', 'lee'] };

function form(props, adding = false) {
  const slots = [], sent = [], replies = [], onDraft = (value) => { draft = value; };
  let index = 0, effects = [], draft;
  const jsx = (type, own) => ({ type, props: own });
  const ports = {
    react: {
      useId: () => 'id', useEffect(run, deps) { const slot = slots[index++] ??= {}; if (!slot.deps || deps.some((value, i) => value !== slot.deps[i])) { slot.deps = deps; effects.push(() => { slot.stop?.(); slot.stop = run(); }); } }, useMemo: (make) => make(), useTransition() { const slot = slots[index++] ??= { pending: false }; return [slot.pending, (run) => { slot.pending = true; run().finally(() => { slot.pending = false; }); }]; },
      useState(initial) { const slot = slots[index++] ??= { value: initial }; return [slot.value, (value) => { slot.value = value; }]; },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx }, '@/components/ui/input': { Input: 'input' }, '@/components/ui/label': { Label: 'label' },
    '@/features/platform/lib/useCommandKey': { useCommandKey: () => ({ keyFor: () => 'key', settle() {} }) },
    '@/features/platform/lib/ui': { Notice: 'p', Pill: 'button', Track: 'div', selectClass: '' },
    '../actions/queue': { assignQueueEntryAction: async (input) => { sent.push([input.requestedServiceId, input.requestedBarberId]); return replies.length ? replies.shift() : { success: true, data: { queueEntryId: 'zed' } }; },
      createStaffQueueEntryAction: async (input) => { sent.push([input.requestedServiceId, input.requestedBarberId]); return { success: true, data: { queueEntryId: 'zed' } }; } },
  };
  const out = {};
  Function('exports', 'require', 'document', outputText)(out, (id) => ports[id], { getElementById: () => null });
  const view = () => { index = 0; effects = []; const shown = nodes((adding ? out.AddWalkInForm : out.AssignQueueEntryForm)({ queueEntryId: 'zed', currentServiceId: 'cut', currentBarberId: 'sam', currentBarberName: 'Sam', services: [CUT, SHAVE, BEARD], barbers: [SAM, LEE], onSaving() {}, onDraft, onClose() {}, ...props })); effects.forEach((run) => run()); return shown; };
  const select = (name) => view().find((node) => node.type === 'select' && node.props.id === `id-${name}`);
  const options = (name) => nodes(select(name)).filter((node) => node.type === 'option');
  return {
    sent, replies, draft() { view(); return draft; }, says: () => view().filter((node) => node.type === 'p').map(text).join(), name(value) { view().find((node) => node.props.id === 'id-name').props.onChange({ target: { value } }); },
    refresh(next) { props = { ...props, ...next }; },
    selectedService: () => options('service').find((node) => node.props.value === select('service').props.value)?.props,
    options: () => options('barber').map(text),
    /** What the box reads: a select whose value matches no option falls back to its first one. */
    shows(name) { const list = options(name), { value } = select(name).props; return text(list.find((node) => node.props.value === value) ?? list[0]); },
    /** Browsers send no change when the option already shown is picked, or when it is disabled. */
    pick(name, label) {
      const option = options(name).find((node) => text(node) === label);
      assert.ok(option, `${label} is offered`);
      if (this.shows(name) !== label && !option.props.disabled) select(name).props.onChange({ target: { value: option.props.value } });
    },
    async save() { view().find((node) => node.type === 'button' && /^(Save|Add to queue)$/.test(text(node))).props.onClick(); await new Promise(setImmediate); return view().filter((node) => node.type === 'p').map(text).join(); },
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
  zed.pick('barber', 'Any barber');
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

/** The guest wants Sam and a cut, in either form. */
for (const adding of [true, false]) {
  test(`${adding ? 'Add' : 'Change'}: a removed service stays visible until staff choose a replacement`, async () => {
    const guest = form({}, adding);
    if (adding) guest.name('Alex Kim');
    guest.pick('service', 'Beard');
    guest.refresh({ services: [CUT] });
    assert.equal(guest.shows('service'), 'Service (unavailable)');
    assert.equal(guest.selectedService().disabled, true);
    assert.equal(guest.selectedService().value, 'beard');
    assert.deepEqual(guest.sent, []);
    assert.equal(guest.shows('barber'), adding ? 'Any barber' : 'Sam · Chair 1');
    guest.refresh({ services: [CUT, BEARD] });
    assert.equal(guest.shows('service'), 'Beard');
    guest.refresh({ services: [CUT] });
    guest.pick('service', adding ? 'Decide later' : 'Cut');
    await guest.save();
    assert.deepEqual(guest.sent, [adding ? [undefined, undefined] : ['cut', 'sam']]);
  });
}

test('Change: a saved choice is not confirmed alongside an unavailable service or barber', async () => {
  const guest = form({});
  assert.match(await guest.save(), /barber saved/);
  guest.refresh({ services: [BEARD] });
  assert.doesNotMatch(guest.says(), /barber saved/);
  guest.refresh({ services: [CUT], barbers: [LEE] });
  assert.doesNotMatch(guest.says(), /barber saved/);
});

function wantsSam(adding) {
  const zed = form({}, adding);
  if (adding) { zed.name('Zed'); zed.pick('service', 'Cut'); zed.pick('barber', 'Sam'); }
  return zed;
}
for (const [where, adding] of [['Change', false], ['Add walk-in', true]]) {
  const sam = adding ? 'Sam' : 'Sam · Chair 1', lee = adding ? 'Lee' : 'Lee · Chair 2';

  test(`${where}: a new service the requested barber also does keeps them`, async () => {
    const zed = wantsSam(adding);
    zed.pick('service', 'Beard');
    assert.equal(zed.shows('barber'), sam);
    await zed.save();
    assert.deepEqual(zed.sent, [['beard', 'sam']]);
  });

  test(`${where}: passing through a service they do not do, and back, keeps them`, async () => {
    const zed = wantsSam(adding);
    zed.pick('service', 'Shave');
    zed.pick('service', 'Cut');
    assert.equal(zed.shows('barber'), sam);
    await zed.save();
    assert.deepEqual(zed.sent, [['cut', 'sam']]);
  });

  test(`${where}: a service they do not do is never saved as Any barber unless staff choose it`, async () => {
    for (const [choice, saved] of [['Any barber', undefined], [lee, 'lee']]) {
      const zed = wantsSam(adding);
      zed.pick('service', 'Shave');
      assert.equal(zed.shows('barber'), 'Sam (unavailable)');
      assert.match(await zed.save(), /not available for this service\. Choose another barber or Any barber/);
      assert.deepEqual(zed.sent, []);
      zed.pick('barber', choice);
      await zed.save();
      assert.deepEqual(zed.sent, [['shave', saved]]);
    }
  });
}

test('Add walk-in: the next guest starts with Any barber', async () => {
  const zed = wantsSam(true);
  await zed.save();
  assert.equal(zed.shows('barber'), 'Any barber');
  assert.equal(zed.shows('service'), 'Decide later');
});

test('Change: "saved" is shown only while the form shows what was saved', async () => {
  const zed = form({});
  zed.pick('service', 'Beard');
  assert.match(await zed.save(), /saved/);
  zed.pick('service', 'Cut');
  assert.equal(zed.says(), '');
  zed.pick('service', 'Beard');
  assert.match(zed.says(), /saved/);
  zed.pick('barber', 'Any barber');
  assert.equal(zed.says(), '');
  assert.match(await zed.save(), /saved/);
  assert.deepEqual(zed.sent, [['beard', 'sam'], ['beard', undefined]]);
});

test('Change: a choice made while another is being saved is not called saved', async () => {
  const zed = form({});
  let reply;
  zed.replies.push(new Promise((resolve) => { reply = resolve; }));
  await zed.save();
  zed.pick('service', 'Beard');
  reply({ success: true, data: { queueEntryId: 'zed' } });
  await new Promise(setImmediate);
  assert.equal(zed.says(), '');
  assert.match(await zed.save(), /saved/);
  assert.deepEqual(zed.sent, [['cut', 'sam'], ['beard', 'sam']]);
});

test('Change: after a refused or unconfirmed save, going back to the earlier choice does not call it saved', async () => {
  for (const [reply, says] of [[{ success: false, error: 'Not allowed.' }, /Not allowed\./], [{ then: (_resolve, reject) => reject(new Error('offline')) }, /may have been saved\. Submit again/]]) {
    const zed = form({});
    await zed.save();
    zed.replies.push(reply);
    zed.pick('service', 'Beard');
    assert.match(await zed.save(), says);
    zed.pick('service', 'Cut');
    assert.match(zed.says(), says);
    assert.doesNotMatch(zed.says(), /barber saved/);
  }
});

test('Change: says when what it shows is not yet on the guest', async () => {
  const zed = form({});
  assert.equal(zed.draft(), null);
  zed.pick('service', 'Beard');
  assert.equal(zed.draft(), 'unsaved');
  zed.pick('service', 'Cut');
  assert.equal(zed.draft(), null);
  zed.pick('barber', 'Any barber');
  assert.equal(zed.draft(), 'unsaved');
  let reply;
  zed.replies.push(new Promise((resolve) => { reply = resolve; }));
  await zed.save();
  assert.equal(zed.draft(), 'saving');
  reply({ success: false, error: 'Not allowed.' });
  await new Promise(setImmediate);
  assert.equal(zed.draft(), 'unsaved');
  await zed.save();
  zed.refresh({ currentBarberId: null });
  assert.equal(zed.draft(), null);
});
