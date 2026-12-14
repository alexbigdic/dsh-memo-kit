/**
 * Host-half harness: applies the plugin against a recording fake Context and
 * exercises the tools, the chat capture listener, and the HTTP API end to end.
 * No real Cordis runtime is started.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const results = []
async function test(name, fn) {
  try {
    await fn()
    results.push(['ok', name])
  } catch (error) {
    results.push(['FAIL', name, error])
  }
}

function fakeRequest(method, url, body) {
  const listeners = new Map()
  const request = {
    method,
    url,
    headers: {},
    on(event, fn) {
      const list = listeners.get(event) ?? []
      list.push(fn)
      listeners.set(event, list)
      return request
    },
    destroy() {},
  }
  setImmediate(() => {
    if (body !== undefined) {
      for (const fn of listeners.get('data') ?? []) fn(Buffer.from(body))
    }
    for (const fn of listeners.get('end') ?? []) fn()
  })
  return request
}

function fakeResponse() {
  return {
    statusCode: 0,
    headers: null,
    body: '',
    writableEnded: false,
    writeHead(code, headers) {
      this.statusCode = code
      this.headers = headers
      return this
    },
    end(chunk) {
      this.body = typeof chunk === 'string' ? chunk : String(chunk ?? '')
      this.writableEnded = true
    },
  }
}

async function settle(response, timeoutMs = 1000) {
  const started = Date.now()
  while (!response.writableEnded) {
    if (Date.now() - started > timeoutMs) throw new Error('response did not settle')
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  return JSON.parse(response.body)
}

/** Recording Context that exposes exactly the surfaces the plugin injects. */
function createHarness() {
  const state = {
    tools: new Map(),
    sections: [],
    listeners: new Map(),
    routes: [],
  }
  const ctx = {
    logger: { warn() {}, info() {}, error() {} },
    effect(execute, _label) {
      return execute()
    },
    on(event, handler) {
      state.listeners.set(event, handler)
      return () => {}
    },
    inject(names, callback) {
      const child = {
        effect(execute) {
          return execute()
        },
        webServer: {
          register(route) {
            state.routes.push(route)
            return () => {}
          },
        },
      }
      callback(child)
      return () => {}
    },
    tools: {
      register(definition) {
        state.tools.set(definition.name, definition)
        return () => {}
      },
    },
    systemPrompt: {
      section(section) {
        state.sections.push(section)
        return () => {}
      },
    },
  }
  return { ctx, state }
}

const dir = mkdtempSync(join(tmpdir(), 'dsh-memo-host-'))
const previousHome = process.env.DSH_HOME
process.env.DSH_HOME = dir
const { apply } = await import('../index.js')

const harness = createHarness()
apply(harness.ctx, {})
const { tools, sections, listeners, routes } = harness.state

await test('registers the four tools and the prompt section', () => {
  assert.deepEqual([...tools.keys()].sort(), ['memo_add', 'memo_list', 'memo_remove', 'memo_update'])
  assert.equal(sections.length, 1)
  assert.equal(sections[0].name, 'plugin:memo')
  assert.ok(sections[0].text.includes('memo_add'))
})

await test('registers the /memo/api route and the session listener', () => {
  assert.equal(routes.length, 1)
  assert.equal(routes[0].path, '/memo/api')
  assert.equal(routes[0].kind, 'prefix')
  assert.equal(routes[0].auth, 'required')
  assert.equal(typeof listeners.get('session/event'), 'function')
})

await test('memo_add records a reminder and parses a natural time', async () => {
  const value = await tools.get('memo_add').execute({
    text: '跟王总确认预算',
    remind_at: '明天下午3点',
  }, {})
  assert.equal(value.ok, true)
  assert.match(value.message, /Recorded reminder/)
  const document = JSON.parse(readFileSync(join(dir, 'memo', 'memos.json'), 'utf8'))
  assert.equal(document.items.length, 1)
  const item = document.items[0]
  assert.equal(item.kind, 'reminder')
  assert.equal(item.text, '跟王总确认预算')
  assert.equal(new Date(item.dueAt).getHours(), 15)
})

await test('memo_add merges a duplicate-open item', async () => {
  const value = await tools.get('memo_add').execute({ text: '跟王总确认预算。' }, {})
  assert.match(value.message, /Merged into the existing open item/)
})

await test('memo_list reports open items', async () => {
  const value = await tools.get('memo_list').execute({}, {})
  assert.equal(value.ok, true)
  assert.match(value.message, /跟王总确认预算/)
})

await test('memo_update edits text, time and completion', async () => {
  const listValue = await tools.get('memo_list').execute({}, {})
  const id = listValue.message.match(/m_[a-z0-9]+/)[0]
  const updated = await tools.get('memo_update').execute({ id, text: '跟王总确认预算并抄送财务', done: true }, {})
  assert.match(updated.message, /Updated/)
  const reopened = await tools.get('memo_update').execute({ id, remind_at: '', done: false }, {})
  assert.match(reopened.message, /Updated/)
  const removed = await tools.get('memo_remove').execute({ id }, {})
  assert.match(removed.message, /Deleted/)
})

