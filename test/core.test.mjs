import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  MemoStore,
  detectCapture,
  extractTags,
  nextOccurrence,
  parseWhen,
  similarText,
} from '../lib/core.js'

const results = []
function test(name, fn) {
  try {
    fn()
    results.push(['ok', name])
  } catch (error) {
    results.push(['FAIL', name, error])
  }
}

/** Build a local-time reference instant without depending on the host zone. */
function local(y, m, d, hh = 0, mm = 0) {
  return new Date(y, m - 1, d, hh, mm, 0, 0)
}

test('parses 明天下午3点', () => {
  const now = local(2026, 12, 8, 19, 0)
  const parsed = parseWhen('提醒我明天下午3点跟王总开会', now.getTime())
  assert.ok(parsed)
  assert.equal(parsed.date.getFullYear(), 2026)
  assert.equal(parsed.date.getMonth(), 11)
  assert.equal(parsed.date.getDate(), 9)
  assert.equal(parsed.date.getHours(), 15)
  assert.equal(parsed.date.getMinutes(), 0)
})

test('parses relative 30分钟后', () => {
  const now = local(2026, 12, 8, 10, 0)
  const parsed = parseWhen('30分钟后提醒我喝水', now.getTime())
  assert.ok(parsed)
  assert.equal(parsed.date.getTime(), now.getTime() + 30 * 60_000)
})

test('keeps relative offsets exact even with non-zero seconds', () => {
  const now = local(2026, 12, 8, 20, 35).getTime() + 38_000
  const parsed = parseWhen('1分钟后提醒我', now)
  assert.ok(parsed)
  assert.equal(parsed.date.getTime(), now + 60_000)
  assert.equal(parsed.date.getSeconds(), 38)
})

test('parses 今晚8点', () => {
  const now = local(2026, 12, 8, 9, 0)
  const parsed = parseWhen('今晚8点对一下预算', now.getTime())
  assert.ok(parsed)
  assert.equal(parsed.date.getDate(), 8)
  assert.equal(parsed.date.getHours(), 20)
})

test('parses Chinese numeral clock readings', () => {
  const now = local(2026, 12, 8, 19, 0)
  const ten = parseWhen('明天上午十点复盘会', now.getTime())
  assert.ok(ten)
  assert.equal(ten.date.getDate(), 9)
  assert.equal(ten.date.getHours(), 10)
  const half = parseWhen('今晚九点半提醒我收拾行李', now.getTime())
  assert.ok(half)
  assert.equal(half.date.getHours(), 21)
  assert.equal(half.date.getMinutes(), 30)
  const evening = parseWhen('明天晚上十一点睡觉', now.getTime())
  assert.ok(evening)
  assert.equal(evening.date.getHours(), 23)
})

test('parses 明早 default clock', () => {
  const now = local(2026, 12, 8, 9, 0)
  const parsed = parseWhen('明早开会', now.getTime())
  assert.ok(parsed)
  assert.equal(parsed.date.getDate(), 9)
  assert.equal(parsed.date.getHours(), 8)
})

test('parses weekdays forward', () => {
  const now = local(2026, 12, 8, 9, 0) // 2026-12-08 is a Tuesday
  assert.equal(now.getDay(), 2)
  const friday = parseWhen('周五上午10点交排期', now.getTime())
  assert.ok(friday)
  assert.equal(friday.date.getDay(), 5)
  assert.equal(friday.date.getHours(), 10)
  assert.ok(friday.date.getTime() > now.getTime())
})

test('parses 下周一 further out than 周一', () => {
  const now = local(2026, 12, 8, 9, 0)
  const thisMonday = parseWhen('周一9点站会', now.getTime())
  const nextMonday = parseWhen('下周一9点站会', now.getTime())
  assert.ok(thisMonday)
  assert.ok(nextMonday)
  assert.ok(nextMonday.date.getTime() > thisMonday.date.getTime())
  assert.equal(nextMonday.date.getDay(), 1)
})

