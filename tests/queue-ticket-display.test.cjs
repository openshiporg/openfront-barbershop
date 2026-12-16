// From repo root: node --test tests/queue-ticket-display.test.cjs
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const read = path => fs.readFileSync(path, 'utf8')
function compile(source) {
  const result = ts.transpileModule(source, {
    fileName: 'fixture.tsx', reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  })
  assert.equal(result.diagnostics.length, 0)
  return result.outputText
}
const { renderToStaticMarkup } = require('react-dom/server')
const format = {}
vm.runInNewContext(compile(read('features/storefront/lib/format.ts')), { exports: format })
const js = compile(read('features/storefront/screens/QueuePage.tsx'))

async function ticket(status, quote, order) {
  const exports = {}
  const modules = {
    'react/jsx-runtime': require('react/jsx-runtime'),
    'next/link': {}, '@/features/shared/storefront-settings': { phoneHref: () => null },
    '../lib/data/settings': { getPublicStorefrontSettings: async () => ({ name: 'Shop' }) },
    '../lib/data/services': {}, '../lib/format': format,
    '../lib/data/queue': {
      getStorefrontQueueStatus: async id => ({ status: 'found', entry: { id, status, quotedWaitMinutes: quote } }),
      getStorefrontQueueSummary: async () => ({ order, waiting: order.length }),
    },
    '../components/NowServingBoard': {}, './QueuePageClient': {},
    './StorefrontShell': { StorefrontShell: ({ children }) => children },
  }
  vm.runInNewContext(js, { exports, require(name) { assert.ok(Object.hasOwn(modules, name)); return modules[name] } })
  const page = await exports.default({ searchParams: Promise.resolve({ id: 'current' }) })
  return renderToStaticMarkup(page)
}

for (const [status, label, quote] of [['in_chair', 'In chair', 25], ['left', 'Left', null], ['served', 'Served', 15]]) {
  test(status + ' ticket shows status instead of obsolete wait', async () => {
    const html = await ticket(status, quote, [])
    assert.ok(html.includes('<small>' + label + '</small>'))
    assert.doesNotMatch(html, /In line|Quoted wait|Place in line/)
  })
}

test('a stale summary cannot put a served ticket back in line', async () => {
  assert.doesNotMatch(await ticket('served', 15, ['current']), /Place in line|Quoted wait/)
})
for (const status of ['waiting', 'texted']) {
  test(status + ' keeps position and quoted wait', async () => {
    const html = await ticket(status, 10, ['first', 'current'])
    assert.match(html, /2 of 2/)
    assert.match(html, /About 10 minutes/)
  })
}
