/**
 * dsh-memo-kit — durable memo list with reminders.
 *
 * Host half: the record store, the `memo_*` tools, automatic capture from the
 * user's chat messages, the system-prompt guidance, and the browser-facing HTTP
 * API the Client half polls. The Client half owns every pixel.
 */

import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  MAX_TEXT,
  MemoStore,
  cleanText,
  detectCapture,
  dueForSystemNotify,
  messageText,
  normalizeRepeat,
  parseWhen,
  result,
} from './lib/core.js'

/** Cordis plugin name. */
export const name = 'memo'
/** Hard dependencies: the tool registry and the prompt registry. */
export const inject = ['tools', 'systemPrompt']

/** Browser API mount point. */
const API_PREFIX = '/memo/api'
/** Request body ceiling for one API operation. */
const MAX_BODY_BYTES = 64 * 1024

/** Model-facing rules for the memo tools. */
const PROMPT_TEXT = `## Memo list and reminders
A durable memo list records only the user's explicit work items and reminders; the \`memo_*\` tools read and write it.
- Call \`memo_add\` only when the user explicitly asks you to remember something, add a memo, or be reminded. Do not create memos from ordinary requests, task plans, progress reports, or your own summaries.
- Pass the user's own time words to \`remind_at\` (\`明天下午三点\`, \`30分钟后\`, \`2026-12-09T09:00:00+08:00\`); the Host parses natural language and pops the reminder up in the GUI when it is due. Without a time the item is a plain memo.
- Repeating phrases (\`每天\`, \`每周一\`, \`每月1号\`) or \`repeat\` make a reminder recur; \`memo_search\` finds records by text or tag.
- Call \`memo_list\` before answering questions about pending items, and \`memo_update\` or \`memo_remove\` when the user completes, changes, or drops one.
- Record one item per distinct thing, keep \`text\` short and self-contained, and never store passwords, tokens, or other secrets.`

/**
 * Register the memo Host plugin.
 * @param {object} ctx - plugin Context.
 * @param {object} [config] - row configuration.
 */
export function apply(ctx, config = {}) {
  const settings = resolveSettings(config, ctx)
  const store = new MemoStore(settings.file, {
    maxText: settings.maxText,
    retentionDays: settings.retentionDays,
    dedupeMinutes: settings.dedupeMinutes,
    snoozeMinutes: settings.snoozeMinutes,
    snoozePresets: settings.snoozePresets,
    logger: ctx.logger,
  })

  /* ------------------------------------------------------------ tools -- */

  ctx.effect(() => ctx.tools.register(toolAdd(store)), 'dsh-memo-kit: memo_add')
  ctx.effect(() => ctx.tools.register(toolList(store)), 'dsh-memo-kit: memo_list')
  ctx.effect(() => ctx.tools.register(toolUpdate(store)), 'dsh-memo-kit: memo_update')
  ctx.effect(() => ctx.tools.register(toolRemove(store)), 'dsh-memo-kit: memo_remove')
  ctx.effect(() => ctx.tools.register(toolGet(store)), 'dsh-memo-kit: memo_get')
  ctx.effect(() => ctx.tools.register(toolSearch(store)), 'dsh-memo-kit: memo_search')

  ctx.effect(() => ctx.systemPrompt.section({
    name: 'plugin:memo',
    order: 2450,
    text: PROMPT_TEXT,
    retirement: 'The memo tools are no longer available; their guidance no longer applies.',
  }), 'dsh-memo: prompt section')

  /* ---------------------------------------------------------- capture -- */

  if (settings.autoCapture) {
    ctx.effect(() => ctx.on('session/event', (session, event) => {
      try {
        captureFromEvent(store, settings, session, event)
      } catch (error) {
        ctx.logger?.warn?.(`memo auto-capture failed: ${String(error?.message ?? error)}`)
      }
    }), 'dsh-memo: session capture')
  }

  if (settings.systemNotify) startSystemNotifier(ctx, store, settings)

  /* -------------------------------------------------------------- API -- */

  ctx.inject(['webServer'], (web) => {
    web.effect(() => web.webServer.register({
      kind: 'prefix',
      path: API_PREFIX,
      auth: 'required',
      handler: (request, response) => handleApi(store, settings, request, response),
    }), 'dsh-memo: API routes')
  })
}

/* ------------------------------------------------------------- settings -- */