test('parses absolute ISO with offset', () => {
  const parsed = parseWhen('2026-12-20T14:30:00+08:00 复核合同', local(2026, 12, 8, 9, 0).getTime())
  assert.ok(parsed)
  assert.equal(parsed.date.getTime(), new Date('2026-12-20T14:30:00+08:00').getTime())
})

test('parses English forms', () => {
  const now = local(2026, 12, 8, 9, 0)
  const inTwenty = parseWhen('remind me in 20 minutes', now.getTime())
  assert.ok(inTwenty)
  assert.equal(inTwenty.date.getTime(), now.getTime() + 20 * 60_000)
  const tomorrow = parseWhen('tomorrow at 3pm sync with design', now.getTime())
  assert.ok(tomorrow)
  assert.equal(tomorrow.date.getDate(), 9)
  assert.equal(tomorrow.date.getHours(), 15)
})

test('returns null when no time is present', () => {
  assert.equal(parseWhen('记得吗，上次那个 bug', local(2026, 12, 8, 9, 0).getTime()), null)
  assert.equal(parseWhen('', Date.now()), null)
})

test('detects a reminder and strips the request framing', () => {
  const now = local(2026, 12, 8, 19, 0)
  const captured = detectCapture('提醒我明天下午3点跟王总开会', now.getTime())
  assert.ok(captured)
  assert.equal(captured.kind, 'reminder')
  assert.equal(captured.text, '明天下午3点跟王总开会')
  assert.equal(new Date(captured.dueAt).getHours(), 15)
})

test('detects a plain memo without time', () => {
  const captured = detectCapture('帮我记一下：预算表的汇率要改成 7.2', Date.now())
  assert.ok(captured)
  assert.equal(captured.kind, 'memo')
  assert.equal(captured.dueAt, null)
  assert.equal(captured.text, '预算表的汇率要改成 7.2')
})

test('ignores rhetorical 记得 without a time', () => {
  assert.equal(detectCapture('你还记得上次那个报错吗', Date.now()), null)
})

test('ignores commands and code blocks', () => {
  assert.equal(detectCapture('/memo 提醒我明天9点', Date.now()), null)
  assert.equal(detectCapture('提醒我明天9点\n```js\nconsole.log(1)\n```', Date.now()), null)
})

test('ignores incidental trigger words inside ordinary messages', () => {
  const now = local(2026, 12, 8, 19, 0).getTime()
  assert.equal(detectCapture('1、没有对话记录\n2、左侧会话列表和输入框应该钉住', now), null)
  assert.equal(detectCapture('后端反馈有些记录没 time 字段，排查下原因', now), null)
  assert.equal(detectCapture('记录显示昨天有 3 个错误', now), null)
  assert.equal(detectCapture('明早查，后续每天早上查一次，结果通过‘备忘录’提醒我', now), null)
})

test('ignores long task prompts that mention 记录 or 变更记录', () => {
  const now = local(2026, 12, 8, 19, 0).getTime()
  const prompt = '你是代码项目的文档整理助手。项目根目录：/repo，文档在 docs/ 下。\n'
    + '第一步只做侦察，禁止修改文件：\n'
    + '1. 递归列出 docs/ 下所有文件并记录最后修改时间 10:00。\n'
    + '2. 变更记录（changelog / release notes）归入记录类。'
  assert.equal(detectCapture(prompt, now), null)
})

test('requires the trigger to open the message, after an optional lead-in', () => {
  const now = local(2026, 12, 8, 19, 0).getTime()
  const lead = detectCapture('对了，提醒我明天9点开会', now)
  assert.ok(lead)
  assert.equal(lead.kind, 'reminder')
  assert.equal(lead.text, '明天9点开会')
  const timeFirst = detectCapture('明天下午3点提醒我开会', now)
  assert.ok(timeFirst)
  assert.equal(timeFirst.kind, 'reminder')
  assert.equal(new Date(timeFirst.dueAt).getHours(), 15)
  assert.match(timeFirst.text, /开会/)
})

