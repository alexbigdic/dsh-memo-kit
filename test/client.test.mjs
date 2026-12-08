/**
 * Client-half harness: loads the browser module, applies it against a recording
 * fake Client Context, and smoke-renders every registered component with a
 * minimal React stub. Proves slot registration and that the render paths do not
 * throw; it does not prove browser layout.
 */
import assert from 'node:assert/strict'

const results = []
async function test(name, fn) {
  try {
    await fn()
    results.push(['ok', name])
  } catch (error) {
    results.push(['FAIL', name, error])
  }
}

/* ------------------------------------------------------ environment stubs -- */

const loaded = []
globalThis.window = {
  __ModuleLoader__: { load: definition => loaded.push(definition) },
  addEventListener() {},
  removeEventListener() {},
  focus() {},
}
globalThis.document = {
  baseURI: 'http://127.0.0.1:3080/',
  visibilityState: 'visible',
  addEventListener() {},
  removeEventListener() {},
}

let apiState = { revision: 0, items: [], due: [], now: Date.now(), snoozeMinutes: 10, timeZone: 'Asia/Shanghai' }
const calls = []
globalThis.fetch = async (url, init) => {
  calls.push({ url, init })
  if (init?.method === 'POST') {
    const payload = JSON.parse(init.body)
    if (payload.op === 'add') {
      apiState = {
        ...apiState,
        revision: apiState.revision + 1,
        items: [...apiState.items, {
          id: 'm_test1',
          text: payload.text,
          kind: payload.due_at ? 'reminder' : 'memo',
          dueAt: payload.due_at ?? null,
          done: false,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          notifiedAt: null,
          source: 'ui',
          sessionId: null,
        }],
      }
    }
  }
  return { ok: true, json: async () => ({ ok: true, state: apiState }) }
}

const React = {
  Fragment: 'Fragment',
  createElement(type, props, ...children) {
    return { type, props: { ...(props ?? {}), children } }
  },
  useSyncExternalStore(_subscribe, getSnapshot) {
    return getSnapshot()
  },
  useState(initial) {
    return [typeof initial === 'function' ? initial() : initial, () => {}]
  },
  useRef(initial) {
    return { current: initial }
  },
  useEffect() {},
}
function requireStub(id) {
  if (id === 'react') return React
  throw new Error(`unexpected browser module: ${id}`)
}

/* ------------------------------------------------------------ load module -- */

await import('../client.js')

await test('browser module registers one lazy factory under the package id', () => {
  assert.equal(loaded.length, 1)
  assert.equal(loaded[0].id, 'dsh-memo-kit')
  assert.equal(typeof loaded[0].factory, 'function')
})

const module = loaded[0].factory(requireStub)

await test('module injects the Client services it uses', () => {
  assert.deepEqual(module.inject, ['slots', 'locale'])
  assert.equal(typeof module.apply, 'function')
})

/* --------------------------------------------------------------- apply it -- */

const registrations = []
const dictionaries = []
const disposers = []
const ctx = {
  effect(execute) {
    const disposer = execute()
    if (typeof disposer === 'function') disposers.push(disposer)
    return disposer
  },
  locale: {
    register(namespace, dicts) {
      dictionaries.push({ namespace, dicts })
      return () => {}
    },
    bind(namespace) {
      return (key, params) => {
        const dict = dictionaries[0]?.dicts?.zh ?? {}
        const template = dict[key] ?? key
        if (params === undefined) return template
        return template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match))
      }
    },
  },
  slots: {
    inject(_slot, callback) {
      return callback()
    },
    register(options, component) {
      registrations.push({ options, component })
      return () => {}
    },
  },
}

module.apply(ctx)

await test('registers zh and en dictionaries', () => {
  assert.equal(dictionaries.length, 1)
  assert.equal(dictionaries[0].namespace, 'memo')
  assert.ok(dictionaries[0].dicts.zh.panelLabel)
  assert.ok(dictionaries[0].dicts.en.panelLabel)
  const zhKeys = Object.keys(dictionaries[0].dicts.zh).sort()
  const enKeys = Object.keys(dictionaries[0].dicts.en).sort()
  assert.deepEqual(zhKeys, enKeys, 'locale dictionaries carry the same keys')
})

