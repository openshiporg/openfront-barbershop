// Run from the repository root: node --test tests/booking-customer-search.test.cjs
// Finding a customer is one step of a booking that may already be half filled in. A failed or late search must not cost the rest.
// The real booking form; React's hooks and the server actions are stand-ins, so nobody is looked up or booked.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const file = path.join(__dirname, '..', 'features/platform/booking/components/StaffBookingForm.tsx');
const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
});
const text = (node) => (Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '');
const nodes = (node) => (Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : []);
const found = (...names) => ({ success: true, customers: names.map((name) => ({ id: name, firstName: name })) });
const settle = () => new Promise(setImmediate);

function form() {
  const slots = [], searches = [], uncaught = [];
  let index = 0;
  const jsx = (type, props) => ({ type, props });
  const ports = {
    react: {
      useId: () => 'id', useMemo: (make) => make(), useEffect() {}, useRef: (value) => slots[index++] ??= { current: value },
      useState(initial) { const slot = slots[index++] ??= { value: initial }; return [slot.value, (value) => { slot.value = value; }]; },
      // React hands an error thrown in a transition to the nearest error screen, which takes the place of this form.
      useTransition() { const slot = slots[index++] ??= { pending: 0 }; return [slot.pending > 0, (run) => { slot.pending++; run().catch((error) => uncaught.push(error)).finally(() => { slot.pending--; }); }]; },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx }, 'next/navigation': { useRouter: () => ({}) }, '@/features/storefront/lib/data/availability': {},
    '@/components/ui/input': { Input: 'input' }, '@/components/ui/label': { Label: 'label' }, '@/components/ui/textarea': { Textarea: 'textarea' },
    '@/features/platform/lib/useCommandKey': { useCommandKey: () => ({}) }, '@/features/platform/lib/phone': { formatPhone: String },
    '@/features/platform/lib/ui': { Notice: 'p', Pill: 'button', Track: 'div', selectClass: '' }, './FloorKit': { Segmented: 'nav' }, '../lib/shopTimeInput': {},
    '../actions/appointments': { searchBookingCustomersAction: (term) => new Promise((resolve, reject) => searches.push({ term, resolve, reject })) },
  };
  const out = {};
  Function('exports', 'require', outputText)(out, (id) => { assert.ok(ports[id], id); return ports[id]; });
  const view = () => { index = 0; return nodes(out.StaffBookingForm({ services: [{ id: 'cut', name: 'Cut' }], barbers: [{ id: 'sam', displayName: 'Sam' }], timeZone: 'UTC', defaultDate: '2026-01-02' })); };
  const field = (name) => view().find((node) => node.props.id === `id-${name}` && node.type !== 'label').props;
  const list = () => nodes(view().find((node) => node.props['aria-label'] === 'Matching customers')).filter((node) => node.type === 'button');
  return {
    searches, uncaught,
    type: (name, value) => field(name).onChange({ target: { value } }),
    value: (name) => field(name).value,
    /** Enter in the search box, which works even while a search is on its way. */
    search(term) { this.type('search', term); field('search').onKeyDown({ key: 'Enter', preventDefault() {} }); },
    async answer(at, result) { if (result instanceof Error) searches[at].reject(result); else searches[at].resolve(result); await settle(); },
    list: () => list().map(text),
    pick(name) { list().find((node) => text(node) === name).props.onClick(); },
    selected: () => text(view().find((node) => node.type === 'strong')),
    says: () => view().filter((node) => node.props.role === 'status').map(text).join(),
    busy: () => view().some((node) => node.type === 'button' && text(node) === 'Searching…'),
  };
}

test('a search that loses its connection says so, keeps the booking being entered, and can be tried again', async () => {
  const booking = form();
  booking.search('Ann');
  await booking.answer(0, found('Ann'));
  booking.pick('Ann');
  booking.type('service', 'cut');
  booking.type('time', '15:30');
  booking.type('notes', 'Allergic to beard oil');
  booking.search('Anna');
  await booking.answer(1, new Error('private transport error'));
  assert.deepEqual(booking.uncaught, []);
  assert.equal(booking.says(), 'Connection interrupted. Search again.');
  assert.deepEqual(['service', 'time', 'notes', 'search'].map(booking.value), ['cut', '15:30', 'Allergic to beard oil', 'Anna']);
  assert.equal(booking.selected(), 'Ann');
  assert.equal(booking.busy(), false);
  assert.equal(booking.searches.length, 2);
  booking.search('Anna');
  await booking.answer(2, found('Anna'));
  assert.deepEqual(booking.list(), ['Anna']);
  assert.match(booking.says(), /^1 match /);
});

test('an earlier search that answers late never replaces the latest result', async () => {
  for (const late of [found('Ann', 'Andy'), { success: false, error: 'Customer search unavailable.', customers: [] }, new Error('offline')]) {
    const booking = form();
    booking.search('An');
    booking.search('Zoe');
    await booking.answer(1, found('Zoe'));
    await booking.answer(0, late);
    assert.deepEqual(booking.list(), ['Zoe']);
    assert.match(booking.says(), /^1 match /);
  }
});

test('answers in order, no matches and a refusal read as before', async () => {
  const booking = form();
  booking.search('An');
  assert.equal(booking.busy(), true);
  await booking.answer(0, found('Ann', 'Andy'));
  assert.deepEqual(booking.list(), ['Ann', 'Andy']);
  booking.search('Zzz');
  await booking.answer(1, found());
  assert.match(booking.says(), /^No matching customers/);
  booking.search('An');
  await booking.answer(2, { success: false, error: 'Not allowed.', customers: [] });
  assert.equal(booking.says(), 'Not allowed.');
  assert.deepEqual(booking.searches.map(({ term }) => term), ['An', 'Zzz', 'An']);
});