function resolveSettings(config, ctx) {
  const home = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME !== ''
    ? process.env.DSH_HOME
    : join(homedir(), '.dsh')
  const dataDir = typeof config?.dataDir === 'string' && config.dataDir !== ''
    ? config.dataDir
    : join(home, 'memo')
  const snoozeMinutes = clampInt(config?.snoozeMinutes, 1, 1440, 10)
  const snoozePresets = Array.isArray(config?.snoozePresets)
    ? config.snoozePresets.map(value => clampInt(value, 1, 10080, snoozeMinutes)).filter((value, index, list) => list.indexOf(value) === index).slice(0, 4)
    : [snoozeMinutes, 60, 1440]
  return {
    file: join(dataDir, 'memos.json'),
    autoCapture: config?.autoCapture !== false,
    systemNotify: config?.systemNotify !== false,
    maxText: clampInt(config?.maxText, 40, 4000, MAX_TEXT),
    retentionDays: clampInt(config?.retentionDays, 1, 3650, 90),
    dedupeMinutes: clampInt(config?.dedupeMinutes, 0, 1440, 10),
    snoozeMinutes,
    snoozePresets: snoozePresets.length > 0 ? snoozePresets : [snoozeMinutes],
  }
}

function clampInt(value, min, max, fallback) {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.max(min, Math.min(max, Math.floor(number)))
}

/* ---------------------------------------------------------------- tools -- */

const TEXT_OUTPUT = {
  schema: {
    type: 'object',
    properties: { ok: { type: 'boolean' }, message: { type: 'string' } },
    required: ['ok', 'message'],
    additionalProperties: false,
  },
  render: (_args, value) => [{ type: 'text', text: typeof value?.message === 'string' ? value.message : '' }],
}

function toolAdd(store) {
  return {
    name: 'memo_add',
    description: 'Record one memo or reminder in the user\'s durable memo list. Use it only when the user explicitly asks you to remember something, add a memo, or be reminded; never from ordinary requests, task plans, or progress reports. Returns the stored item id and fields.',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'What to remember, short and self-contained.' },
        remind_at: {
          type: 'string',
          description: 'When the reminder pops up: an ISO 8601 instant with offset (2026-12-09T09:00:00+08:00) or the user\'s own words (明天上午9点, 30分钟后). Omit for a plain memo.',
        },
        kind: {
          type: 'string',
          enum: ['memo', 'reminder'],
          description: 'Defaults to memo, and to reminder whenever remind_at is set.',
        },
        repeat: {
          type: 'string',
          enum: ['none', 'daily', 'weekly', 'monthly', 'yearly'],
          description: 'Repeat rule for a reminder; omit to keep it one-shot. A repeating phrase in remind_at (每天/每周一/每月) is honored too.',
        },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional labels; inline #tags in text are extracted automatically.',
        },
      },
      required: ['text'],
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    async execute(args, exec) {
      const text = cleanText(args?.text, store.maxText)
      if (text === '') throw new Error('memo_add: text must be a non-empty string')
      const remindAt = typeof args?.remind_at === 'string' ? args.remind_at.trim() : ''
      let dueAt = null
      let repeat = null
      if (remindAt !== '') {
        const parsed = parseWhen(remindAt, Date.now())
        if (parsed === null) throw new Error(`memo_add: could not understand remind_at "${remindAt}"; pass ISO 8601 or a plain phrase like 明天上午9点`)
        dueAt = parsed.date.toISOString()
        repeat = parsed.repeat ?? null
      }
      if (typeof args?.repeat === 'string') repeat = normalizeRepeat(args.repeat)
      const kind = args?.kind === 'reminder' ? 'reminder' : 'memo'
      const sessionId = exec?.agent?.session?.id
      const tags = Array.isArray(args?.tags) ? args.tags : undefined
      const added = store.add({ text, dueAt, kind, repeat, tags, source: 'tool', sessionId }, Date.now())
      const item = added.item
      const fields = describeItem(item)
      return result(true, added.deduped
        ? `Merged into the existing open item instead of adding a duplicate: ${fields}`
        : `Recorded ${item.kind}: ${fields}`)
    },
  }
}

