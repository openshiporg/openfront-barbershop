// Run from the repository root: node --test tests/queue-live-refresh.test.cjs
// The queue stops refreshing itself while a guest is being edited. It must start again once that form is gone.
// The real screen and live-refresh hook; React's hooks, the clock, the router and the queue commands are stand-ins.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const text = (node) => (Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '');
const nodes = (node) => (Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.header), ...nodes(node.props.actions), ...nodes(node.props.children)] : []);

const guest = (id, status = 'waiting') => ({ id, customerName: id, status, checkedInAt: '2026-01-02T00:00:00Z', requestedService: { id: 'cut', name: 'Cut' } });

function desk(...guests) {
  const slots = [], timers = new Set(), listeners = new Set(), loaded = new Map();
  let sent = 0, index = 0, stale = false, effects = [], refreshes = 0, answer = { success: true }, reread = { success: false, kind: 'unavailable' }, reads = 0;
  const page = (active) => ({ active, served: [], counts: {}, activeMatching: active.length, search: '', page: 1, pageSize: 100, services: [], barbers: [], timeZone: 'UTC' });
  let data = page(guests);
  const changed = (before, deps) => !before || deps.some((value, i) => !Object.is(value, before[i]));
  const remember = (make, deps) => { const slot = slots[index++] ??= {}; if (changed(slot.deps, deps)) Object.assign(slot, { deps, value: make() }); return slot.value; };
  const react = {
    Fragment: 'fragment', useMemo: remember, useCallback: (run, deps) => remember(() => run, deps),
    useRef: (value) => slots[index++] ??= { current: value },
    useState(initial) {
      const slot = slots[index++] ??= { value: typeof initial === 'function' ? initial() : initial };
      return [slot.value, (next) => { slot.value = typeof next === 'function' ? next(slot.value) : next; stale = true; }];
    },
    useTransition() { const slot = slots[index++] ??= { jobs: 0 }; return [slot.jobs > 0, (run) => { const job = run(); if (job?.then) { slot.jobs++; job.finally(() => { slot.jobs--; }); } }]; },
    useEffect(run, deps) { const slot = slots[index++] ??= {}; if (changed(slot.deps, deps)) { slot.deps = deps; effects.push(() => { slot.stop?.(); slot.stop = run(); }); } },
  };
  const router = { refresh() { refreshes++; } };
  const jsx = (type, props) => ({ type, props });
  const outcome = (value) => { if (value instanceof Error) throw value; return value; };
  const command = async () => { sent++; return outcome(answer); };
  const ports = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' }, 'next/link': { __esModule: true, default: 'a' }, 'next/form': { __esModule: true, default: 'form' }, 'next/navigation': { useRouter: () => router },
    'lucide-react': new Proxy({}, { get: () => 'svg' }), 'lib/utils': { cn: () => '' }, 'features/dashboard/components/PageContainer': { PageContainer: 'main' },
    'features/platform/lib/ui': { liveStamp: () => '', Notice: 'p', PageHeader: 'header', Pager: 'nav', Pill: 'button', PillLink: 'a', Section: 'section', StatusCell: 'span', Track: 'div' },
    'features/platform/booking/components/FloorKit': { ChairStrip: 'ul', sinceLabel: () => '', stack: {} },
    'features/platform/queue/actions/queue': { updateQueueEntryStatus: command, createAppointmentFromQueue: command, getQueueData: async () => { reads++; return outcome(reread); } },
    'features/platform/queue/components/QueueForms': { AddWalkInForm: 'add-form', AssignQueueEntryForm: 'edit-form' },
  };
  const window = {
    setInterval: (run, every) => { const timer = { run, every }; timers.add(timer); return timer; }, clearInterval: (timer) => timers.delete(timer),
    addEventListener: (_name, run) => listeners.add(run), removeEventListener: (_name, run) => listeners.delete(run),
  };
  function load(name) {
    if (ports[name]) return ports[name];
    if (loaded.has(name)) return loaded.get(name);
    const file = ['.tsx', '.ts'].map((extension) => path.join(root, name + extension)).find(fs.existsSync);
    assert.ok(file, `Missing ${name}`);
    const out = {};
    loaded.set(name, out);
    const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } });
    Function('exports', 'require', 'window', 'document', outputText)(out, (id) => load(id.startsWith('@/') ? id.slice(2) : id.startsWith('.') ? path.join(path.dirname(name), id) : id), window, { visibilityState: 'visible' });
    return out;
  }
  const { QueuePageClient } = load('features/platform/queue/screens/QueuePageClient');
  const view = () => {
    let tree;
    do {
      index = 0; stale = false; effects = [];
      tree = nodes(QueuePageClient({ breadcrumbs: [], data }));
      effects.forEach((run) => run());
    } while (stale);
    return tree;
  };
  const row = (id) => view().find((node) => node.type === 'tr' && text(node).includes(id));
  return {
    /** The queue as the server next returns it. */
    queue(...next) { data = page(next); view(); },
    answer(next) { answer = next; },
    /** The queue as a reread finds it: guests, or an Error or refusal. */
    reread(...next) { reread = next[0]?.customerName ? { success: true, data: page(next) } : next[0]; },
    counts: () => ({ sent, reads, refreshes }),
    openAdd() { view().find((node) => node.type === 'button' && text(node) === 'Add walk-in').props.onClick(); view(); },
    adding: () => view().some((node) => node.type === 'add-form'),
    shows: (id) => Boolean(row(id)),
    labels: (id) => nodes(row(id)).filter((node) => node.type === 'button').map(text),
    says: () => view().filter((node) => node.type === 'p' && node.props.tone).map(text).join(),
    async click(id, label) {
      const button = nodes(row(id)).find((node) => node.type === 'button' && text(node) === label);
      assert.ok(button, `${label} for ${id}`);
      button.props.onClick();
      await new Promise(setImmediate);
      view();
    },
    draft(value) { view().find((node) => node.type === 'edit-form').props.onDraft(value); },
    off: (id) => nodes(row(id)).filter((node) => node.type === 'button' && node.props.disabled).map(text),
    rowSays: (id) => text(row(id)),
    editing: () => view().filter((node) => node.type === 'edit-form').map((node) => node.props.queueEntryId),
    close() { view().find((node) => node.type === 'edit-form').props.onClose(); view(); },
    /** Whether a minute passing, and coming back to the tab, each refresh the queue. */
    refreshes() {
      view();
      const before = refreshes;
      timers.forEach((timer) => { if (timer.every === 60_000) timer.run(); });
      const minute = refreshes - before;
      listeners.forEach((run) => run());
      return [minute, refreshes - before - minute];
    },
  };
}
const LIVE = [1, 1], PAUSED = [0, 0];

