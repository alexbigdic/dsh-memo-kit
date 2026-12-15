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

/** Visit every element in a rendered tree, descending through children arrays. */
function walk(tree, visit) {
  if (tree === null || tree === undefined) return
  if (Array.isArray(tree)) {
    for (const child of tree) walk(child, visit)
    return
  }
  if (typeof tree !== 'object') return
  visit(tree)
  if (tree.props !== undefined) walk(tree.props.children, visit)
}

/* ------------------------------------------------------ environment stubs -- */

const loaded = []
const dispatched = []
globalThis.window = {
  __ModuleLoader__: { load: definition => loaded.push(definition) },
  addEventListener() {},
  removeEventListener() {},
  focus() {},
  getSelection: () => ({ toString: () => '选中的页面文字' }),
  dispatchEvent: event => { dispatched.push(event); return true },
  CustomEvent: class CustomEvent {
    constructor(type, init) {
      this.type = type
      this.detail = init?.detail
    }
  },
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
const shortcuts = []
const selectedPanels = []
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
  inject(_services, callback) {
    return callback({
      effect: this.effect.bind(this),
      shortcuts: {
        register(definition) {
          shortcuts.push(definition)
          return () => {}
        },
      },
      layout: {
        selectPanel(panelId) {
          selectedPanels.push(panelId)
        },
      },
    })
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
  assert.deepEqual(names, ['main', 'shell.overlay', 'sidebar.panellist', 'sidebar.panellist.trailing'])
  const sidebar = registrations.find(entry => entry.options.name === 'sidebar.panellist')
  assert.equal(sidebar.options.id, 'memo')
  assert.equal(typeof sidebar.options.label, 'function')
  assert.equal(sidebar.options.label(), '备忘录')
  const page = registrations.find(entry => entry.options.name === 'main')
  assert.equal(page.options.key, 'memo')
  const overlay = registrations.find(entry => entry.options.name === 'shell.overlay')
  assert.equal(overlay.options.id, 'memo-popups')
  const badge = registrations.find(entry => entry.options.name === 'sidebar.panellist.trailing')
  assert.equal(badge.options.id, 'memo')
  assert.equal(badge.component({ view: page.options.inject().view, wide: true, active: false }), null)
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

await test('the sidebar badge counts due reminders and the popup offers capture undo', async () => {
  apiState = {
    ...apiState,
    counts: { open: 1, due: 1, done: 0, deleted: 0 },
    capture: {
      id: 'm_capture',
      at: Date.now(),
      dismissedAt: null,
      item: { id: 'm_capture', text: '自动捕获的备忘', tags: [] },
    },
  }
  const overlay = registrations.find(entry => entry.options.name === 'shell.overlay')
  const view = overlay.options.inject().view
  await view.refresh()
  const badge = registrations.find(entry => entry.options.name === 'sidebar.panellist.trailing')
  const badgeTree = badge.component({ view, wide: true, active: false })
  assert.equal(badgeTree.props.children[0], '1')
  const popup = overlay.component({ view, t: key => key })
  const serialized = JSON.stringify(popup)
  assert.match(serialized, /自动捕获的备忘/)
  assert.match(serialized, /captureUndo/)
})

await test('registers the quick-add shortcut and seeds the composer with selected text', () => {
  assert.equal(shortcuts.length, 1)
  const shortcut = shortcuts[0]
  assert.equal(shortcut.id, 'memo.quickAdd')
  assert.deepEqual(shortcut.regions, ['page'])
  assert.deepEqual(shortcut.modals, [])
  assert.deepEqual(Object.keys(shortcut.defaults).sort(), [
    'desktop:linux',
    'desktop:macos',
    'desktop:windows',
    'web:linux',
    'web:macos',
    'web:windows',
  ])
  for (const binding of Object.values(shortcut.defaults)) {
    assert.equal(binding.code, 'KeyM')
    assert.deepEqual(binding.modifiers, ['primary', 'shift'])
  }
  const resolved = shortcut.resolve({})
  assert.equal(resolved.status, 'handled')
  resolved.run()
  assert.deepEqual(selectedPanels, ['memo'])
  const event = dispatched.find(candidate => candidate.type === 'dsh-memo:quick-add')
  assert.ok(event)
  assert.equal(event.detail.seed, '选中的页面文字')
})

await test('the manager page lists soft-deleted records with a restore action', async () => {
  apiState = {
    ...apiState,
    counts: { open: 1, due: 0, done: 0, deleted: 1 },
    trash: [{ id: 'm_trash', text: '已删除的旧备忘', tags: [], deletedAt: Date.now() }],
  }
  const page = registrations.find(entry => entry.options.name === 'main')
  const view = page.options.inject().view
  await view.refresh()
  const tree = page.component({ view, t: key => key })
  const serialized = JSON.stringify(tree)
  assert.match(serialized, /sectionTrash/)
  assert.match(serialized, /已删除的旧备忘/)
  assert.match(serialized, /deletedLabel/)
  assert.match(serialized, /"restore"/)
})

await test('the page uses the custom picker and listbox instead of native controls', async () => {
  const page = registrations.find(entry => entry.options.name === 'main')
  const view = page.options.inject().view
  await view.refresh()
  const tree = page.component({ view, t: key => key })
  const components = []
  walk(tree, node => { if (typeof node.type === 'function') components.push(node) })
  const names = components.map(node => node.type.name)
  assert.ok(names.includes('DateTimeField'), 'composer uses the custom date-time field')
  assert.ok(names.includes('Select'), 'composer uses the custom listbox')
  let native = 0
  walk(tree, node => {
    if (node.type === 'select') native += 1
    if (node.type === 'input' && node.props?.type === 'datetime-local') native += 1
  })
  assert.equal(native, 0, 'no native select or datetime-local input remains')
  for (const node of components) {
    const rendered = node.type({ ...node.props, t: key => key })
    assert.equal(rendered.type, 'div')
  }
})

await test('the popup snooze control is the custom listbox too', async () => {
  apiState = {
    ...apiState,
    due: [{
      id: 'm_due2',
      text: '喝水',
      kind: 'reminder',
      dueAt: new Date(Date.now() - 1000).toISOString(),
      done: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      notifiedAt: null,
      source: 'ui',
      sessionId: null,
    }],
  }
  const overlay = registrations.find(entry => entry.options.name === 'shell.overlay')
  const view = overlay.options.inject().view
  await view.refresh()
  const tree = overlay.component({ view, t: key => key })
  const components = []
  walk(tree, node => { if (typeof node.type === 'function') components.push(node) })
  const select = components.find(node => node.type.name === 'Select')
  assert.ok(select, 'snooze uses the custom listbox')
  let native = 0
  walk(tree, node => { if (node.type === 'select') native += 1 })
  assert.equal(native, 0)
  const rendered = select.type({ ...select.props, t: key => key })
  assert.equal(rendered.type, 'div')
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