function toolList(store) {
  return {
    name: 'memo_list',
    description: 'Read the user\'s memo list: open items by default, newest first. Use it before answering questions about pending work or reminders.',
    parameters: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['open', 'done', 'all'],
          description: 'Which records to return. Defaults to open.',
        },
        kind: {
          type: 'string',
          enum: ['all', 'memo', 'reminder'],
          description: 'Filter by record kind. Defaults to all.',
        },
        search: { type: 'string', description: 'Case-insensitive text or tag filter.' },
        tag: { type: 'string', description: 'Only records carrying this tag.' },
        due: {
          type: 'string',
          enum: ['any', 'overdue', 'today', 'tomorrow', 'week', 'none'],
          description: 'Filter by due window. Defaults to any.',
        },
        limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Maximum records to return. Defaults to 20.' },
      },
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    async execute(args) {
      const status = args?.status === 'done' || args?.status === 'all' ? args.status : 'open'
      const kind = args?.kind === 'memo' || args?.kind === 'reminder' ? args.kind : 'all'
      const search = typeof args?.search === 'string' ? args.search.trim().toLowerCase() : ''
      const tag = typeof args?.tag === 'string' ? args.tag.trim().toLowerCase() : ''
      const due = ['overdue', 'today', 'tomorrow', 'week', 'none'].includes(args?.due) ? args.due : 'any'
      const limit = clampInt(args?.limit, 1, 50, 20)
      const now = Date.now()
      const items = store.visibleItems()
        .filter(item => status === 'all' || (status === 'done' ? item.done : !item.done))
        .filter(item => kind === 'all' || item.kind === kind)
        .filter(item => search === '' || item.text.toLowerCase().includes(search) || item.tags.some(value => value.includes(search)))
        .filter(item => tag === '' || item.tags.includes(tag))
        .filter(item => due === 'any' || matchesDue(item, due, now))
        .sort(sortForDisplay)
      if (items.length === 0) return result(true, `No ${status === 'all' ? '' : `${status} `}${kind === 'all' ? '' : `${kind} `}records.`.replace(/\s+/g, ' '))
      const lines = items.slice(0, limit).map(item => `- ${describeItem(item)}`)
      const more = items.length > limit ? `\n(${items.length - limit} more; raise limit or narrow the filter.)` : ''
      return result(true, `${items.length} record${items.length === 1 ? '' : 's'}${more}\n${lines.join('\n')}`)
    },
  }
}

function toolUpdate(store) {
  return {
    name: 'memo_update',
    description: 'Change one memo or reminder: its text, its reminder time, or its completion state.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Record id returned by memo_add or memo_list.' },
        text: { type: 'string', description: 'Replacement text.' },
        remind_at: {
          type: 'string',
          description: 'New reminder time, as ISO 8601 or plain words; pass an empty string to clear the reminder.',
        },
        done: { type: 'boolean', description: 'true marks it complete, false reopens it.' },
        repeat: {
          type: 'string',
          enum: ['none', 'daily', 'weekly', 'monthly', 'yearly'],
          description: 'Replace the repeat rule; none clears it.',
        },
        tags: { type: 'array', items: { type: 'string' }, description: 'Replace the record tags.' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    async execute(args) {
      const id = typeof args?.id === 'string' ? args.id : ''
      if (id === '') throw new Error('memo_update: id is required')
      const patch = {}
      if (typeof args?.text === 'string') patch.text = args.text
      if (typeof args?.remind_at === 'string') {
        if (args.remind_at.trim() === '') patch.dueAt = null
        else {
          const parsed = parseWhen(args.remind_at, Date.now())
          if (parsed === null) throw new Error(`memo_update: could not understand remind_at "${args.remind_at}"`)
          patch.dueAt = parsed.date.toISOString()
        }
      }
      if (typeof args?.done === 'boolean') patch.done = args.done
      if (typeof args?.repeat === 'string') patch.repeat = normalizeRepeat(args.repeat)
      if (Array.isArray(args?.tags)) patch.tags = args.tags
      const item = store.update(id, patch, Date.now())
      if (item === undefined) throw new Error(`memo_update: no record with id "${id}"`)
      return result(true, `Updated: ${describeItem(item)}`)
    },
  }
}

function toolRemove(store) {
  return {
    name: 'memo_remove',
    description: 'Delete one memo or reminder permanently.',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Record id returned by memo_add or memo_list.' } },
      required: ['id'],
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    async execute(args) {
      const id = typeof args?.id === 'string' ? args.id : ''
      if (id === '') throw new Error('memo_remove: id is required')
      if (!store.remove(id, Date.now())) throw new Error(`memo_remove: no record with id "${id}"`)
      return result(true, `Deleted ${id}.`)
    },
  }
}

