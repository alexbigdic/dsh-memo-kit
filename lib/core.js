/**
 * Pure building blocks of the memo plugin: the durable record store, the
 * natural-language reminder parser, and the chat-message capture detector.
 *
 * The Host half (`index.js`) wires these into Cordis services and tools; this
 * module never touches a Context, so it can be exercised by a plain Node test.
 */

import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/** Persisted store format. Bump when a recorded field changes meaning. */
export const STORE_VERSION = 1

/** Longest stored memo text, in Code Units, before UTF-8-safe truncation. */
export const MAX_TEXT = 500

/** Largest number of items returned in one state snapshot's `due` list. */
export const MAX_DUE = 20

/** `memo_*` tool result shape: flat, losslessly JSON, and stable. */
export function result(ok, message, extra = {}) {
  return { ok, message, ...extra }
}

/* ------------------------------------------------------------------ store -- */

function truncate(value, max) {
  const text = String(value ?? '')
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

/** Collapse whitespace and bound one recorded text. */
export function cleanText(value, max = MAX_TEXT) {
  return truncate(String(value ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim(), max)
}

function normalizeDue(value) {
  if (value === null || value === undefined || value === '') return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** Comparison key for duplicate detection: case, spacing, and punctuation folded. */
export function fingerprint(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[，。！？、；：,.!?;:'"“”‘’()（）[\]【】<>《》~～…—-]/g, '')
}

/** Whether two texts describe the same thing: containment on the folded form. */
export function similarText(left, right) {
  const a = fingerprint(left)
  const b = fingerprint(right)
  if (a.length === 0 || b.length === 0) return false
  if (a === b) return true
  if (a.length < 4 || b.length < 4) return false
  return a.includes(b) || b.includes(a)
}

function sortItems(items) {
  return [...items].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1
    if (a.kind !== b.kind) return a.kind === 'reminder' ? -1 : 1
    if (a.kind === 'reminder') {
      const left = a.dueAt === null ? Number.POSITIVE_INFINITY : Date.parse(a.dueAt)
      const right = b.dueAt === null ? Number.POSITIVE_INFINITY : Date.parse(b.dueAt)
      if (left !== right) return left - right
    }
    return b.createdAt - a.createdAt
  })
}

/**
 * Durable memo list backed by one JSON document, rewritten atomically.
 * One process owns the document; every mutation is written before it returns.
 */
export class MemoStore {
  /**
   * @param {string} file - absolute path of the JSON document.
   * @param {{ maxText?: number, retentionDays?: number, dedupeMinutes?: number, snoozeMinutes?: number, logger?: object }} options
   */
  constructor(file, options = {}) {
    this.file = file
    this.maxText = options.maxText ?? MAX_TEXT
    this.retentionDays = options.retentionDays ?? 90
    this.dedupeMinutes = options.dedupeMinutes ?? 10
    this.snoozeMinutes = options.snoozeMinutes ?? 10
    this.logger = options.logger
    this.revision = 0
    this.items = []
    this.loaded = false
    this.load()
  }

  /** Read the document; a missing file starts empty, a corrupt one is moved aside. */
  load() {
    if (this.loaded) return
    this.loaded = true
    if (!existsSync(this.file)) {
      this.items = []
      return
    }
    let parsed
    try {
      parsed = JSON.parse(readFileSync(this.file, 'utf8'))
    } catch (error) {
      this.quarantine(error)
      this.items = []
      return
    }
    const items = Array.isArray(parsed?.items) ? parsed.items : []
    this.items = []
    for (const raw of items) {
      const item = this.sanitizeRecord(raw)
      if (item !== undefined) this.items.push(item)
    }
    this.revision = Number.isSafeInteger(parsed?.revision) ? parsed.revision : 0
    this.purge(Date.now())
  }

  /** Move an unreadable document aside so the next write cannot destroy evidence. */
  quarantine(error) {
    try {
      renameSync(this.file, `${this.file}.corrupt-${Date.now()}`)
      this.logger?.warn?.(`memo store unreadable (${String(error?.message ?? error)}); moved aside and started empty`)
    } catch (renameError) {
      this.logger?.warn?.(`memo store unreadable and could not be moved aside: ${String(renameError?.message ?? renameError)}`)
    }
  }

  /** Validate one stored record; undefined drops records a newer version cannot use. */
  sanitizeRecord(raw) {
    if (raw === null || typeof raw !== 'object') return undefined
    const text = cleanText(raw.text, this.maxText)
    if (text === '') return undefined
    const createdAt = Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now()
    return {
      id: typeof raw.id === 'string' && raw.id !== '' ? raw.id : newId(),
      text,
      kind: raw.kind === 'reminder' ? 'reminder' : 'memo',
      dueAt: normalizeDue(raw.dueAt),
      done: raw.done === true,
      createdAt,
      updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : createdAt,
      notifiedAt: Number.isFinite(raw.notifiedAt) ? raw.notifiedAt : null,
      source: raw.source === 'auto' || raw.source === 'ui' ? raw.source : 'tool',
      sessionId: typeof raw.sessionId === 'string' && raw.sessionId !== '' ? raw.sessionId : null,
    }
  }

  /** Persist the whole document through a temporary file and one rename. */
  save() {
    const document = JSON.stringify({ version: STORE_VERSION, revision: this.revision, items: this.items }, null, 2)
    mkdirSync(dirname(this.file), { recursive: true })
    const temporary = `${this.file}.tmp`
    writeFileSync(temporary, document, 'utf8')
    renameSync(temporary, this.file)
  }

  /** Drop finished items past the retention window and stale unreadable helpers. */
  purge(now) {
    if (!Number.isFinite(this.retentionDays) || this.retentionDays <= 0) return 0
    const cutoff = now - this.retentionDays * 86_400_000
    const before = this.items.length
    this.items = this.items.filter(item => !item.done || item.updatedAt >= cutoff)
    return before - this.items.length
  }

  /** Current projection: sorted records, the popup queue, and the server clock. */
  snapshot(now = Date.now()) {
    const items = sortItems(this.items)
    const due = items.filter(item =>
      item.kind === 'reminder'
      && !item.done
      && item.dueAt !== null
      && Date.parse(item.dueAt) <= now
      && item.notifiedAt === null,
    ).slice(0, MAX_DUE)
    return {
      revision: this.revision,
      items,
      due,
      now,
      snoozeMinutes: this.snoozeMinutes,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? null,
    }
  }

  /** Find the open record that already says the same thing within the dedupe window. */
  findDuplicate(text, now) {
    if (this.dedupeMinutes <= 0) return undefined
    const windowMs = this.dedupeMinutes * 60_000
    return this.items.find(item => !item.done && now - item.createdAt <= windowMs && similarText(item.text, text))
  }

  /** Add one record, merging into a recent duplicate instead of repeating it. */
  add(input, now = Date.now()) {
    const text = cleanText(input.text, this.maxText)
    if (text === '') throw new Error('memo text is required')
    const dueAt = normalizeDue(input.dueAt)
    const duplicate = this.findDuplicate(text, now)
    if (duplicate !== undefined) {
      let changed = false
      if (duplicate.dueAt === null && dueAt !== null) {
        duplicate.dueAt = dueAt
        duplicate.kind = 'reminder'
        duplicate.notifiedAt = null
        changed = true
      }
      if (duplicate.text.length < text.length && similarText(duplicate.text, text)) {
        duplicate.text = truncate(text, this.maxText)
        changed = true
      }
      if (input.sessionId !== null && input.sessionId !== undefined && duplicate.sessionId === null) {
        duplicate.sessionId = String(input.sessionId)
        changed = true
      }
      if (changed) {
        duplicate.updatedAt = now
        duplicate.source = input.source === 'auto' ? duplicate.source : (input.source ?? duplicate.source)
        this.revision += 1
        this.save()
      }
      return { item: duplicate, deduped: true, changed }
    }
    const item = {
      id: newId(),
      text,
      kind: dueAt !== null || input.kind === 'reminder' ? 'reminder' : 'memo',
      dueAt,
      done: false,
      createdAt: now,
      updatedAt: now,
      notifiedAt: null,
      source: input.source === 'auto' || input.source === 'ui' ? input.source : 'tool',
      sessionId: input.sessionId === null || input.sessionId === undefined ? null : String(input.sessionId),
    }
    this.items.push(item)
    this.revision += 1
    this.save()
    return { item, deduped: false, changed: true }
  }

  /** Apply one patch to a record; unknown ids and empty text are rejected. */
  update(id, patch, now = Date.now()) {
    const item = this.items.find(candidate => candidate.id === id)
    if (item === undefined) return undefined
    let changed = false
    if (typeof patch.text === 'string') {
      const text = cleanText(patch.text, this.maxText)
      if (text === '') throw new Error('memo text cannot be empty')
      if (text !== item.text) {
        item.text = text
        changed = true
      }
    }
    if (patch.dueAt !== undefined) {
      const dueAt = normalizeDue(patch.dueAt)
      if (dueAt !== item.dueAt || (dueAt !== null && item.notifiedAt !== null)) {
        item.dueAt = dueAt
        item.notifiedAt = null
        if (dueAt !== null) item.kind = 'reminder'
        changed = true
      }
    }
    if (typeof patch.kind === 'string' && (patch.kind === 'memo' || patch.kind === 'reminder')) {
      if (patch.kind !== item.kind) {
        item.kind = patch.kind
        if (item.kind === 'memo') item.dueAt = null
        changed = true
      }
    }
    if (typeof patch.done === 'boolean' && patch.done !== item.done) {
      item.done = patch.done
      if (patch.done) item.notifiedAt = now
      changed = true
    }
    if (!changed) return item
    item.updatedAt = now
    this.revision += 1
    this.save()
    return item
  }

  /** Remove one record. */
  remove(id, now = Date.now()) {
    const index = this.items.findIndex(item => item.id === id)
    if (index < 0) return false
    this.items.splice(index, 1)
    this.revision += 1
    this.purge(now)
    this.save()
    return true
  }

  /** Mark the popup of every listed record as shown, so it does not repeat. */
  ack(ids, now = Date.now()) {
    const wanted = new Set(Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : [])
    let changed = 0
    for (const item of this.items) {
      if (!wanted.has(item.id) || item.notifiedAt !== null) continue
      item.notifiedAt = now
      item.updatedAt = now
      changed += 1
    }
    if (changed > 0) {
      this.revision += 1
      this.save()
    }
    return changed
  }

  /** Push one reminder's popup back by a number of minutes. */
  snooze(id, minutes, now = Date.now()) {
    const item = this.items.find(candidate => candidate.id === id)
    if (item === undefined) return undefined
    const span = Number.isFinite(minutes) && minutes > 0 ? Math.min(minutes, 7 * 24 * 60) : this.snoozeMinutes
    item.dueAt = new Date(now + span * 60_000).toISOString()
    item.kind = 'reminder'
    item.notifiedAt = null
    item.updatedAt = now
    this.revision += 1
    this.save()
    return item
  }
}

/** Stable-enough identity: time plus random bytes. */
export function newId() {
  return `m_${Date.now().toString(36)}${randomBytes(4).toString('hex')}`
}

/* ------------------------------------------------------------------ times -- */

const WEEKDAY_ZH = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 }
const WEEKDAY_EN = {
  monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sunday: 0,
  mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6, sun: 0,
}

function startOfDay(date) {
  const copy = new Date(date)
  copy.setHours(0, 0, 0, 0)
  return copy
}

function addDays(date, days) {
  const copy = new Date(date)
  copy.setDate(copy.getDate() + days)
  return copy
}

function atClock(base, hours, minutes) {
  const copy = new Date(base)
  copy.setHours(hours, minutes, 0, 0)
  return copy
}

function applyPeriod(hours, period) {
  if (!period) return hours
  const raw = Math.max(0, Math.min(23, hours))
  if (period === '凌晨') return raw === 12 ? 0 : raw
  if (period === '早上' || period === '早晨' || period === '上午' || period === '午后' || period === '明早') {
    return raw === 12 ? 0 : raw
  }
  if (period === '中午') return raw < 6 ? 12 : raw
  if (period === '下午' || period === '傍晚' || period === '晚上' || period === '夜里'
    || period === '夜晚' || period === '今晚' || period === '明晚') {
    return raw < 12 ? raw + 12 : raw
  }
  return raw
}

const PERIOD_DEFAULT_HOUR = {
  凌晨: 5, 早上: 8, 早晨: 8, 明早: 8, 上午: 9, 中午: 12, 午后: 14, 下午: 14,
  傍晚: 18, 晚上: 20, 今晚: 20, 明晚: 20, 夜里: 21, 夜晚: 21,
}

const CHINESE_DIGITS = {
  零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
}

/**
 * Read a small number written as digits or Chinese numerals (0-59).
 * @param {string | undefined} token - `8`, `十`, `十一`, `二十`, `二十三`.
 * @returns {number | null}
 */
export function smallNumber(token) {
  if (token === undefined || token === '') return null
  if (/^\d{1,2}$/.test(token)) return Number(token)
  const text = token.trim()
  if (text.length === 0 || text.length > 3) return null
  if (text.includes('十')) {
    const [head, tail] = text.split('十')
    const tens = head === '' ? 1 : CHINESE_DIGITS[head]
    const ones = tail === '' ? 0 : CHINESE_DIGITS[tail]
    if (tens === undefined || ones === undefined) return null
    return tens * 10 + ones
  }
  if (text.length !== 1) return null
  const value = CHINESE_DIGITS[text]
  return value === undefined ? null : value
}

/**
 * Parse one clock reading out of the text.
 * @returns {{ hours: number, minutes: number } | null}
 */
export function parseClock(text) {
  const source = String(text ?? '')
  const chinese = source.match(/(凌晨|早上|早晨|明早|上午|中午|午后|下午|傍晚|晚上|今晚|明晚|夜里|夜晚)?\s*(\d{1,2}|[零一二三四五六七八九十两]{1,3})\s*(?:[:：点时])\s*(半|\d{1,2}|[零一二三四五六七八九十]{1,3})?\s*分?/)
  if (chinese !== null) {
    const period = chinese[1]
    const hours = applyPeriod(smallNumber(chinese[2]) ?? -1, period)
    const rawMinutes = chinese[3]
    const minutes = rawMinutes === '半' ? 30 : (smallNumber(rawMinutes) ?? 0)
    if (hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59) return { hours, minutes }
  }
  const english = source.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)\b/i)
  if (english !== null) {
    let hours = Number(english[1])
    const minutes = english[2] === undefined ? 0 : Number(english[2])
    const meridiem = english[3].toLowerCase()
    if (meridiem.startsWith('p') && hours < 12) hours += 12
    if (meridiem.startsWith('a') && hours === 12) hours = 0
    if (hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59) return { hours, minutes }
  }
  return null
}