test('does not capture overlong auto memo bodies', () => {
  assert.equal(detectCapture(`帮我记一下：${'内容'.repeat(200)}`, Date.now()), null)
})

test('treats a reminder request without a time as a plain memo', () => {
  const captured = detectCapture('提醒我买牛奶', Date.now())
  assert.ok(captured)
  assert.equal(captured.kind, 'memo')
  assert.equal(captured.dueAt, null)
  assert.equal(captured.text, '买牛奶')
})

test('detects English reminders', () => {
  const captured = detectCapture('remind me to ping the vendor in 2 hours', Date.now())
  assert.ok(captured)
  assert.equal(captured.kind, 'reminder')
  assert.ok(captured.dueAt)
})

test('similarText folds case and punctuation', () => {
  assert.equal(similarText('周五前交排期', '周五前交排期。'), true)
  assert.equal(similarText('跟王总开会', '和王总开会'), false)
})

test('parses repeat phrases into a rule', () => {
  const now = local(2026, 12, 8, 10, 0).getTime()
  assert.deepEqual(parseWhen('每天9点', now).repeat, { unit: 'day', interval: 1 })
  assert.deepEqual(parseWhen('每周一上午10点', now).repeat, { unit: 'week', interval: 1 })
  assert.deepEqual(parseWhen('每两周开会', now).repeat, { unit: 'week', interval: 2 })
  assert.deepEqual(parseWhen('每月1号', now).repeat, { unit: 'month', interval: 1 })
  assert.equal(parseWhen('明天9点', now).repeat, null)
})

test('captures a repeating reminder from chat', () => {
  const now = local(2026, 12, 8, 10, 0).getTime()
  const captured = detectCapture('每天9点提醒我喝水', now)
  assert.ok(captured)
  assert.equal(captured.kind, 'reminder')
  assert.deepEqual(captured.repeat, { unit: 'day', interval: 1 })
  assert.ok(captured.dueAt)
})

test('monthly repeats clamp to the target month end', () => {
  const due = new Date(2026, 0, 31, 9, 0).toISOString()
  const next = new Date(nextOccurrence(due, { unit: 'month', interval: 1 }, new Date(2026, 0, 31, 10, 0).getTime()))
  assert.equal(next.getMonth(), 1)
  assert.equal(next.getDate(), 28)
})

test('yearly repeats clamp a leap day and keep the clock time', () => {
  const due = new Date(2028, 1, 29, 9, 30).toISOString()
  const next = new Date(nextOccurrence(due, { unit: 'year', interval: 1 }, new Date(2028, 2, 1).getTime()))
  assert.equal(next.getFullYear(), 2029)
  assert.equal(next.getMonth(), 1)
  assert.equal(next.getDate(), 28)
  assert.equal(next.getHours(), 9)
  assert.equal(next.getMinutes(), 30)
})

test('extracts inline tags', () => {
  assert.deepEqual(extractTags('开会 #Work #work #q3'), ['work', 'q3'])
  assert.deepEqual(extractTags('没有标签'), [])
})

