// Run from the repository root: node --test tests/queue-focus.test.cjs
// Seat, Contacted and Left disable the button just pressed and then take it, or its row, away, and a form's Close goes with the form. Keyboard staff must keep their place.
// The real screen over a small stand-in page that drops focus the way a browser does. Queue commands are stand-ins; no guest is changed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const file = path.join(__dirname, '..', 'features/platform/queue/screens/QueuePageClient.tsx');
const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  fileName: file, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
});
const text = (node) => (Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '');
const guest = (id, status = 'waiting') => ({ id, customerName: id, status, checkedInAt: '2026-01-02T00:00:00Z', requestedService: { id: 'cut', name: 'Cut' } });

/** Which guest a row is about, read from what it says. */
const who = (row) => (row ? text(row).match(/Ann|Ben|Cal/)?.[0] ?? '' : '');

function desk(...names) {
  let guests = names.map((name) => guest(name)), index = 0, effects = [], reply;
  const slots = [], sent = [], page = new Map(), body = {}, document = { body, activeElement: body, getElementById: (id) => [...page.values()].find((element) => element.id === id) ?? null };
  const command = (id, status) => { sent.push(`${id} ${status}`); return new Promise((resolve) => { reply = (result) => { if (result.success) guests = status === 'left' ? guests.filter((entry) => entry.id !== id) : guests.map((entry) => (entry.id === id ? guest(id, status) : entry)); resolve(result); }; }); };
  const jsx = (type, props) => ({ type, props });
  /** Each form reduced to one field and its own Close. */
  const closing = (form) => ({ onClose }) => [jsx('input', { id: `${form}-field` }), jsx('button', { id: `${form}-close`, onClick: onClose })];
  const ports = {
    react: {
      Fragment: 'fragment', useMemo: (make) => make(), useRef: (value) => slots[index++] ??= { current: value },
      useState(value) { const slot = slots[index++] ??= { value }; return [slot.value, (next) => { slot.value = typeof next === 'function' ? next(slot.value) : next; }]; },
      useTransition() { const slot = slots[index++] ??= { pending: false }; return [slot.pending, (run) => { slot.pending = true; run().finally(() => { slot.pending = false; }); }]; },
      useEffect(run) { effects.push(run); },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' }, 'next/link': { default: 'a' }, 'next/form': { default: 'form' }, 'lucide-react': {}, '@/lib/utils': { cn: () => '' },
    '@/features/dashboard/components/PageContainer': { PageContainer: 'main' }, '@/features/platform/lib/phone': { formatPhone: String },
    '@/features/platform/lib/useLiveRefresh': { useLiveRefresh: () => ({ now: 0, lastRefreshedAt: new Date(0) }) },
    '@/features/platform/lib/ui': { liveStamp: () => '', Notice: 'p', PageHeader: ({ actions }) => actions, Pager: 'nav', Pill: 'button', PillLink: 'a', Section: 'section', StatusCell: 'span', Track: 'div' },
    '@/features/platform/booking/components/FloorKit': { ChairStrip: 'ul', sinceLabel: () => '', stack: {} },
    '../actions/queue': { updateQueueEntryStatus: command, createAppointmentFromQueue: (entry) => command(entry.id, 'in_chair') },
    '../components/QueueForms': { AddWalkInForm: closing('walk-in'), AssignQueueEntryForm: closing('change') }, '../lib/queueActionFeedback': { queueSeatFeedback: () => '', queueStatusFeedback: () => '' }, '../lib/queueTypes': { queueStatusLabels: {} },
  };
  const out = {};
  Function('exports', 'require', 'document', outputText)(out, (id) => { assert.ok(ports[id], id); return ports[id]; }, document);

  function move(element) {
    const from = document.activeElement;
    document.activeElement = element;
    if (from !== body) from.row?.props.onBlur?.({ target: from });
  }
  /** Everything that can hold focus. An element keeps its identity for as long as it stays on the page. */
  function collect(node, row = null, found = new Map()) {
    if (Array.isArray(node)) node.forEach((child) => collect(child, row, found));
    else if (typeof node?.type === 'function') collect(node.type(node.props), row, found);
    else if (node?.props) {
      if (node.props.header) collect(node.props.header, row, found);
      const { id, disabled, children } = node.props, own = node.type === 'tr' || node.type === 'section' ? node : row;
      if (id || node.type === 'button') {
        const key = `${who(own)}|${id ?? text(children)}`, element = page.get(key) ?? { focus: () => move(element), closest: () => element.row && { id: element.row.props.id, contains: (other) => other.row === element.row }, matches: (query) => (query === ':disabled' ? Boolean(element.disabled) : true) };
        found.set(key, Object.assign(element, { id, disabled, row: own, node, isConnected: true }));
      }
      collect(children, own, found);
    }
    return found;
  }
  function draw() {
    index = 0; effects = [];
    const found = collect(out.QueuePageClient({ breadcrumbs: [], data: { active: guests, served: [], counts: {}, activeMatching: guests.length, search: '', page: 1, pageSize: 100, services: [], barbers: [], timeZone: 'UTC' } }));
    for (const [key, element] of page) if (!found.has(key)) element.isConnected = false;
    page.clear(); found.forEach((element, key) => page.set(key, element));
    // A browser drops focus, without a blur event reaching React, when the focused element is removed or disabled.
    if (document.activeElement !== body && (!document.activeElement.isConnected || document.activeElement.disabled)) document.activeElement = body;
    effects.forEach((run) => run());
  }
  const find = (name, label) => page.get(`${name}|${label}`);
  draw();
  return {
    sent,
    press(name, label) { const button = find(name, label); button.focus(); button.node.props.onClick(); draw(); },
    async reply(result = { success: true }) { reply(result); await new Promise(setImmediate); draw(); },
    list(...next) { guests = next.map((name) => guest(name)); draw(); },
    focusOn(id) { document.getElementById(id).focus(); },
    /** Clicks without moving focus there first, as assistive software can. */
    click(id) { document.getElementById(id).node.props.onClick(); draw(); },
    /** The button that opens a form, found by its words. */
    open(name, label) { const button = [...page.values()].find((element) => element.node.type === 'button' && who(element.row) === name && text(element.node) === label); button.focus(); button.node.props.onClick(); draw(); },
    shows: (id) => Boolean(document.getElementById(id)),
    search() { document.getElementById('queue-search').focus(); },
    putDown() { move(body); },
    focus() { const own = document.activeElement; return own === body ? 'lost' : own.node.type === 'button' ? `${who(own.row)} ${text(own.node)}` : own.id; },
  };
}

for (const label of ['Contacted', 'Seat']) {
  test(`${label} keeps the keyboard on that guest's row, not on another button`, async () => {
    const page = desk('Ann', 'Ben', 'Cal');
    page.press('Ben', label);
    await page.reply();
    assert.equal(page.focus(), 'queue-row-Ben');
    assert.equal(page.sent.length, 1);
  });
}

test('Left moves to the next guest, then the previous, then the heading', async () => {
  const page = desk('Ann', 'Ben', 'Cal');
  for (const [name, next] of [['Ben', 'queue-row-Cal'], ['Cal', 'queue-row-Ann'], ['Ann', 'queue-line']]) {
    page.press(name, 'Left');
    await page.reply();
    assert.equal(page.focus(), next);
  }
});

test('a refused action gives focus back to the same button', async () => {
  for (const label of ['Seat', 'Contacted', 'Left']) {
    const page = desk('Ann', 'Ben');
    page.press('Ben', label);
    assert.equal(page.focus(), 'lost');
    await page.reply({ success: false });
    assert.equal(page.focus(), `Ben ${label}`);
  }
});

test('staff who have moved on are never pulled back', async () => {
  const page = desk('Ann', 'Ben');
  page.press('Ben', 'Left');
  page.search();
  await page.reply();
  assert.equal(page.focus(), 'queue-search');
  page.putDown();
  page.list('Ann', 'Cal');
  assert.equal(page.focus(), 'lost');

  page.press('Ann', 'Contacted');
  await page.reply();
  page.putDown();
  page.list('Ann', 'Cal');
  assert.equal(page.focus(), 'lost');
});

for (const [form, opener] of [['change', ['Ben', 'Change']], ['walk-in', ['', 'Add walk-in']]]) {
  test(`closing the ${form} form from inside it returns to the button that opened it`, () => {
    const page = desk('Ann', 'Ben');
    page.open(...opener);
    page.focusOn(`${form}-close`);
    page.click(`${form}-close`);
    assert.equal(page.shows(`${form}-close`), false);
    assert.equal(page.focus(), opener.join(' '));
    page.putDown();
    page.list('Ann', 'Ben');
    assert.equal(page.focus(), 'lost');
  });

  test(`closing the ${form} form never takes focus from somewhere else`, () => {
    const page = desk('Ann', 'Ben');
    page.open(...opener);
    page.search();
    page.click(`${form}-close`);
    assert.equal(page.focus(), 'queue-search');
    page.open(...opener);
    page.putDown();
    page.click(`${form}-close`);
    assert.equal(page.focus(), 'lost');
  });
}
