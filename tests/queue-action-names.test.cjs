// Run from the repository root: node --test tests/queue-action-names.test.cjs
// Every row in the line has the same buttons. Read out one by one, each must say which guest it is for.
// Renders the real screen and controls; the queue rows, forms and live refresh are stand-ins.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const root = path.join(__dirname, '..');
const blank = () => null;
const ports = {
  'next/link': { __esModule: true, default: ({ href, children }) => createElement('a', { href }, children) },
  'features/dashboard/components/PageContainer': { PageContainer: ({ children }) => createElement('main', null, children) },
  'features/platform/lib/useLiveRefresh': { useLiveRefresh: () => ({ now: 0, lastRefreshedAt: new Date(0) }) },
  'features/platform/queue/actions/queue': {},
  'features/platform/queue/components/QueueForms': { AddWalkInForm: blank, AssignQueueEntryForm: blank },
};
const cache = {};
function load(name) {
  if (ports[name]) return ports[name];
  const file = ['.tsx', '.ts'].map((extension) => path.join(root, name + extension)).find(fs.existsSync);
  if (!file) return require(name);
  if (cache[file]) return cache[file];
  const out = cache[file] = {};
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } });
  Function('exports', 'require', outputText)(out, (id) => load(id.startsWith('@/') ? id.slice(2) : id.startsWith('.') ? path.join(path.dirname(name), id) : id));
  return out;
}
const { QueuePageClient } = load('features/platform/queue/screens/QueuePageClient');

let made = 0;
const guest = (customerName, more = {}) => ({ id: `g${++made}`, customerName, status: 'waiting', checkedInAt: new Date(made * 60_000).toISOString(), requestedService: { id: 'cut', name: 'Cut' }, ...more });
const inChair = { status: 'in_chair', appointment: { id: 'visit' } };

/** Each row's controls as [what is read out, what is seen], in the order they are reached. */
function rows(...active) {
  const html = renderToStaticMarkup(createElement(QueuePageClient, { breadcrumbs: [], data: { active, served: [], counts: {}, activeMatching: active.length, search: '', page: 1, pageSize: 100, services: [], barbers: [], timeZone: 'UTC' } }));
  const plain = (part) => part.replace(/<[^>]+>/g, '').replaceAll('&amp;', '&');
  return html.match(/<tbody.*<\/tbody>/s)[0].split('</tr>').slice(0, -1).map((row) => [...row.matchAll(/<(button|a)([^>]*)>(.*?)<\/\1>/gs)].map(([, , own, inner]) => [
    (own.match(/aria-label="([^"]*)"/)?.[1] ?? plain(inner)).replaceAll('&amp;', '&'),
    plain(inner.replace(/<span class="sr-only">.*?<\/span>/g, '')),
  ]));
}
const heard = (...active) => rows(...active).map((row) => row.map(([name]) => name));

test('each action names its guest, and starts with the words on the button', () => {
  const line = rows(guest('Ann'), guest('Zed', { status: 'texted', requestedService: null }), guest('Ben', inChair));
  assert.deepEqual(line.map((row) => row.map(([name]) => name)), [
    ['Seat: Ann', 'Contacted: Ann', 'Change: Ann', 'Left: Ann'],
    ['Seat: Zed', 'Choose service: Zed', 'Left: Zed'],
    ['Checkout: Ben'],
  ]);
  assert.deepEqual(line.map((row) => row.map(([, seen]) => seen)), [['Seat', 'Contacted', 'Change', 'Left'], ['Seat', 'Choose service', 'Left'], ['Checkout']]);
});

test('guests who share a name are told apart by phone, shown the way the row shows it', () => {
  const names = heard(guest('Ann', { phone: '7185550199' }), guest('ann'), guest('Zed', { phone: '7185550100' })).map((row) => row.at(-1));
  assert.deepEqual(names, ['Left: Ann, (718) 555-0199', 'Left: ann, no phone', 'Left: Zed']);
});

test('with nothing else to tell them apart, their order in the list does, seated guests last', () => {
  const names = heard(guest(null), guest('Ann'), guest(null), guest(null, inChair)).map((row) => row.at(-1));
  assert.deepEqual(names, ['Left: Guest, no phone, 1 of 3', 'Left: Ann', 'Left: Guest, no phone, 2 of 3', 'Checkout: Guest, no phone, 3 of 3']);
});

test('no two controls in a full page are read out alike', () => {
  const all = heard(...Array.from({ length: 100 }, (_, i) => guest(['Ann', 'ANN ', 'Ann, no phone', '', 'O & B'][i % 5], { phone: i % 3 ? null : `718555010${i % 10}` }))).flat();
  assert.equal(all.length, 400);
  assert.equal(new Set(all.map((name) => name.toLowerCase())).size, 400);
});