function toolGet(store) {
  return {
    name: 'memo_get',
    description: 'Read one memo or reminder by id, including its repeat rule, tags and state.',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Record id returned by memo_add or memo_list.' } },
      required: ['id'],
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    async execute(args) {
      const id = typeof args?.id === 'string' ? args.id : ''
      if (id === '') throw new Error('memo_get: id is required')
      const item = store.visibleItems().find(candidate => candidate.id === id)
      if (item === undefined) throw new Error(`memo_get: no record with id "${id}"`)
      return result(true, describeItem(item))
    },
  }
}

function toolSearch(store) {
  return {
    name: 'memo_search',
    description: 'Search the user\'s memos and reminders by text or tag.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Text or tag to look for.' },
        limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Maximum records to return. Defaults to 20.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    async execute(args) {
      const query = typeof args?.query === 'string' ? args.query.trim().toLowerCase() : ''
      if (query === '') throw new Error('memo_search: query is required')
      const limit = clampInt(args?.limit, 1, 50, 20)
      const items = store.visibleItems()
        .filter(item => item.text.toLowerCase().includes(query) || item.tags.some(tag => tag.includes(query)))
        .sort(sortForDisplay)
      if (items.length === 0) return result(true, `No records match "${query}".`)
      const lines = items.slice(0, limit).map(item => `- ${describeItem(item)}`)
      const more = items.length > limit ? `\n(${items.length - limit} more; narrow the query.)` : ''
      return result(true, `${items.length} match${items.length === 1 ? '' : 'es'}${more}\n${lines.join('\n')}`)
    },
  }
}

function describeItem(item) {
  const state = item.done ? 'done' : 'open'
  const when = item.dueAt === null ? '' : ` due ${item.dueAt}`
  const repeat = item.repeat === null ? '' : ` repeats every ${item.repeat.interval} ${item.repeat.unit}`
  const tags = item.tags.length === 0 ? '' : ` #${item.tags.join(' #')}`
  const origin = item.source === 'auto' ? ' (captured from chat)' : ''
  return `${item.id} [${item.kind}, ${state}${when}${repeat}] ${item.text}${tags}${origin}`
}

function matchesDue(item, due, now) {
  if (due === 'none') return item.dueAt === null
  if (item.dueAt === null) return false
  const at = Date.parse(item.dueAt)
  if (!Number.isFinite(at)) return false
  if (due === 'overdue') return at <= now
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  const end = new Date(start)
  end.setDate(end.getDate() + 1)
  if (due === 'tomorrow') {
    start.setDate(start.getDate() + 1)
    end.setDate(end.getDate() + 1)
  } else if (due === 'week') {
    end.setDate(end.getDate() + 7)
  }
  return at >= start.getTime() && at < end.getTime()
}

function sortForDisplay(left, right) {
  if (left.done !== right.done) return left.done ? 1 : -1
  if (left.kind !== right.kind) return left.kind === 'reminder' ? -1 : 1
  const leftDue = left.dueAt === null ? Number.POSITIVE_INFINITY : Date.parse(left.dueAt)
  const rightDue = right.dueAt === null ? Number.POSITIVE_INFINITY : Date.parse(right.dueAt)
  if (leftDue !== rightDue) return leftDue - rightDue
  return right.createdAt - left.createdAt
}

/* -------------------------------------------------------------- capture -- */

function captureFromEvent(store, settings, session, event) {
  if (event?.type !== 'user/message') return
  if (session?.header?.origin === 'subagent') return
  const message = event.data
  if (message === null || typeof message !== 'object') return
  if (message.source?.kind !== 'user') return
  const text = messageText(message.content)
  if (text === '') return
  const captured = detectCapture(text, Date.now())
  if (captured === null) return
  store.add({
    text: captured.text,
    dueAt: captured.dueAt,
    kind: captured.kind,
    repeat: captured.repeat,
    source: 'auto',
    sessionId: session?.id,
  }, Date.now())
}

/* ------------------------------------------------------------- notifier -- */