await test('session capture records a message that asks for a reminder', () => {
  const handler = listeners.get('session/event')
  handler({ id: 'session-1', header: { origin: undefined } }, {
    type: 'user/message',
    data: {
      role: 'user',
      source: { kind: 'user' },
      content: [{ type: 'text', text: '帮我记一下：下周一上午十点复盘会' }],
    },
  })
  const document = JSON.parse(readFileSync(join(dir, 'memo', 'memos.json'), 'utf8'))
  const captured = document.items.find(item => item.text.includes('复盘会'))
  assert.ok(captured, 'captured item exists')
  assert.equal(captured.source, 'auto')
  assert.equal(captured.kind, 'reminder')
  assert.equal(captured.sessionId, 'session-1')
})

await test('session capture ignores subagent sessions and commands', () => {
  const handler = listeners.get('session/event')
  const before = JSON.parse(readFileSync(join(dir, 'memo', 'memos.json'), 'utf8')).items.length
  handler({ id: 'child', header: { origin: 'subagent' } }, {
    type: 'user/message',
    data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '提醒我明天9点开会' }] },
  })
  handler({ id: 'session-2', header: {} }, {
    type: 'user/message',
    data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '/memo 提醒我明天9点开会' }] },
  })
  const after = JSON.parse(readFileSync(join(dir, 'memo', 'memos.json'), 'utf8')).items.length
  assert.equal(after, before)
})

await test('session capture ignores messages that merely mention record words', () => {
  const handler = listeners.get('session/event')
  const before = JSON.parse(readFileSync(join(dir, 'memo', 'memos.json'), 'utf8')).items.length
  const junk = [
    '1、没有对话记录\n2、左侧会话列表和输入框应该钉住',
    '后端反馈有些记录没 time 字段，排查下原因',
    '明早查，后续每天早上查一次，结果通过‘备忘录’提醒我',
  ]
  for (const text of junk) {
    handler({ id: 'session-3', header: {} }, {
      type: 'user/message',
      data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] },
    })
  }
  const after = JSON.parse(readFileSync(join(dir, 'memo', 'memos.json'), 'utf8')).items.length
  assert.equal(after, before)
})

await test('GET /memo/api/state returns the snapshot', async () => {
  const route = routes[0]
  const response = fakeResponse()
  route.handler(fakeRequest('GET', '/memo/api/state'), response)
  const body = await settle(response)
  assert.equal(body.ok, true)
  assert.ok(Array.isArray(body.state.items))
  assert.ok(body.state.items.length >= 1)
})

await test('POST /memo/api/op test creates a due reminder', async () => {
  const route = routes[0]
  const response = fakeResponse()
  const payload = JSON.stringify({ op: 'test' })
  route.handler(fakeRequest('POST', '/memo/api/op', payload), response)
  const body = await settle(response)
  assert.equal(body.ok, true)
  assert.equal(body.state.due.length, 1)
  assert.match(body.state.due[0].text, /测试提醒/)
})

await test('POST /memo/api/op ack clears the popup queue', async () => {
  const route = routes[0]
  const stateResponse = fakeResponse()
  route.handler(fakeRequest('GET', '/memo/api/state'), stateResponse)
  const state = await settle(stateResponse)
  const id = state.state.due[0].id
  const ackResponse = fakeResponse()
  route.handler(fakeRequest('POST', '/memo/api/op', JSON.stringify({ op: 'ack', ids: [id] })), ackResponse)
  const acked = await settle(ackResponse)
  assert.equal(acked.state.due.length, 0)
})

await test('POST /memo/api/op undoes a toggle and reports bad input', async () => {
  const route = routes[0]
  const addResponse = fakeResponse()
  route.handler(fakeRequest('POST', '/memo/api/op', JSON.stringify({ op: 'add', text: '整理周报' })), addResponse)
  const added = await settle(addResponse)
  const item = added.state.items.find(candidate => candidate.text === '整理周报')
  assert.ok(item)
  const toggleResponse = fakeResponse()
  route.handler(fakeRequest('POST', '/memo/api/op', JSON.stringify({ op: 'toggle', id: item.id })), toggleResponse)
  const toggled = await settle(toggleResponse)
  assert.equal(toggled.state.items.find(candidate => candidate.id === item.id).done, true)

  const badResponse = fakeResponse()
  route.handler(fakeRequest('POST', '/memo/api/op', JSON.stringify({ op: 'nope' })), badResponse)
  const bad = await settle(badResponse)
  assert.equal(bad.ok, false)
  assert.equal(badResponse.statusCode, 400)
})

await test('unknown route and method are rejected', async () => {
  const route = routes[0]
  const notFound = fakeResponse()
  route.handler(fakeRequest('GET', '/memo/api/other'), notFound)
  assert.equal((await settle(notFound)).ok, false)
  assert.equal(notFound.statusCode, 404)

  const method = fakeResponse()
  route.handler(fakeRequest('DELETE', '/memo/api/state'), method)
  assert.equal((await settle(method)).ok, false)
  assert.equal(method.statusCode, 405)
})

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

if (previousHome === undefined) delete process.env.DSH_HOME
else process.env.DSH_HOME = previousHome
rmSync(dir, { recursive: true, force: true })
process.exitCode = failed === 0 ? 0 : 1