test('the queue refreshes itself again after the guest being edited leaves', async () => {
  const shop = desk(guest('Zed'), guest('Ann'));
  await shop.click('Zed', 'Change');
  assert.deepEqual(shop.refreshes(), PAUSED);
  await shop.click('Zed', 'Left');
  shop.queue(guest('Ann'));
  assert.deepEqual(shop.editing(), []);
  assert.deepEqual(shop.refreshes(), LIVE);
});

test('it also refreshes again when another page of guests is opened', async () => {
  const shop = desk(guest('Zed'));
  await shop.click('Zed', 'Change');
  shop.queue(guest('Ann'));
  assert.deepEqual(shop.refreshes(), LIVE);
});

test('seating the guest closes a form the server would refuse', async () => {
  const shop = desk(guest('Zed'));
  await shop.click('Zed', 'Change');
  await shop.click('Zed', 'Seat');
  shop.queue(guest('Zed', 'in_chair'));
  assert.deepEqual(shop.editing(), []);
  assert.deepEqual(shop.refreshes(), LIVE);
});

test('an edit in progress stays open and paused when someone else leaves, the guest is contacted, or Left is refused', async () => {
  const shop = desk(guest('Zed'), guest('Ann'));
  await shop.click('Zed', 'Change');
  await shop.click('Ann', 'Left');
  shop.queue(guest('Zed'));
  await shop.click('Zed', 'Contacted');
  shop.queue(guest('Zed', 'texted'));
  shop.answer({ success: false, error: 'Not allowed' });
  await shop.click('Zed', 'Left');
  assert.deepEqual(shop.editing(), ['Zed']);
  assert.deepEqual(shop.refreshes(), PAUSED);
});