await test('registers the sidebar row, the main page and the popup layer', () => {
  const names = registrations.map(entry => entry.options.name).sort()
  assert.deepEqual(names, ['main', 'shell.overlay', 'sidebar.panellist'])
  const sidebar = registrations.find(entry => entry.options.name === 'sidebar.panellist')
  assert.equal(sidebar.options.id, 'memo')
  assert.equal(typeof sidebar.options.label, 'function')
  assert.equal(sidebar.options.label(), '备忘录')
  const page = registrations.find(entry => entry.options.name === 'main')
  assert.equal(page.options.key, 'memo')
  const overlay = registrations.find(entry => entry.options.name === 'shell.overlay')
  assert.equal(overlay.options.id, 'memo-popups')
})

await test('the view polls the Host API and exposes state', async () => {
  await new Promise(resolve => setImmediate(resolve))
  const page = registrations.find(entry => entry.options.name === 'main')
  const view = page.options.inject().view
  assert.equal(typeof view.subscribe, 'function')
  assert.equal(typeof view.op, 'function')
  const snapshot = view.get()
  assert.equal(snapshot.status, 'ready')
  assert.ok(snapshot.state)
  const stateCall = calls.find(call => call.url.endsWith('/memo/api/state'))
  assert.ok(stateCall, 'state request was issued')
  assert.equal(stateCall.init.credentials, 'same-origin')
})

await test('the view posts an operation and adopts the returned state', async () => {
  const page = registrations.find(entry => entry.options.name === 'main')
  const view = page.options.inject().view
  await view.op({ op: 'add', text: '整理周报', due_at: null, kind: 'memo' })
  const snapshot = view.get()
  assert.equal(snapshot.state.items.length, 1)
  assert.equal(snapshot.state.items[0].text, '整理周报')
  const opCall = calls.find(call => call.url.endsWith('/memo/api/op') && call.init.method === 'POST')
  assert.ok(opCall)
  assert.deepEqual(JSON.parse(opCall.init.body), { op: 'add', text: '整理周报', due_at: null, kind: 'memo' })
})

await test('the icon renders an SVG at the requested size', () => {
  const sidebar = registrations.find(entry => entry.options.name === 'sidebar.panellist')
  const tree = sidebar.component({ size: 20 })
  assert.equal(tree.type, 'svg')
  assert.equal(tree.props.width, 20)
  assert.equal(tree.props.height, 20)
  assert.equal(tree.props['aria-hidden'], 'true')
})

await test('the manager page renders items without throwing', () => {
  const page = registrations.find(entry => entry.options.name === 'main')
  const view = page.options.inject().view
  const t = key => key
  const tree = page.component({ view, t })
  assert.equal(tree.type, 'div')
  const serialized = JSON.stringify(tree)
  assert.match(serialized, /整理周报/)
  assert.match(serialized, /memo-filters/)
})

await test('the popup layer renders a due reminder and hides when empty', async () => {
  const overlay = registrations.find(entry => entry.options.name === 'shell.overlay')
  const view = overlay.options.inject().view
  const t = (key, params) => (params === undefined ? key : `${key}:${JSON.stringify(params)}`)
  const empty = overlay.component({ view, t })
  assert.equal(empty, null)

  apiState = {
    ...apiState,
    due: [{
      id: 'm_due',
      text: '三点跟王总开会',
      kind: 'reminder',
      dueAt: new Date(Date.now() - 60_000).toISOString(),
      done: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      notifiedAt: null,
      source: 'auto',
      sessionId: null,
    }],
  }
  await view.refresh()
  const tree = overlay.component({ view, t })
  assert.equal(tree.type, 'div')
  const serialized = JSON.stringify(tree)
  assert.match(serialized, /三点跟王总开会/)
  assert.match(serialized, /dsh-memo-toast/)
})

for (const dispose of disposers.splice(0)) {
  try { dispose() } catch { /* teardown is best effort */ }
}

let failed = 0
for (const [status, name, error] of results) {
  if (status === 'FAIL') {
    failed += 1
    console.error(`FAIL ${name}\n  ${error?.stack ?? error}`)
  } else {
    console.log(`ok   ${name}`)
  }
}
console.log(`\n${results.length - failed}/${results.length} passed`)
process.exitCode = failed === 0 ? 0 : 1
