// node --test tests/staff-chair-refresh.test.cjs
// Exercise the screen state across refreshed props. No scheduling command is connected.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const jsx = (type, props) => ({ type, props });
const nodes = n => Array.isArray(n) ? n.flatMap(nodes) : n?.props ? [n, ...nodes(n.props.children)] : [];
const text = n => Array.isArray(n) ? n.map(text).join('') : n?.props ? text(n.props.children) : String(n ?? '');
function load(name, ports) {
  const fileName = path.join(__dirname, '../features/platform/staff/screens', name + '.tsx');
  const js = ts.transpileModule(fs.readFileSync(fileName, 'utf8'), {
    fileName, compilerOptions: { target: 9, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const out = {};
  Function('exports', 'require', js)(out, id => ports[id] || (id === 'react/jsx-runtime' ? { jsx, jsxs: jsx } : {}));
  return out;
}
function editor() {
  const slots = [];
  let index, changed, chairId = 'one';
  const { WorkforceControls } = load('WorkforceControls', {
    react: {
      useId: () => 'draft', useTransition: () => [false, assert.fail],
      useState(value) {
        const i = index++;
        if (!(i in slots)) slots[i] = value;
        return [slots[i], next => { if (next !== slots[i]) changed = true; slots[i] = next; }];
      },
    },
    '../../lib/useCommandKey': { useCommandKey: () => ({}) },
    '../../records/lib/controls': { Segmented: 'tabs' }, '../../lib/ui': { Pill: 'button' },
    '../../../shared/shop-time': { shopWallTime: (day, minute) => new Date(Date.parse(day) + minute * 60000) },
  });
  function view() {
    for (let pass = 0; pass < 5; pass++) {
      index = 0; changed = false;
      const tree = WorkforceControls({ barberId: 'sam', chairId, timeZone: 'UTC', shifts: [], exceptions: [] });
      if (!changed) return nodes(tree);
    }
    assert.fail('screen did not settle');
  }
  const tabs = () => view().find(n => n.type === 'tabs').props;
  const field = name => view().find(n => n.props.id === 'draft-' + name)?.props;
  return {
    refresh(id) { chairId = id; view(); },
    draft(kind) {
      tabs().onChange(kind);
      for (const [name, value] of [['start', '2027-01-12T10:00'], ['end', '2027-01-12T11:00'], ['reason', 'Training']]) {
        assert.ok(field(name), name + ' remains editable for the selected operation');
        field(name).onChange({ target: { value } });
      }
    },
    state: () => [tabs().value, field('start').value, field('end').value, field('reason')?.value, view().find(n => n.type === 'button').props.disabled],
    message: () => text(view()[0]),
  };
}
for (const id of ['two', undefined]) {
  test(id ? 'a chair block cannot move to another chair' : 'a removed chair cannot leave an enabled no-op block', () => {
    const e = editor();
    e.draft('chair_unavailable');
    assert.equal(e.state()[4], false);
    e.refresh(id);
    assert.deepEqual(e.state(), ['shift', '', '', undefined, true]);
    assert.match(e.message(), /Chair assignment changed/);
    e.draft('time_off');
    assert.equal(e.state()[4], false);
    assert.doesNotMatch(e.message(), /Chair assignment changed/);
  });
}
test('same-chair reload and barber time off preserve the visible draft', () => {
  const e = editor();
  e.draft('chair_unavailable');
  const block = e.state();
  e.refresh('one');
  assert.deepEqual(e.state(), block);
  e.draft('time_off');
  const leave = e.state();
  e.refresh('two');
  assert.deepEqual(e.state(), leave);
  e.draft('chair_unavailable');
  e.refresh('two');
  assert.deepEqual(e.state(), block);
});
test('an empty chair response can also mean read failure: no false count, retry the chairs page', async () => {
  const page = await load('ChairsPage', {
    '../actions/chairs': { getChairsAction: async () => ({ chairs: [] }) },
  }).default();
  assert.equal(page.props.header.props.meta, undefined);
  assert.doesNotMatch(text(page), /No chairs yet/);
  assert.ok(nodes(page).some(n => text(n) === 'Retry' && n.props.href === '/dashboard/platform/staff/chairs'));
});
test('roster read failure offers a roster retry, not an empty team', async () => {
  const page = await load('StaffPage', {
    '@/features/dashboard/lib/keystoneClient': { keystoneClient: async () => ({ success: false }) },
  }).default();
  assert.doesNotMatch(text(page), /No barbers yet/);
  assert.ok(nodes(page).some(n => text(n) === 'Retry' && n.props.href === '/dashboard/platform/staff'));
});