/** Default clock for a period word with no digits: "明天上午开会". */
function periodDefaultHour(text) {
  const match = String(text ?? '').match(/(凌晨|早上|早晨|明早|上午|中午|午后|下午|傍晚|晚上|今晚|明晚|夜里|夜晚)/)
  return match === null ? undefined : PERIOD_DEFAULT_HOUR[match[1]]
}

/**
 * Parse a reminder time out of free text.
 *
 * Supports absolute ISO/`YYYY-MM-DD` dates, Chinese day words (今天/明天/后天/
 * 大后天/今晚/明早), weekday words (周五/下周五/星期五), month-day, relative
 * offsets (30分钟后, 2小时之后), English `tomorrow`/`in 20 minutes`/`3pm`, and
 * clock readings with 凌晨/上午/下午/晚上 or am/pm. A date with no clock uses
 * 09:00 unless the day word implies another hour.
 *
 * @param {string} text - the user's words.
 * @param {number} nowMs - reference instant.
 * @returns {{ date: Date, hasTime: boolean } | null} the resolved local instant.
 */
export function parseWhen(text, nowMs = Date.now()) {
  const source = String(text ?? '')
  if (source.trim() === '') return null
  const now = new Date(nowMs)
  const clock = parseClock(source)
  const periodHour = periodDefaultHour(source)
  const today = startOfDay(now)

  const absolute = source.match(/(\d{4})\s*[-/年]\s*(\d{1,2})\s*[-/月]\s*(\d{1,2})\s*[日号]?(?:[\sT]+(\d{1,2})[:：](\d{2}))?/)
  if (absolute !== null) {
    const base = new Date(Number(absolute[1]), Number(absolute[2]) - 1, Number(absolute[3]))
    if (Number.isNaN(base.getTime())) return null
    if (absolute[4] !== undefined) {
      return { date: atClock(base, Number(absolute[4]), Number(absolute[5])), hasTime: true }
    }
    const hours = clock?.hours ?? (periodHour ?? 9)
    return { date: atClock(base, hours, clock?.minutes ?? 0), hasTime: clock !== null }
  }

  const offset = source.match(/(\d+)\s*(分钟|分|小时|钟头|天)\s*(?:之后|以后|后|内)/)
    ?? source.match(/\bin\s+(\d+)\s*(minutes?|mins?|hours?|hrs?|days?)\b/i)
  if (offset !== null) {
    const amount = Number(offset[1])
    const unit = offset[2].toLowerCase()
    const factor = unit.startsWith('分') || unit.startsWith('min')
      ? 60_000
      : unit.startsWith('小') || unit.startsWith('钟') || unit.startsWith('hour') || unit.startsWith('hr')
        ? 3_600_000
        : 86_400_000
    const date = new Date(nowMs + amount * factor)
    if (Number.isNaN(date.getTime())) return null
    date.setMilliseconds(0)
    return { date, hasTime: true }
  }

  const monthDay = source.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/)
  if (monthDay !== null) {
    let base = new Date(now.getFullYear(), Number(monthDay[1]) - 1, Number(monthDay[2]))
    if (Number.isNaN(base.getTime())) return null
    if (padEndOfDay(base) < now.getTime()) base = new Date(now.getFullYear() + 1, Number(monthDay[1]) - 1, Number(monthDay[2]))
    const hours = clock?.hours ?? (periodHour ?? 9)
    return { date: atClock(base, hours, clock?.minutes ?? 0), hasTime: clock !== null }
  }

  const weekday = source.match(/(下{1,2}|这|本)?\s*(?:周|星期|礼拜)\s*([一二三四五六日天])/)
  if (weekday !== null) {
    const target = WEEKDAY_ZH[weekday[2]]
    const todayDow = now.getDay()
    let delta = (target - todayDow + 7) % 7
    const weeks = weekday[1] === undefined ? 0 : weekday[1].length
    if (weeks > 0) delta += 7 * weeks
    let base = addDays(today, delta)
    const hours = clock?.hours ?? (periodHour ?? 9)
    let candidate = atClock(base, hours, clock?.minutes ?? 0)
    if (clock === null) {
      while (candidate.getTime() <= nowMs) {
        base = addDays(base, 7)
        candidate = atClock(base, hours, 0)
      }
    }
    return { date: candidate, hasTime: clock !== null }
  }

  const englishDay = source.match(/\b(today|tomorrow|tonight)\b/i)
  const englishWeekday = source.match(/\b(next\s+|this\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\b/i)
  const chineseDay = source.match(/大后天|后天|明早|明天早上|明天上午|明晚|明天晚上|明天|明日|今晚|今天晚上|今天|今日/)

  let dayOffset
  let defaultHour = 9
  if (chineseDay !== null) {
    const word = chineseDay[0]
    if (word === '大后天') { dayOffset = 3; defaultHour = 9 }
    else if (word === '后天') { dayOffset = 2; defaultHour = 9 }
    else if (word === '明早' || word === '明天早上' || word === '明天上午') { dayOffset = 1; defaultHour = 8 }
    else if (word === '明晚' || word === '明天晚上') { dayOffset = 1; defaultHour = 20 }
    else if (word === '明天' || word === '明日') { dayOffset = 1; defaultHour = 9 }
    else if (word === '今晚' || word === '今天晚上') { dayOffset = 0; defaultHour = 20 }
    else { dayOffset = 0; defaultHour = 9 }
  } else if (englishDay !== null) {
    const word = englishDay[1].toLowerCase()
    dayOffset = word === 'tomorrow' ? 1 : 0
    if (word === 'tonight') defaultHour = 20
  } else if (englishWeekday !== null) {
    const target = WEEKDAY_EN[englishWeekday[2].toLowerCase()]
    const todayDow = now.getDay()
    let delta = (target - todayDow + 7) % 7
    if (englishWeekday[1] !== undefined && englishWeekday[1].toLowerCase().startsWith('next')) delta += 7
    let base = addDays(today, delta)
    const hours = clock?.hours ?? (periodHour ?? 9)
    let candidate = atClock(base, hours, clock?.minutes ?? 0)
    if (clock === null) {
      while (candidate.getTime() <= nowMs) {
        base = addDays(base, 7)
        candidate = atClock(base, hours, 0)
      }
    }
    return { date: candidate, hasTime: clock !== null }
  }

  if (dayOffset !== undefined) {
    const base = addDays(today, dayOffset)
    const hours = clock?.hours ?? (periodHour ?? defaultHour)
    const minutes = clock?.minutes ?? 0
    let candidate = atClock(base, hours, minutes)
    if (clock === null && candidate.getTime() <= nowMs) candidate = addDays(candidate, 1)
    return { date: candidate, hasTime: clock !== null }
  }

  if (clock !== null) {
    const candidate = atClock(today, clock.hours, clock.minutes)
    return { date: candidate.getTime() <= nowMs ? addDays(candidate, 1) : candidate, hasTime: true }
  }

  return null
}

