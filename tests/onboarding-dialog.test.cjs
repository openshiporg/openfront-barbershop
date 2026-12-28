// node --test tests/onboarding-dialog.test.cjs
// Render the client dialog at each transition state. Never import or call the setup action.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const fileName = path.join(__dirname, '../features/platform/onboarding/components/OnboardingDialog.tsx');
const { outputText, diagnostics } = ts.transpileModule(fs.readFileSync(fileName, 'utf8'), {
  fileName, reportDiagnostics: true,
  compilerOptions: { target: 9, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
});
assert.deepEqual(diagnostics, []);
const jsx = (type, props) => ({ type, props });
const nodes = n => Array.isArray(n) ? n.flatMap(nodes) : n?.props ? [n, ...nodes(n.props.children)] : [];
function fixture() {
  const slots = [];
  let index, pending;
  const ports = {
    react: {
      useState(initial) {
        const i = index++;
        if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
        return [slots[i], value => { slots[i] = value; }];
      },
      useTransition: () => [pending, () => assert.fail('unexpected transition')],
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    '../hooks/useOnboardingApi': { useOnboardingApi: () => ({}) },
    '../config/templates': { BARBERSHOP_TEMPLATES: { full: { name: 'Full' }, minimal: { name: 'Minimal' } }, SECTION_DEFINITIONS: [] },
    '@/components/ui/input': { Input: 'input' },
  };
  const out = {};
  Function('exports', 'require', 'requestAnimationFrame', outputText)(out, id => ports[id] || {}, () => {});
  return busy => {
    index = 0;
    pending = busy;
    const tree = nodes(out.default({ isOpen: true, onClose() {} }));
    const field = name => tree.find(n => n.props.id === 'onboarding-shop' + name).props;
    return {
      field, radios: tree.filter(n => n.props.role === 'radio').map(n => n.props),
      confirm: tree.find(n => n.props.variant === 'primary').props,
    };
  };
}

test('the visible shop fields and setup choice stay fixed only while saving', () => {
  const render = fixture();
  const first = render(false);
  assert.equal(first.confirm.disabled, true);
  first.field('Name').onChange({ target: { value: 'Shop A' } });
  first.radios[0].onClick();
  const busy = render(true);
  assert.equal(busy.confirm.disabled, true);
  assert.equal(busy.radios.length, 2);
  const controls = page => ['Name', 'Address', 'Phone', 'Timezone'].map(page.field).concat(page.radios);
  for (const control of controls(busy)) assert.equal(control.disabled, true);
  const again = render(false);
  for (const control of controls(again)) assert.ok(!control.disabled);
  assert.equal(again.field('Name').value, 'Shop A');
  assert.equal(again.radios[0]['aria-checked'], true);
  assert.equal(again.confirm.disabled, false);
});

test('arrow navigation cannot change a pending choice and works again after refusal', () => {
  const render = fixture();
  const arrow = { key: 'ArrowRight', preventDefault() {}, currentTarget: {} };
  const original = render(false).radios.findIndex(r => r['aria-checked']);
  render(true).radios[original].onKeyDown(arrow);
  assert.equal(render(true).radios[original]['aria-checked'], true);
  render(false).radios[original].onKeyDown(arrow);
  assert.equal(render(false).radios[original]['aria-checked'], false);
});