test('opening, switching and closing the form work as before', async () => {
  const shop = desk(guest('Zed'), guest('Ann'));
  assert.deepEqual(shop.refreshes(), LIVE);
  await shop.click('Zed', 'Change');
  await shop.click('Ann', 'Change');
  assert.deepEqual(shop.editing(), ['Ann']);
  assert.deepEqual(shop.refreshes(), PAUSED);
  await shop.click('Ann', 'Change');
  assert.deepEqual(shop.editing(), []);
  await shop.click('Zed', 'Change');
  shop.close();
  assert.deepEqual(shop.refreshes(), LIVE);
});

for (const [how, answer, says] of [['refused', { success: false, error: 'Already seated.' }, /^Already seated\.$/], ['interrupted', new Error('offline'), /^Connection interrupted\./]]) {
  test(`with a walk-in being typed, a ${how} action rereads the queue once and never repeats itself`, async () => {
    const shop = desk(guest('Zed'), guest('Ann'));
    shop.openAdd();
    shop.answer(answer);
    shop.reread(guest('Zed', 'in_chair'), guest('Ann'));
    await shop.click('Zed', 'Seat');
    assert.deepEqual(shop.labels('Zed'), []);
    assert.match(shop.says(), says);
    assert.doesNotMatch(shop.says(), /out of date/);
    assert.equal(shop.adding(), true);
    assert.deepEqual(shop.counts(), { sent: 1, reads: 1, refreshes: 0 });
    shop.queue(guest('Ann'));
    assert.equal(shop.shows('Zed'), false, 'newer page data replaces the reread');
    assert.equal(shop.labels('Ann').length, 4);
  });
}

test('if the reread fails too, the reason stays with a warning, and the walk-in is kept', async () => {
  for (const failed of [new Error('offline'), { success: false, kind: 'unavailable' }]) {
    const shop = desk(guest('Zed'));
    shop.openAdd();
    shop.answer(new Error('offline'));
    shop.reread(failed);
    await shop.click('Zed', 'Seat');
    assert.match(shop.says(), /^Connection interrupted\..*could not be reloaded and may be out of date\.$/);
    assert.equal(shop.adding(), true);
    assert.deepEqual(shop.counts(), { sent: 1, reads: 1, refreshes: 0 });
  }
});

test('an action that worked is not followed by a reread', async () => {
  const shop = desk(guest('Zed'));
  await shop.click('Zed', 'Contacted');
  assert.deepEqual(shop.counts(), { sent: 1, reads: 0, refreshes: 0 });
});

test('a guest cannot be seated with the old service while a change to it is unsaved or being saved', async () => {
  const shop = desk(guest('Zed'), guest('Ann'));
  await shop.click('Zed', 'Change');
  assert.deepEqual(shop.off('Zed'), []);
  shop.draft('unsaved');
  assert.deepEqual(shop.off('Zed'), ['Seat']);
  assert.match(shop.rowSays('Zed'), /Save or close the change to seat/);
  assert.deepEqual(shop.off('Ann'), []);
  shop.draft('saving');
  assert.deepEqual(shop.off('Zed'), ['Seat', 'Change']);
  assert.deepEqual(shop.off('Ann'), ['Change'], 'opening another form would hide how the save ended');
  shop.draft(null);
  assert.deepEqual([shop.off('Zed'), shop.off('Ann')], [[], []]);
  await shop.click('Zed', 'Seat');
  assert.equal(shop.counts().sent, 1);
});