/** Poll due reminders and raise an OS notification while the server runs. */
function startSystemNotifier(ctx, store, settings) {
  if (process.platform !== 'darwin') return
  const tick = () => {
    try {
      notifyDueSystem(store)
    } catch (error) {
      ctx.logger?.warn?.(`memo system notifier failed: ${errorMessage(error)}`)
    }
  }
  const timer = setInterval(tick, 30_000)
  if (typeof timer.unref === 'function') timer.unref()
  ctx.effect(() => () => clearInterval(timer), 'dsh-memo: system notifier')
  tick()
}

function notifyDueSystem(store) {
  const due = dueForSystemNotify(store.items, Date.now()).slice(0, 3)
  if (due.length === 0) return
  for (const item of due) sendDarwinNotification(item.text)
  store.markSystemNotified(due.map(item => item.id), Date.now())
}

function sendDarwinNotification(text) {
  const escape = value => String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  const body = String(text ?? '').slice(0, 200)
  execFile(
    'osascript',
    ['-e', `display notification "${escape(body)}" with title "备忘提醒"`],
    { timeout: 5000 },
    () => { /* notifications are best effort */ },
  )
}

/* ------------------------------------------------------------------ API -- */

function handleApi(store, settings, request, response) {
  const url = new URL(request.url ?? '/', 'http://dsh.internal')
  const tail = url.pathname.slice(API_PREFIX.length) || '/'
  try {
    if (tail === '/state' || tail === '/state/') {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return reply(response, 405, { ok: false, error: { code: 'method-not-allowed', message: 'GET only' } })
      }
      const afterRaw = url.searchParams.get('after')
      const after = afterRaw === null ? null : Number(afterRaw)
      const wait = url.searchParams.get('wait') === '1' && request.method === 'GET'
      if (!wait || after === null || !Number.isFinite(after) || after !== store.revision) {
        return reply(response, 200, { ok: true, state: store.snapshot(Date.now()) })
      }
      let finished = false
      let unsubscribe = () => {}
      const finish = () => {
        if (finished) return
        finished = true
        clearTimeout(timer)
        unsubscribe()
        reply(response, 200, { ok: true, state: store.snapshot(Date.now()) })
      }
      const timer = setTimeout(finish, 25_000)
      unsubscribe = store.subscribe(finish)
      response.on('close', () => {
        finished = true
        clearTimeout(timer)
        unsubscribe()
      })
      return undefined
    }
    if (tail === '/export' || tail === '/export/') {
      if (request.method !== 'GET') {
        return reply(response, 405, { ok: false, error: { code: 'method-not-allowed', message: 'GET only' } })
      }
      const document = {
        version: 2,
        exportedAt: new Date().toISOString(),
        items: store.visibleItems(),
      }
      const stamp = new Date().toISOString().slice(0, 10)
      response.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="memos-${stamp}.json"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      })
      response.end(JSON.stringify(document, null, 2))
      return undefined
    }
    if (tail === '/op' || tail === '/op/') {
      if (request.method !== 'POST') {
        return reply(response, 405, { ok: false, error: { code: 'method-not-allowed', message: 'POST only' } })
      }
      readJson(request).then(payload => {
        try {
          const state = dispatch(store, settings, payload)
          reply(response, 200, { ok: true, state })
        } catch (error) {
          reply(response, 400, { ok: false, error: { code: 'bad-request', message: errorMessage(error) } })
        }
      }).catch(error => {
        reply(response, 400, { ok: false, error: { code: 'bad-request', message: errorMessage(error) } })
      })
      return undefined
    }
    return reply(response, 404, { ok: false, error: { code: 'not-found', message: 'unknown memo endpoint' } })
  } catch (error) {
    return reply(response, 500, { ok: false, error: { code: 'internal', message: errorMessage(error) } })
  }
}