function padEndOfDay(date) {
  const copy = new Date(date)
  copy.setHours(23, 59, 59, 999)
  return copy.getTime()
}

/* --------------------------------------------------------------- capture -- */

/** Longest body an automatic chat capture may record; longer requests belong to the explicit tool. */
export const MAX_CAPTURE_TEXT = 300

/** Longest leading time phrase accepted before a trigger (e.g. "明天下午3点"). */
const MAX_PREFIX_LEN = 24

/** Characters allowed in a leading time phrase; no verbs or other content may appear there. */
const TIME_PREFIX_CHARS = /^[0-9A-Za-z\s,，、:：.+\/\-今明后大晚上早凌晨午傍夜点半零一二三四五六七八九十两下上本这个钟头小天平左右周星期礼拜年月日号时分秒之以内容里]*$/u

/** Optional conversational lead-in and politeness before the actual request. */
const LEAD_IN = /^(?:(?:对了|另外|还有|顺便|嗯|哦|诶|哎|那个)[，,、\s]*)*(?:(?:麻烦你|请你|帮我|帮忙|麻烦|请|你|能否|能不能|可以)\s*)*/u

/**
 * Explicit request triggers. Each must sit at the start of the message (after an
 * optional lead-in or a time phrase): an incidental "记录" or "提醒我" inside a
 * long task prompt is never a memo request.
 */
