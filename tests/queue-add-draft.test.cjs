// Run from the repository root: node --test tests/queue-add-draft.test.cjs
// Adding walk-ins one after another: a finished save must never wipe the next guest's details, or leave the last guest's behind.
// The real form and request keys; React's hooks and the save command are stand-ins, so nobody is added to a queue.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const source = (name) => ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', 'features/platform', name), 'utf8'), {
  fileName: name, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;
const text = (node) => (Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '');
/** Every element, with whether an enclosing fieldset has disabled it. */
const nodes = (node, locked = false) => {
  if (Array.isArray(node)) return node.flatMap((child) => nodes(child, locked));
  if (!node?.props) return [];
  const off = locked || Boolean(node.props.disabled);
  return [{ ...node, locked: off }, ...nodes(node.props.children, off)];
};

function form() {
  const slots = [], sent = [], saving = [], moves = [], stored = new Map();
  let index = 0, answer, effects = [], shown = [];
  const jsx = (type, props) => ({ type, props });
  const react = {
    useId: () => 'id', useEffect(run, deps) { const slot = slots[index++] ??= {}; if (!slot.deps || deps.some((value, i) => value !== slot.deps[i])) { slot.deps = deps; effects.push(run); } }, useMemo: (make) => make(), useCallback: (run) => run,
    useState(initial) { const slot = slots[index++] ??= { value: initial }; return [slot.value, (value) => { slot.value = value; }]; },
    useTransition() { const slot = slots[index++] ??= { pending: false }; return [slot.pending, (run) => { slot.pending = true; run().finally(() => { slot.pending = false; }); }]; },
  };
  const window = { sessionStorage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key) } };
  const keys = {}, out = {};
  Function('exports', 'require', 'window', source('lib/useCommandKey.ts'))(keys, () => react, window);
  const ports = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx }, '@/components/ui/input': { Input: 'input' }, '@/components/ui/label': { Label: 'label' },
    '@/features/platform/lib/useCommandKey': keys, '@/features/platform/lib/ui': { Notice: 'p', Pill: 'button', Track: 'div', selectClass: '' },
    '../actions/queue': { createStaffQueueEntryAction: (input, key) => { sent.push({ name: input.customerName, phone: input.phone, wait: input.quotedWaitMinutes, key }); return new Promise((resolve, reject) => { answer = { resolve, reject }; }); } },
  };
  // Focus lands on what is already drawn, so what the field is described by is read at that moment.
  const document = { getElementById: (id) => ({ focus() { const by = shown.find((node) => node.props.id === id).props['aria-describedby']; moves.push([id.slice(3), by ? text(shown.find((node) => node.props.id === by)) : '']); } }) };
  Function('exports', 'require', 'document', source('queue/components/QueueForms.tsx'))(out, (id) => ports[id], document);
  const view = () => { index = 0; effects = []; shown = nodes(out.AddWalkInForm({ services: [{ id: 'cut', name: 'Cut', specialistIds: [] }], barbers: [{ id: 'sam', displayName: 'Sam' }], onSaving: (value) => saving.push(value), onClose() {} })); effects.forEach((run) => run()); return shown; };
  const field = (name) => view().find((node) => node.props.id === `id-${name}` && node.type !== 'label');
  return {
    sent, saving,
    /** Where focus was moved since last asked, with what is read out there. */
    moved() { view(); return moves.splice(0); },
    /** Types as a person can: a locked field takes nothing. Returns whether it was accepted. */
    type(name, value) { const own = field(name); if (own.locked) return false; own.props.onChange({ target: { value } }); return true; },
    value: (name) => field(name).props.value,
    locked: () => ['name', 'phone', 'party', 'service', 'barber', 'wait', 'notes'].filter((name) => field(name).locked).length,
    add() { const button = view().find((node) => node.type === 'button' && /Add/.test(text(node))); if (!button.locked) button.props.onClick(); },
    async finish(result) { if (result instanceof Error) answer.reject(result); else answer.resolve(result); await new Promise(setImmediate); },
    says: () => view().filter((node) => node.type === 'p').map(text).join(),
  };
}
const ADDED = { success: true, data: { queueEntryId: 'entry' } };

test('details accepted for the next guest are never erased by the previous save', async () => {
  const desk = form();
  desk.type('name', 'Ann');
  desk.type('phone', '555-0100');
  desk.add();
  const early = desk.type('name', 'Zed');
  await desk.finish(ADDED);
  if (early) assert.equal(desk.value('name'), 'Zed', 'the form accepted Zed, then erased him');
  assert.match(desk.says(), /Ann added to the queue/);

  assert.equal(desk.locked(), 0);
  assert.equal(desk.value('phone'), '', 'Ann is not carried into the next guest');
  desk.type('name', 'Zed');
  desk.type('phone', '555-0200');
  assert.equal(desk.value('name'), 'Zed');
  desk.add();
  await desk.finish(ADDED);
  assert.deepEqual(desk.sent.map(({ name, phone }) => [name, phone]), [['Ann', '555-0100'], ['Zed', '555-0200']]);
  assert.notEqual(desk.sent[0].key, desk.sent[1].key);
});

