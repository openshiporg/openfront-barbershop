const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const barber = { id: 'chair+1&2', displayName: 'Lee' };
const service = { id: 'cut', name: 'Cut', depositRequired: true, specialists: [barber] };
function load(screen, services, online = true) {
  const fileName = `features/storefront/screens/${screen}.tsx`;
  const { outputText, diagnostics } = ts.transpileModule(require('node:fs').readFileSync(fileName, 'utf8'), {
    fileName, reportDiagnostics: true,
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  assert.deepEqual(diagnostics, []);
  const modules = {
    'react/jsx-runtime': require('react/jsx-runtime'), 'next/link': { default: 'a' },
    '../lib/data/services': { getAllServices: async () => services, getAllBarbers: async () => [barber, { id: 'other', displayName: 'Pat' }] },
    '../lib/data/offers': { getBarberWeek: async () => [] }, '../components/BarberCard': { barberPhoto: () => ({}) },
    '../lib/format': { formatMoney: () => '', formatDuration: () => '30 min' },
    '../lib/data/settings': { getPublicStorefrontSettings: async () => ({}) },
    '@/features/shared/storefront-settings': { phoneHref: () => null },
    '../lib/data/deposits': { getOnlineDepositsEnabled: async () => online },
  };
  const out = {};
  Function('exports', 'require', outputText)(out, key => modules[key] || {});
  return out.default;
}
function links(node) {
  if (Array.isArray(node)) return node.flatMap(links);
  if (!node?.props) return [];
  return node.type === 'a' ? [node.props] : links(node.props.children);
}
async function profile(item) {
  const page = load('BarberDetailPage', [item]);
  return links(await page({ params: Promise.resolve({ id: barber.id }) })).find(link => link.className.startsWith('w-full'));
}
async function back(item, search, online) {
  const page = load('ServiceDetailPage', [item], online);
  return links(await page({ params: Promise.resolve({ id: item.id }), searchParams: Promise.resolve(search) }))[0];
}
for (const online of [true, false]) {
  test(`service back link restores originating public profile (online: ${online})`, async () => {
    const target = new URL((await profile(service)).href, 'https://example.org');
    assert.equal(target.pathname, '/services/cut');
    const link = await back(service, Object.fromEntries(target.searchParams), online);
    assert.equal(link.href, `/barbers/${encodeURIComponent(barber.id)}`);
    assert.match(link.children.join(''), /Lee/);
  });
}
test('service IDs remain a single encoded segment', async () => {
  const link = await profile({ ...service, id: 'cut?x#1' });
  assert.equal(new URL(link.href, 'https://example.org').pathname, '/services/cut%3Fx%231');
});
test('general services also return to a public barber', async () => {
  assert.equal((await back({ ...service, specialists: [] }, { fromBarber: 'other' })).href, '/barbers/other');
});
test('direct, repeated, stale and unrelated profile references fall back to Services', async () => {
  for (const fromBarber of [undefined, 'other', '//example.org', [barber.id, 'other']]) {
    assert.equal((await back(service, { fromBarber })).href, '/services');
  }
});
test('direct booking links remain unchanged', async () => {
  assert.equal((await profile({ ...service, depositRequired: false })).href, '/book?service=cut&barber=chair%2B1%262');
});