function dispatch(store, settings, payload) {
  const op = payload?.op
  const now = Date.now()
  if (op === 'add') {
    const text = cleanText(payload?.text, store.maxText)
    if (text === '') throw new Error('text is required')
    const when = typeof payload?.due_at === 'string' && payload.due_at !== '' ? normalizeDueField(payload.due_at) : null
    const repeat = typeof payload?.repeat === 'string' ? normalizeRepeat(payload.repeat) : null
    const tags = Array.isArray(payload?.tags) ? payload.tags : undefined
    store.add({
      text,
      dueAt: when,
      kind: when === null && payload?.kind === 'reminder' ? 'reminder' : 'memo',
      repeat,
      tags,
      source: 'ui',
    }, now)
  } else if (op === 'update') {
    const id = requireId(payload)
    const patch = {}
    if (typeof payload?.text === 'string') patch.text = payload.text
    if (payload?.due_at !== undefined) {
      patch.dueAt = payload.due_at === null || payload.due_at === '' ? null : normalizeDueField(payload.due_at)
    }
    if (typeof payload?.done === 'boolean') patch.done = payload.done
    if (typeof payload?.repeat === 'string') patch.repeat = normalizeRepeat(payload.repeat)
    if (Array.isArray(payload?.tags)) patch.tags = payload.tags
    if (payload?.deleted === false) patch.deleted = false
    if (store.update(id, patch, now) === undefined) throw new Error(`no record with id "${id}"`)
  } else if (op === 'toggle') {
    const id = requireId(payload)
    const item = store.visibleItems().find(candidate => candidate.id === id)
    if (item === undefined) throw new Error(`no record with id "${id}"`)
    store.update(id, { done: !item.done }, now)
  } else if (op === 'remove') {
    const id = requireId(payload)
    if (!store.remove(id, now)) throw new Error(`no record with id "${id}"`)
  } else if (op === 'restore') {
    const id = requireId(payload)
    if (!store.restore(id, now)) throw new Error(`no removed record with id "${id}"`)
  } else if (op === 'ack') {
    const ids = Array.isArray(payload?.ids) ? payload.ids : (typeof payload?.id === 'string' ? [payload.id] : [])
    store.ack(ids, now)
  } else if (op === 'snooze') {
    const id = requireId(payload)
    if (store.snooze(id, payload?.minutes, now) === undefined) throw new Error(`no record with id "${id}"`)
  } else if (op === 'test') {
    store.add({
      text: '测试提醒：备忘录弹窗工作正常',
      dueAt: new Date(now).toISOString(),
      kind: 'reminder',
      source: 'ui',
    }, now)
  } else if (op === 'dismissCapture') {
    store.dismissCapture(now)
  } else if (op === 'undoCapture') {
    store.undoCapture(now)
  } else if (op === 'import') {
    importItems(store, payload, now)
  } else {
    throw new Error(`unknown op "${String(op)}"`)
  }
  return store.snapshot(Date.now())
}

/** Merge an exported document into the store, newest record per id wins. */
function importItems(store, payload, now) {
  const source = payload?.data ?? payload
  const items = Array.isArray(source?.items) ? source.items : Array.isArray(source) ? source : null
  if (items === null) throw new Error('import: expected an exported memo document with an items array')
  if (items.length > 1000) throw new Error('import: at most 1000 records')
  let added = 0
  let merged = 0
  for (const raw of items) {
    if (raw === null || typeof raw !== 'object' || typeof raw.text !== 'string') continue
    const text = cleanText(raw.text, store.maxText)
    if (text === '') continue
    const existing = typeof raw.id === 'string'
      ? store.visibleItems().find(item => item.id === raw.id)
      : undefined
    if (existing !== undefined) {
      const updatedAt = Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0
      if (updatedAt <= existing.updatedAt) continue
      store.update(existing.id, {
        text,
        dueAt: raw.dueAt ?? null,
        done: raw.done === true,
        repeat: raw.repeat ?? null,
        tags: Array.isArray(raw.tags) ? raw.tags : [],
      }, now)
      merged += 1
      continue
    }
    store.add({
      text,
      dueAt: raw.dueAt ?? null,
      kind: raw.kind === 'reminder' ? 'reminder' : 'memo',
      repeat: raw.repeat ?? null,
      tags: Array.isArray(raw.tags) ? raw.tags : undefined,
      source: 'ui',
    }, now)
    added += 1
  }
  store.logger?.info?.(`memo import: ${added} added, ${merged} merged`)
}

function requireId(payload) {
  const id = typeof payload?.id === 'string' ? payload.id : ''
  if (id === '') throw new Error('id is required')
  return id
}

function normalizeDueField(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw new Error(`invalid due_at "${value}"`)
  return date.toISOString()
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    request.on('data', chunk => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('request body too large'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      if (text.trim() === '') return resolve({})
      try {
        resolve(JSON.parse(text))
      } catch {
        reject(new Error('invalid JSON body'))
      }
    })
    request.on('error', reject)
  })
}

function reply(response, status, body) {
  if (response.writableEnded) return
  const json = JSON.stringify(body)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  response.end(json)
}

function errorMessage(error) {
  return String(error?.message ?? error)
}
