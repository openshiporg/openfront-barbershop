// Render the board only. No appointment actions, requests or clock changes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const jsx = (type, props, key) => ({ type, props, key });
const nodes = n => Array.isArray(n) ? n.flatMap(nodes) : n?.props ? [n, ...nodes(n.props.children)] : [];
const text = n => Array.isArray(n) ? n.map(text).join('') : n?.props ? text(n.props.children) : String(n ?? '');
const now = Date.parse('2026-12-01T12:00:00Z');
const ports = {
  react: { useState: value => [value, assert.fail], useTransition: () => [false, assert.fail], useMemo: fn => fn() },
  'react/jsx-runtime': { jsx, jsxs: jsx }, 'next/navigation': { useRouter: () => ({}) },
  '@/features/platform/lib/useLiveRefresh': { useLiveRefresh: () => ({ now, lastRefreshedAt: new Date(now) }) },
  '@/features/platform/lib/ui': { liveStamp: () => '', PillLink: 'a' },
  '@/features/platform/lib/phone': { formatPhone: () => '' }, '@/lib/utils': { cn: () => '' },
  '../components/FloorKit': { stack: {}, sinceLabel: () => '' },
  '../lib/depositRefund': { visitPaymentLines: () => [] },
};
function load(file) {
  const fileName = path.join(__dirname, '..', 'features', file);
  const { outputText, diagnostics } = ts.transpileModule(fs.readFileSync(fileName, 'utf8'), {
    fileName, reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  assert.deepEqual(diagnostics, []);
  const out = {};
  Function('exports', 'require', outputText)(out, id => ports[id] || {});
  return out;
}
ports['@/features/shared/shop-time'] = load('shared/shop-time.ts');
ports['../lib/appointmentTypes'] = load('platform/booking/lib/appointmentTypes.ts');
const { BookingBoardPageClient } = load('platform/booking/screens/BookingBoardPageClient.tsx');
const barbers = ['Lee', 'Sam'].map((displayName, i) => ({ id: 'b' + i, displayName, chairNumber: String(i + 1) }));
const appointments = barbers.map((barber, i) => ({
  id: 'v' + i, status: 'confirmed', startsAt: '2027-01-01T03:30:00Z', barber,
  customer: { firstName: 'Alex', lastName: 'Kim' }, serviceTitleSnapshot: 'Cut',
}));
function board(patch = {}) {
  return nodes(BookingBoardPageClient({ breadcrumbs: [], data: {
    date: '2026-12-31', timeZone: 'America/New_York', page: 1, pageSize: 100, status: null,
    barbers, appointments, matching: 2, metrics: {}, services: [], statusCounts: {}, ...patch,
  } }));
}

test('same-time same-name schedule links identify the barber and target the matching row', () => {
  const view = board();
  for (const [i, barber] of barbers.entries()) {
    const link = view.find(n => n.props.href === '#appt-v' + i);
    assert.ok(link, 'missing appointment link');
    assert.match(link.props['aria-label'], /Alex Kim/);
    assert.ok(link.props['aria-label'].includes(barber.displayName));
    assert.ok(link.props.title.includes('Chair ' + barber.chairNumber));
    assert.ok(text(view.find(n => n.props.id === 'appt-v' + i)).includes(barber.displayName));
  }
});

test('loaded day controls the date input identity and heading, not the current season', () => {
  for (const date of ['2026-07-01', '2027-01-01']) {
    const view = board({ date, appointments: [], matching: 0 });
    const input = view.find(n => n.props.id === 'board-date');
    assert.equal(input.key, date);
    assert.equal(input.props.defaultValue, date);
    const heading = text(view.find(n => n.type === 'h2' && !n.props.id));
    assert.ok(heading.includes(date.slice(0, 4)));
    assert.ok(heading.includes('America/New_York'));
  }
});

test('an expired page link recovers page one for the same day and status only when matches remain', () => {
  const filtered = { page: 2, appointments: [], status: 'confirmed' };
  const recovery = patch => board({ ...filtered, ...patch }).find(n => n.type === 'a' && text(n) === 'First page');
  assert.equal(recovery({})?.props.href, '/dashboard/platform/booking?date=2026-12-31&status=confirmed');
  assert.equal(recovery({ status: null })?.props.href, '/dashboard/platform/booking?date=2026-12-31');
  assert.equal(recovery({ matching: 0 }), undefined);
  assert.equal(recovery({ appointments }), undefined);
});
