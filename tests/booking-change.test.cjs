// Run from the repository root: node --test tests/booking-change.test.cjs
// Rescheduling a visit or changing its barber: staff must see how it ended, and never undo a change made at another station.
// The real board and change form; React's hooks, the page kit and the server action are stand-ins, so no visit is changed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..'), BOOKING = 'features/platform/booking/';
const text = (node) => (Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '');
const DAY = new Date().toISOString().slice(0, 10);
const visit = (id, more = {}) => ({ id, status: 'confirmed', startsAt: `${DAY}T10:00:00.000Z`, customer: { firstName: id }, barber: { id: 'sam', displayName: 'Sam' }, ...more });
const LEE = { barber: { id: 'lee', displayName: 'Lee' } };

function desk(...visits) {
  const mounted = new Map(), sent = [], loaded = new Map();
  let hooks, index, effects, paused, answer;
  const jsx = (type, props) => ({ type, props });
  const slot = (make) => hooks[index++] ??= make();
  const ports = {
    react: {
      Fragment: 'fragment', useId: () => 'change', useMemo: (make) => make(), useRef: (current) => slot(() => ({ current })),
      useState(value) { const own = slot(() => ({ value })); return [own.value, (next) => { own.value = typeof next === 'function' ? next(own.value) : next; }]; },
      useTransition() { const own = slot(() => ({ pending: false })); return [own.pending, (run) => { own.pending = true; run().finally(() => { own.pending = false; }); }]; },
      useEffect(run) { const own = slot(() => ({})); if (!own.ran) { own.ran = true; effects.push(() => { own.stop = run(); }); } },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' }, 'next/link': { default: 'a' }, 'next/navigation': { useRouter: () => ({}) }, 'lucide-react': {}, 'lib/utils': { cn: () => '' },
    'components/ui/input': { Input: 'input' }, 'components/ui/label': { Label: 'label' }, 'features/dashboard/components/PageContainer': { PageContainer: 'main' },
    'features/platform/lib/useLiveRefresh': { useLiveRefresh: (options) => { paused = options.paused; return { now: Date.now(), lastRefreshedAt: new Date(0) }; } },
    'features/platform/lib/useCommandKey': { useCommandKey: () => ({ keyFor: JSON.stringify, settle() {} }) },
    'features/platform/lib/ui': { liveStamp: () => '', Notice: 'notice', Pill: 'button', PillLink: 'a', Section: 'section', StatusCell: 'span', Track: 'div', selectClass: '' },
    [`${BOOKING}components/FloorKit`]: { Segmented: 'segmented', sinceLabel: () => '', stack: {} }, [`${BOOKING}components/StaffBookingForm`]: {}, [`${BOOKING}components/RefundDepositButton`]: {},
    [`${BOOKING}actions/appointments`]: { manageStaffAppointmentAction: (input, key) => { sent.push({ ...input, key }); return new Promise((resolve, reject) => { answer = { resolve, reject }; }); } },
  };
  function load(name) {
    if (ports[name]) return ports[name];
    if (loaded.has(name)) return loaded.get(name);
    const file = ['.tsx', '.ts'].map((extension) => path.join(root, name + extension)).find(fs.existsSync);
    assert.ok(file, name);
    const out = {};
    loaded.set(name, out);
    const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } });
    Function('exports', 'require', outputText)(out, (id) => load(id.startsWith('@/') ? id.slice(2) : id.startsWith('.') ? path.join(path.dirname(name), id) : id));
    return out;
  }
  const { BookingBoardPageClient } = load(`${BOOKING}screens/BookingBoardPageClient`), { AppointmentChangeForm } = load(`${BOOKING}components/AppointmentChangeForm`);
  function view() {
    const live = new Set();
    effects = [];
    const draw = (Component, props, key) => { live.add(key); if (!mounted.has(key)) mounted.set(key, []); hooks = mounted.get(key); index = 0; return nodes(Component(props)); };
    const nodes = (node) => (Array.isArray(node) ? node.flatMap(nodes) : !node?.props ? [] : node.type === AppointmentChangeForm ? draw(node.type, node.props, `form ${node.props.appointmentId}`) : [node, ...nodes(node.props.children)]);
    const all = draw(BookingBoardPageClient, { breadcrumbs: [], data: {
      timeZone: 'UTC', date: DAY, status: 'confirmed', page: 1, pageSize: 50, matching: visits.length, appointments: visits, services: [], statusCounts: {}, metrics: {},
      barbers: ['Sam', 'Lee'].map((displayName) => ({ id: displayName.toLowerCase(), displayName })),
    } }, 'board');
    for (const [key, own] of mounted) if (!live.has(key)) { own.forEach((part) => part.stop?.()); mounted.delete(key); }
    effects.forEach((run) => run());
    return all;
  }
  const button = (label, id) => { const all = view(), from = id ? all.findIndex((node) => node.props.id === `appt-${id}`) : 0; return all.slice(from).find((node) => node.type === 'button' && text(node) === label); };
  const field = (name) => view().find((node) => node.props.id === `change-${name}` && node.type !== 'label')?.props;
  return {
    sent, paused: () => { view(); return paused; },
    /** As in a browser, a disabled button does nothing. */
    click(label, id) { const { props } = button(label, id); if (!props.disabled) props.onClick(); },
    type(name, value) { field(name).onChange({ target: { value } }); },
    value: (name) => field(name)?.value,
    cancelling() { view().find((node) => node.type === 'segmented').props.onChange('cancel'); },
    /** The board as next loaded, for this day or another. */
    board(...next) { visits = next; view(); },
    async answer(result) { view(); if (result instanceof Error) answer.reject(result); else answer.resolve(result); await new Promise(setImmediate); },
    says: () => view().filter((node) => node.type === 'notice' || node.props.role === 'alert').map(text).join(' | '),
  };
}
const saved = (more = {}) => ({ success: true, data: { appointmentId: 'Zed', ...more } });
const TAKEN = { success: false, error: 'That slot is taken.' };
/** Zed's change form, with a new time and a reason. */
function moving() {
  const page = desk(visit('Zed'), visit('Ann'));
  page.click('Change', 'Zed');
  page.type('time', '15:00');
  page.type('reason', 'Asked');
  return page;
}

