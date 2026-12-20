// From the repository root: node --test tests/availability-state.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fileName = 'features/storefront/lib/use-slots.ts';
const { outputText, diagnostics } = ts.transpileModule(require('node:fs').readFileSync(fileName, 'utf8'), {
  fileName, reportDiagnostics: true,
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
assert.deepEqual(diagnostics, []);
const slot = { startsAt: '2030-02-01T16:00:00Z', label: '10:00 AM' };
const available = { slots: [slot], error: null };
const empty = { slots: [], error: null };
const waiting = { ...empty, loading: true };
const idle = { ...empty, loading: false };
const tick = () => new Promise(resolve => setImmediate(resolve));

// Capture the hook's render result before committing effects; settle reads in any order.
function fixture() {
  const cells = [], calls = [];
  let index, effects;
  const changed = (i, deps) => !cells[i] || deps.some((dep, n) => !Object.is(dep, cells[i].deps[n]));
  const react = {
    useState(initial) {
      const i = index++;
      if (!(i in cells)) cells[i] = initial;
      return [cells[i], value => { cells[i] = value; }];
    },
    useMemo(make, deps) {
      const i = index++;
      if (changed(i, deps)) cells[i] = { deps, value: make() };
      return cells[i].value;
    },
    useEffect(run, deps) {
      const i = index++;
      if (changed(i, deps)) effects.push(() => { cells[i]?.cleanup?.(); cells[i] = { deps, cleanup: run() }; });
    },
  };
  const modules = {
    react, '../../shared/shop-time': {},
    './data/availability': { getAvailableTimeSlots: (...args) => new Promise((resolve, reject) => calls.push({ args, resolve, reject })) },
  };
  const exports = {};
  Function('exports', 'require', outputText)(exports, id => modules[id]);
  function render(change = {}) {
    index = 0; effects = [];
    const view = exports.useSlots({ serviceId: 'cut', durationMinutes: 30, barberIds: ['one'], date: '2030-02-01', ...change });
    effects.forEach(run => run());
    return view;
  }
  return { render, calls };
}

for (const [field, value] of Object.entries({ serviceId: undefined, date: '', durationMinutes: undefined, barberIds: [] })) {
  test(`missing ${field} hides prior openings and does not start another read`, async () => {
    const f = fixture(); f.render(); f.calls[0].resolve(available); await tick();
    assert.deepEqual(f.render().slots, [slot]);
    assert.deepEqual(f.render({ [field]: value }), idle);
    assert.equal(f.calls.length, 1);
    assert.deepEqual(f.render(), waiting);
  });
}
for (const [field, value] of Object.entries({ serviceId: 'trim', date: '2030-02-02', durationMinutes: 45, barberIds: ['two'] })) {
  test(`${field} round trip waits for a fresh response before offering times`, async () => {
    const f = fixture(); f.render(); f.calls[0].resolve(available); await tick();
    assert.deepEqual(f.render().slots, [slot]);
    assert.deepEqual(f.render({ [field]: value }), waiting);
    assert.deepEqual(f.render(), waiting);
    assert.equal(f.calls.length, 3);
    f.calls[2].resolve(empty); await tick();
    f.calls[1].reject(new Error('late')); await tick();
    assert.deepEqual(f.render(), idle);
  });
}
test('a failed read does not follow a cleared date or a new attempt', async () => {
  const f = fixture(); f.render(); f.calls[0].reject(new Error('offline')); await tick();
  assert.ok(f.render().error); assert.deepEqual(f.render({ date: '' }), idle);
  assert.deepEqual(f.render(), waiting); f.calls[1].resolve(available); await tick();
  assert.deepEqual(f.render(), { ...available, loading: false });
});
test('equivalent roster renders do not restart reads; mixed results keep sorted distinct openings', async () => {
  const f = fixture(); const roster = () => f.render({ barberIds: ['one', 'two', 'three'] });
  roster(); roster(); assert.equal(f.calls.length, 3);
  assert.deepEqual(f.calls[0].args, ['one', '2030-02-01', 30, 'cut']);
  const earlier = { ...slot, startsAt: '2030-02-01T15:00:00Z' };
  f.calls[2].resolve({ slots: [], error: 'offline' }); f.calls[1].resolve({ slots: [earlier, slot], error: null });
  f.calls[0].resolve(available); await tick(); const result = roster();
  assert.equal(result.loading, false); assert.ok(result.error); assert.deepEqual(result.slots, [earlier, slot]);
  assert.equal(f.calls.length, 3);
});