test('every field is locked while saving, and the button cannot send twice', async () => {
  const desk = form();
  desk.type('name', 'Ann');
  assert.equal(desk.locked(), 0);
  desk.add();
  assert.equal(desk.locked(), 7);
  desk.add();
  assert.equal(desk.sent.length, 1);
  await desk.finish(ADDED);
});

for (const [name, result, message] of [['refused', { success: false, error: 'Walk-ins are closed.' }, /closed/], ['interrupted', new Error('offline'), /Submit again without changes/]]) {
  test(`after a ${name} save the guest's own details are still there, and trying again reuses the request`, async () => {
    const desk = form();
    desk.type('name', 'Ann');
    desk.type('phone', '555-0100');
    desk.add();
    desk.type('name', 'Zed');
    await desk.finish(result);
    assert.match(desk.says(), message);
    assert.deepEqual([desk.value('name'), desk.value('phone')], ['Ann', '555-0100']);
    desk.add();
    await desk.finish(ADDED);
    assert.equal(desk.sent[1].name, 'Ann');
    assert.equal(desk.sent[1].key, desk.sent[0].key);
  });
}

test('a failed check keeps the draft editable', () => {
  const desk = form();
  desk.type('name', 'Ann');
  desk.type('phone', '12');
  desk.add();
  assert.match(desk.says(), /at least 7 digits/);
  assert.deepEqual(desk.sent, []);
  assert.equal(desk.type('phone', '555-0100'), true);
  assert.equal(desk.value('name'), 'Ann');
});

test('a quoted wait belongs to one guest: the next is saved without one unless staff quote it', async () => {
  const desk = form();
  for (const [name, wait] of [['Ann', '45'], ['Zed', null], ['Lee', '0'], ['Kim', null], ['Max', '20']]) {
    assert.equal(desk.value('wait'), '', `${name} starts with no quote`);
    desk.type('name', name);
    if (wait !== null) desk.type('wait', wait);
    desk.add();
    await desk.finish(ADDED);
  }
  assert.deepEqual(desk.sent.map(({ name, wait }) => [name, wait]), [['Ann', 45], ['Zed', null], ['Lee', 0], ['Kim', null], ['Max', 20]]);
});

test('a guest who was already added clears the quote too', async () => {
  const desk = form();
  desk.type('name', 'Ann');
  desk.type('wait', '45');
  desk.add();
  await desk.finish({ success: true, data: { queueEntryId: 'entry', replayed: true } });
  assert.match(desk.says(), /already added/);
  assert.equal(desk.value('wait'), '');
});

test('a refused, interrupted or invalid entry keeps its quote for the retry', async () => {
  for (const result of [{ success: false, error: 'Walk-ins are closed.' }, new Error('offline')]) {
    const desk = form();
    desk.type('name', 'Ann');
    desk.type('wait', '45');
    desk.add();
    await desk.finish(result);
    assert.equal(desk.value('wait'), '45');
    desk.add();
    await desk.finish(ADDED);
    assert.deepEqual(desk.sent.map(({ wait }) => wait), [45, 45]);
    assert.equal(desk.sent[0].key, desk.sent[1].key);
  }
  const desk = form();
  desk.type('name', 'Ann');
  desk.type('wait', '999');
  desk.add();
  assert.match(desk.says(), /0 to 480/);
  assert.equal(desk.value('wait'), '999');
  assert.deepEqual(desk.sent, []);
});

test('the page is told while a guest is being saved, however it ends, and not for an entry that was never sent', async () => {
  for (const result of [ADDED, { success: false, error: 'Walk-ins are closed.' }, new Error('offline')]) {
    const desk = form();
    desk.add();
    assert.deepEqual(desk.saving, []);
    desk.type('name', 'Ann');
    desk.add();
    assert.deepEqual(desk.saving, [true]);
    await desk.finish(result);
    assert.deepEqual(desk.saving, [true, false]);
  }
});

test('every refusal, even the same one again, moves to the field to correct with its reason, and keeps the entry', async () => {
  const desk = form();
  desk.type('name', 'Zed');
  desk.type('phone', '555');
  desk.type('party', '9');
  desk.type('wait', '999');
  for (const [field, reason, fixed] of [['phone', /at least 7 digits/, '555-0100'], ['party', /from 1 to 8/, '2'], ['wait', /from 0 to 480/, '20']]) {
    for (let press = 0; press < 3; press++) {
      desk.add();
      const [[where, heard], ...more] = desk.moved();
      assert.equal(where, field);
      assert.match(heard, reason);
      assert.deepEqual(more, []);
    }
    assert.equal(desk.value('name'), 'Zed');
    desk.type(field, fixed);
    assert.deepEqual(desk.moved(), [], 'typing never moves focus');
  }
  assert.deepEqual(desk.sent, []);
  desk.add();
  await desk.finish(ADDED);
  assert.deepEqual(desk.moved(), []);
  assert.deepEqual(desk.sent.map(({ name, phone, wait }) => [name, phone, wait]), [['Zed', '555-0100', 20]]);
});

test('a refusal from the server names no field, so it moves nowhere', async () => {
  const desk = form();
  desk.add();
  assert.deepEqual(desk.moved().map(([field]) => field), ['name']);
  desk.type('name', 'Zed');
  desk.add();
  await desk.finish({ success: false, error: 'Walk-ins are closed.' });
  assert.deepEqual(desk.moved(), []);
  assert.match(desk.says(), /closed/);
});