const CAPTURE_TRIGGERS = [
  { re: /^提醒我(?:一下)?/u },
  { re: /^到时候提醒(?:我)?/u },
  { re: /^叫我一下/u },
  { re: /^别(?:忘了|忘记(?:要|去)?)/u },
  { re: /^不要忘记/u },
  { re: /^remind me(?: to| about| that)?\b/i },
  { re: /^set (?:a |the )?reminder\b/i },
  { re: /^reminder[:：]\s*/i },
  { re: /^(?:记一下|记下来|记下(?:来)?|记个|记一个|记录一下|记录下来|记录下|做个备忘|记个备忘|加个备忘|设个备忘|备忘一下|存个备忘)/u },
  { re: /^(?:待办|to-?do)[:：]\s*/iu },
  { re: /^remember (?:that|to)\b/i },
  { re: /^make a note(?: of| that| to)?\b/i },
  { re: /^note (?:that|to self)\b/i },
  { re: /^take a note\b/i },
  { re: /^don'?t forget(?: to| that)?\b/i },
  { re: /^记得(?:要|去|给)?/u, needsTime: true },
]

/** Whether a prefix before a trigger is only a time phrase (or empty). */
function isTimeOnlyPrefix(value, nowMs) {
  const text = value.trim()
  if (text === '') return true
  if (text.length > MAX_PREFIX_LEN || !TIME_PREFIX_CHARS.test(text)) return false
  return parseWhen(text, nowMs) !== null
}

const STRIP_PREFIXES = [
  /^(请|麻烦|帮我|帮忙|劳驾|辛苦)\s*/u,
  /^(提醒我(一下)?|提醒一下|叫我(一下)?|到时候提醒我)[\s，,：:。.]*/u,
  /^(记得要|记得|记住|要记得|别忘了|别忘记|不要忘记)[\s，,：:。.]*/u,
  /^(帮我)?(记一下|记下来|记下|记录一下|记录下|记录|记个|加个备忘|做个备忘|设个备忘|备忘一下|备忘)[\s，,：:。.]*/u,
  /^(待办|to-?do)[:：\s]*/iu,
  /^(remind me( to| about| that)?|remember that|remember to|make a note( of| that)?|note that|note to self|don'?t forget( to)?)[:：,\s]*/iu,
]

/** Strip the request framing so the stored text is the thing to remember. */
export function stripTrigger(text) {
  let value = String(text ?? '').trim()
  for (let round = 0; round < 4; round += 1) {
    const before = value
    for (const prefix of STRIP_PREFIXES) value = value.replace(prefix, '')
    value = value.replace(/^[\s，,。.；;：:、]+/u, '')
    if (value === before) break
  }
  return value.trim()
}

/**
 * Inspect one user message and decide whether it asks for a memo or reminder.
 *
 * Conservative by design: the trigger must open the message (after an optional
 * lead-in or time phrase), so keywords that merely occur inside a longer task
 * prompt are ignored. `记得` additionally requires a parseable time, an item
 * without a time is a plain memo, and command lines, code-heavy blocks, and
 * overlong bodies are ignored.
 *
 * @param {string} rawText - the user's message text.
 * @param {number} nowMs - reference instant for relative times.
 * @returns {{ text: string, kind: 'memo'|'reminder', dueAt: string|null, trigger: string } | null}
 */
export function detectCapture(rawText, nowMs = Date.now()) {
  const text = String(rawText ?? '').trim()
  if (text === '' || text.length > 4000) return null
  if (/^\s*[/#!]/.test(text)) return null
  if (/```/.test(text)) return null
  const lead = text.match(LEAD_IN)
  const request = text.slice(lead?.[0].length ?? 0)
  for (let offset = 0; offset <= Math.min(request.length, MAX_PREFIX_LEN); offset += 1) {
    const prefix = request.slice(0, offset)
    if (!isTimeOnlyPrefix(prefix, nowMs)) continue
    const afterPrefix = request.slice(offset)
    for (const trigger of CAPTURE_TRIGGERS) {
      const match = afterPrefix.match(trigger.re)
      if (match === null) continue
      const when = parseWhen(text, nowMs)
      if (trigger.needsTime === true && when === null) continue
      const body = stripTrigger(prefix + afterPrefix.slice(match[0].length))
      if (body === '' || fingerprint(body).length < 2) continue
      if (body.length > MAX_CAPTURE_TEXT) return null
      return {
        text: body.slice(0, MAX_TEXT),
        kind: when !== null ? 'reminder' : 'memo',
        dueAt: when === null ? null : when.date.toISOString(),
        trigger: match[0],
      }
    }
  }
  return null
}

/** Message content → plain text, ignoring non-text blocks. */
export function messageText(content) {
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
}
