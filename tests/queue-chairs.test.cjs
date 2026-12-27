// The queue screen receives every barber, no bookings, and only the walk-ins that match the search and page. A chair must
// not read as free when its walk-in is out of view, or at all, since a booked guest may be in it. Renders the real screen and chair strip; actions, forms and live refresh are stand-ins.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { renderToStaticMarkup } = require('react-dom/server');
const { createElement } = require('react');

const root = path.join(__dirname, '..');
const blank = () => null;
const ports = {
  'next/link': { __esModule: true, default: ({ children }) => createElement('a', null, children) },
  'features/dashboard/components/PageContainer': { PageContainer: ({ header, children }) => createElement('main', null, header, children) },
  'features/platform/lib/useLiveRefresh': { useLiveRefresh: () => ({ now: Date.parse('2026-01-02T01:00:00Z'), lastRefreshedAt: new Date('2026-01-02T01:00:00Z'), refreshing: false, refresh() {} }) },
  'features/platform/queue/actions/queue': {},
  'features/platform/queue/components/QueueForms': { AddWalkInForm: blank, AssignQueueEntryForm: blank },
};
const cache = {};
function load(name) {
  const file = ['.tsx', '.ts'].map((extension) => path.join(root, name + extension)).find(fs.existsSync);
  assert.ok(file, `Missing ${name}`);
  if (cache[file]) return cache[file];
  const { outputText, diagnostics } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    fileName: file, reportDiagnostics: true,
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  });
  assert.deepEqual(diagnostics, []);
  const out = cache[file] = {};
  Function('exports', 'require', outputText)(out, (id) => {
    const local = id.startsWith('@/') ? id.slice(2) : id.startsWith('.') ? path.join(path.dirname(name), id) : id;
    return ports[local] || (local === id ? require(id) : load(local));
  });
  return out;
}
const { QueuePageClient } = load('features/platform/queue/screens/QueuePageClient');

const sam = { id: 'sam', displayName: 'Sam', chairNumber: '1' };
const lee = { id: 'lee', displayName: 'Lee', chairNumber: '2' };
const guest = (customerName, status, checkedInAt, barber) => ({ id: customerName, customerName, status, checkedInAt, requestedBarber: barber });
const ben = guest('Ben', 'in_chair', '2026-01-01T23:00:00Z', sam);
const ann = guest('Ann', 'waiting', '2026-01-02T00:00:00Z', sam);
const zed = guest('Zed', 'waiting', '2026-01-02T00:50:00Z', sam);

/** What the server returns: guests and `activeMatching` narrowed by search and page; `counts` and `barbers` never are. */
function screen(everyone, { search = '', page = 1, pageSize = 100 } = {}) {
  const matching = everyone.filter((entry) => entry.customerName.includes(search));
  const counts = {};
  for (const { status } of everyone) counts[status] = (counts[status] || 0) + 1;
  const html = renderToStaticMarkup(createElement(QueuePageClient, { breadcrumbs: [], data: {
    active: matching.slice((page - 1) * pageSize, page * pageSize), served: [], counts, activeTotal: everyone.length, activeMatching: matching.length,
    search, page, pageSize, hasMoreActive: false, services: [], barbers: [sam, lee], timeZone: 'UTC',
  } }));
  const strip = html.match(/<ul aria-label="Chairs".*?<\/ul>/s)[0];
  const words = (markup) => markup.replace(/<[^>]*>/g, '|').split('|').map((word) => word.trim()).filter(Boolean);
  const [first, second] = strip.split('<li').slice(1).map((cell) => words('<li' + cell).filter((word) => !/^(Sam|Lee|Chair \d)$/.test(word)));
  return { sam: first, lee: second, text: words(html).join(' ') };
}

test('searching for a waiting guest does not show an occupied chair as free or put that guest next', () => {
  const found = screen([ben, ann, zed], { search: 'Zed' });
  assert.deepEqual(found.sam, ['May be occupied', 'Clear search for walk-ins']);
  assert.deepEqual(found.lee, ['May be occupied', 'Clear search for walk-ins']);
});

test('a later page does not show an occupied chair as free or name a guest as next', () => {
  assert.deepEqual(screen([ben, ann, zed], { page: 2, pageSize: 2 }).sam, ['May be occupied', 'Walk-ins on other pages']);
});

test('page one keeps the true next guest while the seated guest is on another page', () => {
  const late = { ...ben, checkedInAt: '2026-01-02T00:55:00Z' };
  assert.deepEqual(screen([ann, zed, late], { pageSize: 2 }).sam, ['May be occupied', 'Next up Ann']);
});

test('chairs say no walk-in is seated when no seated walk-in is out of view', () => {
  assert.deepEqual(screen([ann, zed], { search: 'Zed' }).sam, ['No walk-in seated', 'Bookings not shown']);
  assert.deepEqual(screen([ben, ann, zed], { search: 'Ben' }).lee, ['No walk-in seated', 'Bookings not shown']);
  assert.deepEqual(screen([ben, ann, zed], { pageSize: 2 }).lee, ['No walk-in seated', 'Bookings not shown']);
});

test('the whole queue is unchanged: seated guest, earliest next guest and empty shop', () => {
  const busy = screen([ben, zed, ann]);
  assert.equal(busy.sam[0], 'Ben');
  assert.deepEqual(busy.lee, ['No walk-in seated', 'Bookings not shown']);
  assert.deepEqual(screen([zed, ann]).sam, ['No walk-in seated', 'Next up Ann']);
  assert.deepEqual(screen([]).sam, ['No walk-in seated', 'Bookings not shown']);
});

test('a seated guest found by search still fills the chair', () => {
  assert.equal(screen([ben, ann], { search: 'Ben' }).sam[0], 'Ben');
});

test('the shop-wide longest wait is not taken from a search or later page', () => {
  assert.match(screen([ann, zed]).text, /2 in line · longest wait 1 h 0 min/);
  for (const view of [{ search: 'Zed' }, { page: 2, pageSize: 1 }]) {
    const { text } = screen([ann, zed], view);
    assert.match(text, /2 in line/);
    assert.doesNotMatch(text, /longest wait/);
  }
});

test('no view calls a chair free, because bookings are never part of it', () => {
  for (const everyone of [[], [ann], [ben], [ben, ann, zed]]) {
    for (const view of [{}, { search: 'Zed' }, { search: 'Nobody' }, { page: 2, pageSize: 2 }, { page: 9 }]) {
      const { sam: first, lee: second } = screen(everyone, view);
      for (const [occupant] of [first, second]) assert.match(occupant, /^(Ben|No walk-in seated|May be occupied)$/);
    }
  }
});
