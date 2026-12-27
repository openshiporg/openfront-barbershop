// Run from the repository root: node --test tests/queue-page-recovery.test.cjs
// Guests leave while a later queue page is open, so that page can stop existing. The screen must say so and lead back.
// The real screen, pager and chair strip; the queue rows, forms and live refresh are stand-ins.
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

/** Opens an address the way the server answers it: the page asked for, whether or not it still has guests. */
function open(waiting, href, pageSize = 25) {
  const query = new URL(href, 'https://shop.invalid').searchParams;
  const search = query.get('q') ?? '', page = Number(query.get('page') ?? 1);
  const active = Array.from({ length: waiting }, (_, i) => ({ id: `g${i}`, customerName: `Guest ${i + 1}.`, status: 'waiting', checkedInAt: new Date(i * 60_000).toISOString() })).slice((page - 1) * pageSize, page * pageSize);
  const html = renderToStaticMarkup(createElement(QueuePageClient, { breadcrumbs: [], data: { active, served: [], counts: { waiting }, activeMatching: waiting, search, page, pageSize, services: [], barbers: [], timeZone: 'UTC' } }));
  const link = (label) => html.match(new RegExp(`<a href="([^"]*)"[^>]*>${label}</a>`))?.[1].replaceAll('&amp;', '&');
  return { link, count: html.match(/role="status">([^<]*)/)[1], guests: (html.replace(/<[^>]+>/g, ' ').match(/Guest \d+\./g) ?? []).length, text: html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), pager: html.includes('aria-label="Queue pages"') };
}
const QUEUE = '/dashboard/platform/queue';

test('when the queue shrinks to one page, a later page says so and leads straight back', () => {
  const page = open(25, `${QUEUE}?page=3`);
  assert.equal(page.count, '25');
  assert.match(page.text, /This page is no longer available\./);
  assert.equal(page.link('Back to the line'), QUEUE);
  assert.equal(open(25, page.link('Back to the line')).guests, 25);
});

test('with several pages left it leads to the last one, not to another empty page', () => {
  const page = open(30, `${QUEUE}?page=5`);
  assert.equal(page.count, '30');
  assert.equal(page.link('Back to the line'), `${QUEUE}?page=2`);
  assert.equal(page.pager, false);
  const back = open(30, page.link('Back to the line'));
  assert.equal(back.count, '26–30 of 30');
  assert.equal(back.guests, 5);
});

test('a search is kept on the way back, whatever was typed', () => {
  const page = open(26, `${QUEUE}?q=${encodeURIComponent('A & B +1')}&page=4`);
  assert.equal(page.count, '26 matching');
  const back = new URL(page.link('Back to matches'), 'https://shop.invalid').searchParams;
  assert.deepEqual([back.get('q'), back.get('page')], ['A & B +1', '2']);
});

test('pages that exist, and queues that are really empty, read as before', () => {
  assert.equal(open(60, `${QUEUE}?page=2`).count, '26–50 of 60');
  assert.equal(open(60, `${QUEUE}?page=2`).link('Previous'), QUEUE);
  assert.equal(open(60, `${QUEUE}?page=2`).link('Next'), `${QUEUE}?page=3`);
  assert.equal(open(50, `${QUEUE}?page=2`).count, '26–50 of 50');
  assert.equal(open(25, QUEUE).pager, false);
  for (const [href, message] of [[QUEUE, /No one in line\./], [`${QUEUE}?page=3`, /No one in line\./], [`${QUEUE}?q=Zed&page=2`, /No one in the queue matches/]]) {
    const page = open(0, href);
    assert.equal(page.count, '0');
    assert.match(page.text, message);
    assert.doesNotMatch(page.text, /no longer available/);
  }
});