test('a repeating reminder advances on ack instead of closing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memo-test-'))
  try {
    const now = Date.now()
    const store = new MemoStore(join(dir, 'memos.json'), {})
    const added = store.add({ text: '喝水', dueAt: new Date(now - 60_000).toISOString(), repeat: 'daily' }, now)
    assert.equal(store.snapshot(now).due.length, 1)
    assert.equal(store.ack([added.item.id], now), 1)
    const item = store.items.find(candidate => candidate.id === added.item.id)
    assert.equal(item.notifiedAt, null)
    assert.ok(Date.parse(item.dueAt) > now)
    assert.equal(store.snapshot(now).due.length, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an automatic capture is offered for undo, then removable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memo-test-'))
  try {
    const now = Date.now()
    const store = new MemoStore(join(dir, 'memos.json'), {})
    const added = store.add({ text: '买牛奶', source: 'auto' }, now)
    assert.equal(store.snapshot(now).capture.item.id, added.item.id)
    assert.equal(store.dismissCapture(now), true)
    assert.equal(store.snapshot(now).capture, null)

    const second = store.add({ text: '取快递', source: 'auto' }, now + 1)
    assert.equal(store.undoCapture(now + 2), true)
    assert.equal(store.items.some(item => item.id === second.item.id), false)
    assert.equal(store.snapshot(now + 2).capture, null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('two stores on one file do not lose writes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memo-test-'))
  try {
    const file = join(dir, 'memos.json')
    const first = new MemoStore(file, {})
    const second = new MemoStore(file, {})
    first.add({ text: '第一条' }, Date.now())
    second.add({ text: '第二条' }, Date.now())
    const reopened = new MemoStore(file, {})
    assert.equal(reopened.visibleItems().length, 2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('store round-trips, dedupes, acks, snoozes and removes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memo-test-'))
  const file = join(dir, 'memos.json')
  try {
    const now = Date.now()
    const store = new MemoStore(file, { dedupeMinutes: 10, snoozeMinutes: 5 })

    const first = store.add({ text: '跟王总确认预算', kind: 'memo', source: 'auto', sessionId: 's1' }, now)
    assert.equal(first.deduped, false)
    assert.equal(store.items.length, 1)

    const duplicate = store.add({ text: '跟王总确认预算。', dueAt: new Date(now + 3_600_000).toISOString(), source: 'tool' }, now + 60_000)
    assert.equal(duplicate.deduped, true)
    assert.equal(store.items.length, 1)
    assert.equal(duplicate.item.kind, 'reminder')
    assert.ok(duplicate.item.dueAt)

    const dueBefore = store.snapshot(now + 2 * 3_600_000).due
    assert.equal(dueBefore.length, 1)
    assert.equal(store.ack([duplicate.item.id], now + 2 * 3_600_000), 1)
    assert.equal(store.snapshot(now + 2 * 3_600_000).due.length, 0)

    store.snooze(duplicate.item.id, 5, now + 2 * 3_600_000)
    assert.equal(store.snapshot(now + 2 * 3_600_000 + 5 * 60_000).due.length, 1)

    const updated = store.update(duplicate.item.id, { text: '跟王总确认预算并抄送财务', done: true }, now + 3 * 3_600_000)
    assert.ok(updated)
    assert.equal(updated.done, true)
    assert.equal(store.snapshot(now + 3 * 3_600_000).due.length, 0)

    assert.equal(store.remove(duplicate.item.id, now + 4 * 3_600_000), true)
    assert.equal(store.visibleItems().length, 0)
    const trashed = store.snapshot(now + 4 * 3_600_000)
    assert.deepEqual(trashed.trash.map(item => item.id), [duplicate.item.id])
    assert.equal(trashed.counts.deleted, 1)
    assert.equal(store.restore(duplicate.item.id, now + 4 * 3_600_000 + 1_000), true)
    assert.equal(store.visibleItems().length, 1)
    assert.equal(store.snapshot(now + 4 * 3_600_000 + 1_000).trash.length, 0)
    assert.equal(store.remove(duplicate.item.id, now + 5 * 3_600_000), true)
    assert.equal(store.snapshot(now + 5 * 3_600_000 + 24 * 3_600_000 + 1).trash.length, 0, 'trash expires after 24h')

    const document = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(document.version, 2)
    assert.equal(Array.isArray(document.items), true)

    const reopened = new MemoStore(file, {})
    assert.equal(reopened.visibleItems().length, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('store rejects empty text and unknown ids', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memo-test-'))
  try {
    const store = new MemoStore(join(dir, 'memos.json'), {})
    assert.throws(() => store.add({ text: '   ' }, Date.now()), /text is required/)
    assert.equal(store.update('missing', { text: 'x' }, Date.now()), undefined)
    assert.equal(store.snooze('missing', 5, Date.now()), undefined)
    assert.equal(store.remove('missing', Date.now()), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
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
process.exitCode = failed === 0 ? 0 : 1