test('a visit moved off this day still says how it went, and the board refreshes itself again', async () => {
  const page = moving();
  assert.equal(page.paused(), true);
  page.click('Save change');
  page.board(visit('Ann'));
  await page.answer(saved({ feeAmount: 1500, depositConsequence: 'manual_review' }));
  assert.match(page.says(), /^Zed: Appointment updated\. Policy fee recorded: \$15\.00.*Deposit follow-up: manual review\.$/);
  assert.equal(page.value('reason'), undefined);
  assert.equal(page.paused(), false);
});

test('a cancelled visit closes its form and resumes refresh', async () => {
  const page = moving();
  page.cancelling();
  page.click('Cancel appointment');
  await page.answer(saved());
  page.board(visit('Zed', { status: 'cancelled' }), visit('Ann'));
  assert.match(page.says(), /^Zed: Appointment cancelled/);
  assert.equal(page.paused(), false);
});

test('while a change is being saved its form cannot be closed or swapped, so a refusal is seen and the entry kept', async () => {
  for (const [result, says] of [[TAKEN, /^That slot is taken\.$/], [new Error('private'), /^Connection interrupted\. The change may have been recorded/]]) {
    const page = moving();
    page.click('Save change');
    page.click('Change', 'Zed');
    page.click('Change', 'Ann');
    await page.answer(result);
    assert.match(page.says(), says);
    assert.deepEqual([page.value('time'), page.value('reason')], ['15:00', 'Asked']);
    page.click('Save change');
    assert.equal(page.sent.length, 2);
    assert.equal(page.sent[0].key, page.sent[1].key);
    await page.answer(saved());
    assert.match(page.says(), /^Zed: Appointment updated/);
  }
});

test('a refusal that arrives after another day was opened is still reported, by name', async () => {
  const page = moving();
  page.click('Save change');
  page.board(visit('Kim'));
  await page.answer(TAKEN);
  assert.equal(page.says(), 'Zed: That slot is taken.');
  assert.equal(page.paused(), false);
});

test('saving an edited time never puts back the barber another station changed, nor the other way round', async () => {
  const page = moving();
  page.board(visit('Zed', LEE), visit('Ann'));
  assert.equal(page.value('barber'), 'lee');
  assert.equal(page.value('time'), '15:00');
  page.click('Save change');
  assert.deepEqual([page.sent[0].startsAt, page.sent[0].barberId], [`${DAY}T15:00:00.000Z`, undefined]);

  const other = desk(visit('Zed'));
  other.click('Change', 'Zed');
  other.type('barber', 'lee');
  other.type('reason', 'Asked');
  other.board(visit('Zed', { startsAt: `${DAY}T12:00:00.000Z` }));
  assert.equal(other.value('time'), '12:00');
  other.click('Save change');
  assert.deepEqual([other.sent[0].startsAt, other.sent[0].barberId], [undefined, 'lee']);
});

test('nothing edited, no reason, and closing without saving behave as before', () => {
  const page = desk(visit('Zed'));
  page.click('Change', 'Zed');
  page.click('Save change');
  assert.equal(page.says(), 'Enter a reason for this change.');
  page.type('reason', 'Asked');
  page.click('Save change');
  assert.equal(page.says(), 'Choose a different time or barber.');
  assert.deepEqual(page.sent, []);
  page.click('Close');
  assert.equal(page.paused(), false);
});
