// Run from the repository root: node --test tests/queue-search-draft.test.cjs
// Staff search the line while a walk-in is half typed, to check the guest is not already in it. The walk-in must still be there.
// The real screen; React's hooks, the forms and the queue commands are stand-ins, so no guest is added or changed.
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
const nodes = (node) => (Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.header), ...nodes(node.props.children)] : []);
const GUESTS = ['Ann', 'Zed'].map((id) => ({ id, customerName: id, status: 'waiting', checkedInAt: '2026-01-02T00:00:00Z' }));

function desk(href = '/dashboard/platform/queue') {
  let slots = [], index = 0, url, box = {};
  const jsx = (type, props, key) => ({ type, props, key });
  const ports = {
    react: {
      Fragment: 'fragment', useMemo: (make) => make(), useTransition: () => [false, (run) => run()], useRef: (value) => slots[index++] ??= { current: value }, useEffect() {},
      useState(initial) { const slot = slots[index++] ??= { value: initial }; return [slot.value, (next) => { slot.value = typeof next === 'function' ? next(slot.value) : next; }]; },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' }, 'next/link': { __esModule: true, default: 'link' }, 'next/form': { __esModule: true, default: 'app-form' },
    'lucide-react': {}, '@/lib/utils': { cn: () => '' }, '@/features/dashboard/components/PageContainer': { PageContainer: 'main' },
    '@/features/platform/lib/useLiveRefresh': { useLiveRefresh: () => ({ now: 0, lastRefreshedAt: new Date(0) }) }, '@/features/platform/lib/phone': { formatPhone: String },
    '@/features/platform/lib/ui': { liveStamp: () => '', Notice: 'p', PageHeader: ({ actions }) => actions, Pager: 'nav', Pill: 'button', PillLink: 'link', Section: 'section', StatusCell: 'span', Track: 'div' },
    '@/features/platform/booking/components/FloorKit': { ChairStrip: 'ul', sinceLabel: () => '', stack: {} },
    '../actions/queue': {}, '../components/QueueForms': { AddWalkInForm: 'walk-in-form', AssignQueueEntryForm: 'change-form' }, '../lib/queueActionFeedback': {}, '../lib/queueTypes': { queueStatusLabels: {} },
  };
  const out = {};
  Function('exports', 'require', outputText)(out, (id) => { assert.ok(ports[id], id); return ports[id]; });
  const view = () => {
    index = 0;
    const search = url.searchParams.get('q') ?? '', active = GUESTS.filter(({ id }) => id.includes(search));
    const all = nodes(out.QueuePageClient({ breadcrumbs: [], data: { active, served: [], counts: {}, activeMatching: active.length, search, page: Number(url.searchParams.get('page') ?? 1), pageSize: 100, services: [], barbers: [], timeZone: 'UTC' } }));
    return [...all, ...all.filter((node) => typeof node.type === 'function').flatMap((node) => nodes(node.type(node.props)))];
  };
  /** Links and Next's form keep this screen and what is on it; a plain form starts it again. */
  function go(target, { keep }) { url = new URL(target, 'https://shop.invalid'); if (!keep) { slots = []; box = {}; } view(); }
  const input = () => view().find((node) => node.props.id === 'queue-search');
  go(href, { keep: false });
  return {
    openWalkIn() { view().find((node) => node.type === 'button' && /Add walk-in/.test(text(node))).props.onClick(); },
    /** The header's Add walk-in / Close button. As in a browser, a disabled one does nothing. */
    toggle() { const { props } = view().find((node) => node.type === 'button' && node.props['aria-controls'] === 'add-walk-in'); if (!props.disabled) props.onClick(); },
    saving(value) { view().find((node) => node.type === 'walk-in-form').props.onSaving(value); },
    walkIn: () => view().some((node) => node.type === 'walk-in-form'),
    /** What the box reads: typed text stays until React is given a different box. */
    box() { const { key, props } = input(); return box.text !== undefined && box.key === key ? box.text : props.defaultValue; },
    search(value) {
      const form = view().find((node) => node.props.role === 'search');
      box = { key: input().key, text: value };
      go(`${form.props.action}?${new URLSearchParams({ [input().props.name]: value })}`, { keep: form.type === 'app-form' });
    },
    follow(label) { go(view().find((node) => node.type === 'link' && text(node) === label).props.href, { keep: true }); },
    line: () => view().filter((node) => node.type === 'tr').map(text).join(' ').match(/Ann|Zed/g) ?? [],
    address: () => url.pathname + url.search,
  };
}

test('a walk-in being typed stays open through a search and back to the whole line', () => {
  const page = desk();
  page.openWalkIn();
  page.search('Zed');
  assert.deepEqual(page.line(), ['Zed']);
  assert.equal(page.walkIn(), true);
  assert.equal(page.address(), '/dashboard/platform/queue?q=Zed');
  page.follow('Clear');
  assert.deepEqual(page.line(), ['Ann', 'Zed']);
  assert.equal(page.walkIn(), true);
});

test('the search box always reads what the line is showing', () => {
  const page = desk('/dashboard/platform/queue?q=Ann');
  assert.equal(page.box(), 'Ann');
  page.search('Zed');
  assert.equal(page.box(), 'Zed');
  page.follow('Clear');
  assert.equal(page.box(), '');
});

test('searching from a later page starts at the first, and an empty search shows everyone', () => {
  const page = desk('/dashboard/platform/queue?page=2');
  page.search('A');
  assert.equal(page.address(), '/dashboard/platform/queue?q=A');
  page.search('');
  assert.deepEqual(page.line(), ['Ann', 'Zed']);
  assert.equal(page.walkIn(), false);
});

test('the header cannot close a walk-in while it is being saved, so a refusal is seen and the details kept', () => {
  const page = desk();
  page.toggle();
  page.saving(true);
  page.toggle();
  assert.equal(page.walkIn(), true);
  page.saving(false);
  page.toggle();
  assert.equal(page.walkIn(), false);
  page.toggle();
  assert.equal(page.walkIn(), true);
});
