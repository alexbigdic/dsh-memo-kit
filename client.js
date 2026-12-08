/**
 * dsh-memo-kit — Client half.
 *
 * Registers the sidebar entry, the memo manager page, and the reminder popup
 * layer. All state comes from the Host API (`/memo/api`); this module only
 * polls it, renders, and forwards user actions.
 */

window.__ModuleLoader__.load({
  id: 'dsh-memo-kit',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Poll interval while the page is visible. */
    const POLL_MS = 15_000
    /** Most popups shown at once; the rest are summarised. */
    const MAX_POPUPS = 4
    /** Namespace of this plugin's UI copy. */
    const NS = 'memo'

    /** Locale-bound translate function, replaced during apply. */
    let translate = (key) => key

    /* ------------------------------------------------------------ locale -- */

    const ZH = {
      panelLabel: '备忘录',
      pageTitle: '备忘录',
      pageSubtitle: '记录工作中的重要事件，到点自动弹窗提醒。',
      loading: '正在读取备忘录…',
      loadFailed: '读取失败：{message}',
      retry: '重试',
      addPlaceholder: '记下这件事，例如：周五前交下周排期',
      addWhen: '提醒时间（可选）',
      add: '添加',
      refresh: '刷新',
      test: '测试提醒',
      filterOpen: '待办',
      filterDone: '已完成',
      filterAll: '全部',
      sectionReminders: '提醒',
      sectionMemos: '备忘',
      sectionDone: '已完成',
      count: '{count} 条',
      emptyOpen: '还没有待办。输入一句话，或直接在对话里说“提醒我……”。',
      emptyDone: '还没有已完成的条目。',
      emptyAll: '备忘录还是空的。',
      kindReminder: '提醒',
      kindMemo: '备忘',
      sourceAuto: '来自对话',
      noTime: '未设时间',
      dueOverdue: '已到期 · {time}',
      dueToday: '今天 {time}',
      dueTomorrow: '明天 {time}',
      dueAt: '{time}',
      toggleDone: '切换完成状态',
      edit: '编辑',
      save: '保存',
      cancel: '取消',
      remove: '删除',
      ack: '知道了',
      snooze: '推迟 {minutes} 分钟',
      done: '完成',
      popupTitle: '备忘提醒',
      popupsLabel: '到期提醒',
      more: '另有 {count} 条待处理提醒',
      noticeAdded: '已添加',
      noticeUpdated: '已保存',
      noticeTest: '测试提醒已创建，应已弹窗',
      footerHint: '提醒只有在 DSH 页面打开时才会弹窗；错过会在下次打开时补弹。数据保存在本机。',
    }

    const EN = {
      panelLabel: 'Memos',
      pageTitle: 'Memos',
      pageSubtitle: 'Important work items, with reminders that pop up when due.',
      loading: 'Reading memos…',
      loadFailed: 'Could not read memos: {message}',
      retry: 'Retry',
      addPlaceholder: 'Write something down, e.g. send next week\'s plan by Friday',
      addWhen: 'Reminder time (optional)',
      add: 'Add',
      refresh: 'Refresh',
      test: 'Test reminder',
      filterOpen: 'Open',
      filterDone: 'Done',
      filterAll: 'All',
      sectionReminders: 'Reminders',
      sectionMemos: 'Memos',
      sectionDone: 'Done',
      count: '{count}',
      emptyOpen: 'Nothing open yet. Type a line above, or just say “remind me…” in chat.',
      emptyDone: 'Nothing completed yet.',
      emptyAll: 'Your memo list is empty.',
      kindReminder: 'Reminder',
      kindMemo: 'Memo',
      sourceAuto: 'From chat',
      noTime: 'No time',
      dueOverdue: 'Overdue · {time}',
      dueToday: 'Today {time}',
      dueTomorrow: 'Tomorrow {time}',
      dueAt: '{time}',
      toggleDone: 'Toggle done',
      edit: 'Edit',
      save: 'Save',
      cancel: 'Cancel',
      remove: 'Delete',
      ack: 'Got it',
      snooze: 'Snooze {minutes} min',
      done: 'Done',
      popupTitle: 'Memo reminder',
      popupsLabel: 'Due reminders',
      more: '{count} more reminders waiting',
      noticeAdded: 'Added',
      noticeUpdated: 'Saved',
      noticeTest: 'Test reminder created; it should pop up now',
      footerHint: 'Reminders pop up only while the DSH page is open; missed ones reappear next time. Data stays on this machine.',
    }

    /* --------------------------------------------------------------- css -- */

    const CSS_POPUP = `
.dsh-memo-toasts{position:fixed;right:20px;bottom:88px;z-index:60;display:flex;flex-direction:column;gap:10px;width:min(360px,calc(100vw - 32px));pointer-events:none;box-sizing:border-box}
.dsh-memo-toasts *{box-sizing:border-box}
.dsh-memo-toast{pointer-events:auto;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-overlay);box-shadow:0 12px 32px color-mix(in srgb,var(--dsw-alias-label-primary) 18%,transparent);padding:14px 14px 12px}
.dsh-memo-toasthead{display:flex;align-items:center;gap:8px;color:var(--dsw-alias-state-warn-primary);font-size:12px;font-weight:600;letter-spacing:.02em}
.dsh-memo-toasttext{margin:8px 0 0;font-size:13.5px;line-height:1.5;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;white-space:pre-wrap}
.dsh-memo-toasttime{margin:6px 0 0;font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.dsh-memo-toastactions{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px;justify-content:flex-end}
.dsh-memo-toastmore{pointer-events:none;text-align:right;font-size:11.5px;color:var(--dsw-alias-label-secondary);padding-right:2px}
.dsh-memo-btn{height:30px;padding:0 11px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;line-height:1;cursor:pointer;white-space:nowrap}
.dsh-memo-btn:hover{background:var(--dsw-alias-bg-layer-2)}
.dsh-memo-btn:disabled{opacity:.55;cursor:default}
.dsh-memo-btn.primary{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 16%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 42%,transparent);color:var(--dsw-alias-brand-primary);font-weight:600}
.dsh-memo-btn.danger{color:var(--dsw-alias-state-error-primary)}
.dsh-memo-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
`

    const CSS_PAGE = `
.dsh-memo-root{height:100%;min-height:0;display:flex;flex-direction:column;color:var(--dsw-alias-label-primary);font-size:13.5px;line-height:1.55}
.dsh-memo-root *{box-sizing:border-box}
.dsh-memo-scroll{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain}
.dsh-memo-inner{max-width:820px;margin:0 auto;padding:calc(24px + var(--dsh-frame-top-clearance,0px)) 24px 64px}
.dsh-memo-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:6px}
.dsh-memo-title{margin:0;font-size:24px;line-height:1.25;font-weight:600;letter-spacing:-.2px}
.dsh-memo-sub{margin:4px 0 0;color:var(--dsw-alias-label-secondary);font-size:12.5px;line-height:1.5}
.dsh-memo-headactions{display:flex;gap:8px;flex:none;flex-wrap:wrap;justify-content:flex-end}
.dsh-memo-composer{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:16px 0 6px}
.dsh-memo-input{min-width:0;flex:1 1 240px;height:34px;padding:0 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:inherit;font:inherit;font-size:13px}
.dsh-memo-input.when{flex:0 1 200px}
.dsh-memo-input::placeholder{color:var(--dsw-alias-label-secondary);opacity:.75}
.dsh-memo-input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dsh-memo-notice{margin:2px 0 0;min-height:18px;font-size:12px;color:var(--dsw-alias-state-success-primary)}
.dsh-memo-notice[data-tone=error]{color:var(--dsw-alias-state-error-primary)}
.dsh-memo-toolbar{display:flex;align-items:center;gap:10px;margin:14px 0 4px;flex-wrap:wrap}
.dsh-memo-filters{display:flex;gap:4px;flex-wrap:wrap}
.dsh-memo-filter{height:28px;padding:0 10px;border-radius:999px;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12.5px;cursor:pointer}
.dsh-memo-filter:hover{color:var(--dsw-alias-label-primary)}
.dsh-memo-filter[aria-pressed=true]{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary)}
.dsh-memo-filter:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dsh-memo-total{margin-left:auto;color:var(--dsw-alias-label-secondary);font-size:12px}
.dsh-memo-section{margin-top:18px}
.dsh-memo-sectionhead{display:flex;align-items:baseline;gap:8px;margin:0 0 8px;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.dsh-memo-count{font-weight:500;opacity:.8}
.dsh-memo-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.dsh-memo-row{display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}
.dsh-memo-row[data-done]{opacity:.62}
.dsh-memo-check{flex:none;width:18px;height:18px;margin-top:2px;padding:0;border-radius:50%;border:1.5px solid var(--dsw-alias-border-l2);background:transparent;color:transparent;font-size:11px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
.dsh-memo-check[aria-checked=true]{background:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-bg-base)}
.dsh-memo-check:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dsh-memo-body{flex:1;min-width:0}
.dsh-memo-text{overflow-wrap:anywhere;white-space:pre-wrap}
.dsh-memo-row[data-done] .dsh-memo-text{text-decoration:line-through;text-decoration-color:color-mix(in srgb,currentColor 45%,transparent)}
.dsh-memo-meta{display:flex;flex-wrap:wrap;gap:4px 10px;margin-top:4px;font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.dsh-memo-due[data-tone=overdue]{color:var(--dsw-alias-state-error-primary);font-weight:600}
.dsh-memo-due[data-tone=soon]{color:var(--dsw-alias-state-warn-primary)}
.dsh-memo-actions{flex:none;display:flex;gap:2px;opacity:.55}
.dsh-memo-row:hover .dsh-memo-actions,.dsh-memo-row:focus-within .dsh-memo-actions{opacity:1}
.dsh-memo-iconbtn{width:26px;height:26px;padding:0;border-radius:6px;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font-size:14px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
.dsh-memo-iconbtn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dsh-memo-iconbtn.danger:hover{color:var(--dsw-alias-state-error-primary)}
.dsh-memo-iconbtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dsh-memo-empty{padding:26px 12px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:12.5px;border:1px dashed var(--dsw-alias-border-l1);border-radius:10px}
.dsh-memo-editrow{display:flex;flex:1;min-width:0;flex-wrap:wrap;gap:8px;align-items:center}
.dsh-memo-editrow .dsh-memo-input{height:32px}
.dsh-memo-footnote{margin:28px 0 0;color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:1.6}
@media (max-width:640px){
  .dsh-memo-inner{padding-left:16px;padding-right:16px}
  .dsh-memo-head{flex-direction:column;align-items:stretch}
  .dsh-memo-headactions{justify-content:flex-start}
  .dsh-memo-input.when{flex:1 1 160px}
}
`

    /* --------------------------------------------------------------- api -- */

    function apiUrl(path) {
      const base = (typeof document !== 'undefined' && document.baseURI) || 'http://127.0.0.1/'
      return new URL(`memo/api/${path}`, base).href
    }

    async function request(path, payload) {
      const init = { credentials: 'same-origin', cache: 'no-store' }
      if (payload !== undefined) {
        init.method = 'POST'
        init.headers = { 'content-type': 'application/json' }
        init.body = JSON.stringify(payload)
      }
      const response = await fetch(apiUrl(path), init)
      let body = null
      try {
        body = await response.json()
      } catch {
        body = null
      }
      if (!response.ok || body === null || body.ok !== true) {
        throw new Error(body?.error?.message ?? `memo request failed (HTTP ${response.status})`)
      }
      return body.state
    }

    /** One polled snapshot plus the mutation actions every surface shares. */
    function createView() {
      let snapshot = { status: 'loading', state: null, error: null, now: Date.now() }
      const listeners = new Set()
      const publish = next => {
        snapshot = next
        for (const listener of [...listeners]) listener()
      }
      let inflight = null
      const refresh = () => {
        if (inflight !== null) return inflight
        inflight = request('state')
          .then(state => publish({ status: 'ready', state, error: null, now: Date.now() }))
          .catch(error => publish({
            status: snapshot.state === null ? 'error' : 'ready',
            state: snapshot.state,
            error: String(error?.message ?? error),
            now: Date.now(),
          }))
          .finally(() => { inflight = null })
        return inflight
      }
      const op = payload => request('op', payload).then(state => {
        publish({ status: 'ready', state, error: null, now: Date.now() })
        return state
      })
      const tick = () => {
        if (snapshot.state !== null) publish({ ...snapshot, now: Date.now() })
      }
      return {
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        get() {
          return snapshot
        },
        refresh,
        op,
        tick,
      }
    }

    /* ----------------------------------------------------------- helpers -- */

    function useSnapshot(view) {
      return React.useSyncExternalStore(view.subscribe, view.get, view.get)
    }

    const pad2 = value => String(value).padStart(2, '0')

    function toLocalInput(iso) {
      if (typeof iso !== 'string' || iso === '') return ''
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return ''
      return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`
    }

    function fromLocalInput(value) {
      if (typeof value !== 'string' || value === '') return null
      const date = new Date(value)
      return Number.isNaN(date.getTime()) ? null : date.toISOString()
    }

    function timeText(date) {
      try {
        return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
      } catch {
        return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
      }
    }

    function dateText(date) {
      try {
        return date.toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' })
      } catch {
        return `${date.getMonth() + 1}/${date.getDate()}`
      }
    }

    function sameDay(left, right) {
      return left.getFullYear() === right.getFullYear()
        && left.getMonth() === right.getMonth()
        && left.getDate() === right.getDate()
    }

    function dueTone(item, nowMs) {
      if (typeof item.dueAt !== 'string' || item.dueAt === '') return 'none'
      const diff = Date.parse(item.dueAt) - nowMs
      if (!Number.isFinite(diff)) return 'none'
      if (diff <= 0) return 'overdue'
      if (diff <= 3_600_000) return 'soon'
      return 'future'
    }

    function dueLabel(item, nowMs, t) {
      if (typeof item.dueAt !== 'string' || item.dueAt === '') return ''
      const due = new Date(item.dueAt)
      if (Number.isNaN(due.getTime())) return ''
      const now = new Date(nowMs)
      const tomorrow = new Date(now)
      tomorrow.setDate(tomorrow.getDate() + 1)
      const time = timeText(due)
      if (due.getTime() <= nowMs) return t('dueOverdue', { time: `${dateText(due)} ${time}` })
      if (sameDay(due, now)) return t('dueToday', { time })
      if (sameDay(due, tomorrow)) return t('dueTomorrow', { time })
      return t('dueAt', { time: `${dateText(due)} ${time}` })
    }

    function notifySystem(title, body) {
      if (typeof window === 'undefined' || typeof window.Notification !== 'function') return
      if (window.Notification.permission !== 'granted') return
      try {
        const notification = new window.Notification(title, { body, tag: 'dsh-memo-kit' })
        notification.onclick = () => {
          try { window.focus() } catch { /* focus is best effort */ }
        }
      } catch {
        /* notifications are optional */
      }
    }

    function reportError(error) {
      console.warn('[dsh-memo-kit]', error)
    }

    /* ------------------------------------------------------- components -- */

    /** Sidebar glyph: a note with a clock reading. */
    function MemoIcon(props) {
      const size = typeof props?.size === 'number' ? props.size : 16
      return h('svg', {
        viewBox: '0 0 36 36',
        width: size,
        height: size,
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
        style: { display: 'block' },
      },
      h('path', {
        d: 'M9.5 8.5a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3h-10a3 3 0 0 1-3-3z',
        stroke: 'currentColor',
        strokeWidth: 2,
      }),
      h('path', {
        d: 'M13 12.5h8M13 16.5h8',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
      }),
      h('circle', { cx: 25, cy: 25, r: 6.5, fill: 'var(--dsw-alias-bg-layer-1, #fff)' }),
      h('circle', { cx: 25, cy: 25, r: 6.5, stroke: 'currentColor', strokeWidth: 2 }),
      h('path', {
        d: 'M25 21.9v3.2l2 1.2',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }))
    }

    /** Reminder popups rendered above every column until acknowledged. */
    function MemoPopups(props) {
      const view = props.view
      const t = props.t ?? translate
      const snapshot = useSnapshot(view)
      const state = snapshot.state
      // A reminder enters the popup only once its due instant has passed; the
      // host list is an eligibility pool, not a time decision.
      const [clock, setClock] = React.useState(() => Date.now())
      React.useEffect(() => {
        const timer = setInterval(() => { setClock(Date.now()) }, 10_000)
        return () => { clearInterval(timer) }
      }, [])
      const due = state === null
        ? []
        : state.due.filter((item) => {
          const at = Date.parse(item.dueAt)
          return Number.isNaN(at) || at <= clock
        })
      const ids = due.map(item => item.id).join('|')
      const announced = React.useRef(new Set())
      React.useEffect(() => {
        for (const item of due) {
          if (announced.current.has(item.id)) continue
          announced.current.add(item.id)
          notifySystem(t('popupTitle'), item.text)
        }
      }, [ids])
      if (due.length === 0) return null
      const visible = due.slice(0, MAX_POPUPS)
      const hidden = due.length - visible.length
      const snoozeMinutes = typeof state?.snoozeMinutes === 'number' ? state.snoozeMinutes : 10
      const cards = visible.map(item => {
        const actions = h('div', { className: 'dsh-memo-toastactions' },
          h('button', {
            type: 'button',
            className: 'dsh-memo-btn primary',
            onClick: () => { view.op({ op: 'ack', ids: [item.id] }).catch(reportError) },
          }, t('ack')),
          h('button', {
            type: 'button',
            className: 'dsh-memo-btn',
            onClick: () => { view.op({ op: 'snooze', id: item.id, minutes: snoozeMinutes }).catch(reportError) },
          }, t('snooze', { minutes: String(snoozeMinutes) })),
          h('button', {
            type: 'button',
            className: 'dsh-memo-btn',
            onClick: () => { view.op({ op: 'toggle', id: item.id }).catch(reportError) },
          }, t('done')))
        return h('div', {
          key: item.id,
          className: 'dsh-memo-toast',
          role: 'alertdialog',
          'aria-label': `${t('popupTitle')}: ${item.text}`,
        },
        h('div', { className: 'dsh-memo-toasthead' }, h('span', { 'aria-hidden': 'true' }, '⏰'), h('span', null, t('popupTitle'))),
        h('p', { className: 'dsh-memo-toasttext' }, item.text),
        typeof item.dueAt === 'string' && item.dueAt !== ''
          ? h('p', { className: 'dsh-memo-toasttime' }, dueLabel(item, snapshot.now, t))
          : null,
        actions)
      })
      return h('div', { className: 'dsh-memo-toasts', role: 'region', 'aria-label': t('popupsLabel') },
        h('style', null, CSS_POPUP),
        cards,
        hidden > 0 ? h('div', { className: 'dsh-memo-toastmore' }, t('more', { count: String(hidden) })) : null)
    }

    /** The memo manager page registered as a global main panel. */
    function MemoPage(props) {
      const view = props.view
      const t = props.t ?? translate
      const snapshot = useSnapshot(view)
      const state = snapshot.state
      const [filter, setFilter] = React.useState('open')
      const [draft, setDraft] = React.useState('')
      const [draftWhen, setDraftWhen] = React.useState('')
      const [editing, setEditing] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState(null)
      const noticeTimer = React.useRef(null)

      React.useEffect(() => {
        const id = setInterval(() => view.tick(), 30_000)
        return () => clearInterval(id)
      }, [view])

      React.useEffect(() => {
        if (notice === null) return undefined
        if (noticeTimer.current !== null) clearTimeout(noticeTimer.current)
        noticeTimer.current = setTimeout(() => setNotice(null), 3200)
        return () => {
          if (noticeTimer.current !== null) clearTimeout(noticeTimer.current)
        }
      }, [notice])

      const perform = (action, okText) => {
        setBusy(true)
        return Promise.resolve()
          .then(action)
          .then(() => {
            if (okText !== undefined && okText !== '') {
              setNotice({ tone: 'ok', text: okText })
              return true
            }
            return true
          })
          .catch(error => {
            setNotice({ tone: 'error', text: String(error?.message ?? error) })
            return false
          })
          .finally(() => setBusy(false))
      }

      const add = () => {
        const text = draft.trim()
        if (text === '' || busy) return
        const dueAt = fromLocalInput(draftWhen)
        perform(() => view.op({ op: 'add', text, due_at: dueAt, kind: dueAt === null ? 'memo' : 'reminder' }), t('noticeAdded'))
          .then(ok => {
            if (!ok) return
            setDraft('')
            setDraftWhen('')
          })
      }

      const saveEdit = () => {
        if (editing === null || busy) return
        const text = String(editing.text ?? '').trim()
        if (text === '') return
        const dueAt = editing.when === '' ? null : fromLocalInput(editing.when)
        perform(() => view.op({ op: 'update', id: editing.id, text, due_at: dueAt }), t('noticeUpdated'))
          .then(ok => { if (ok) setEditing(null) })
      }

      const items = state === null ? [] : state.items
      const open = items.filter(item => !item.done)
      const reminders = open.filter(item => item.kind === 'reminder')
      const memos = open.filter(item => item.kind !== 'reminder')
      const done = items.filter(item => item.done)

      const row = item => {
        if (editing !== null && editing.id === item.id) {
          return h('li', { key: item.id, className: 'dsh-memo-row' },
            h('div', { className: 'dsh-memo-editrow' },
              h('input', {
                className: 'dsh-memo-input',
                value: editing.text,
                'aria-label': t('edit'),
                onChange: event => setEditing({ ...editing, text: event.target.value }),
                onKeyDown: event => {
                  if (event.key === 'Enter') saveEdit()
                  if (event.key === 'Escape') setEditing(null)
                },
              }),
              h('input', {
                className: 'dsh-memo-input when',
                type: 'datetime-local',
                value: editing.when,
                'aria-label': t('addWhen'),
                onChange: event => setEditing({ ...editing, when: event.target.value }),
              }),
              h('button', { type: 'button', className: 'dsh-memo-btn primary', onClick: saveEdit, disabled: busy }, t('save')),
              h('button', { type: 'button', className: 'dsh-memo-btn', onClick: () => setEditing(null) }, t('cancel'))))
        }
        const tone = dueTone(item, snapshot.now)
        return h('li', { key: item.id, className: 'dsh-memo-row', 'data-done': item.done ? '' : undefined },
          h('button', {
            type: 'button',
            className: 'dsh-memo-check',
            role: 'checkbox',
            'aria-checked': item.done ? 'true' : 'false',
            'aria-label': t('toggleDone'),
            onClick: () => { view.op({ op: 'toggle', id: item.id }).catch(reportError) },
          }, item.done ? '✓' : ''),
          h('div', { className: 'dsh-memo-body' },
            h('div', { className: 'dsh-memo-text' }, item.text),
            h('div', { className: 'dsh-memo-meta' },
              h('span', null, item.kind === 'reminder' ? t('kindReminder') : t('kindMemo')),
              item.kind === 'reminder'
                ? h('span', { className: 'dsh-memo-due', 'data-tone': tone }, dueLabel(item, snapshot.now, t) || t('noTime'))
                : null,
              item.source === 'auto' ? h('span', null, t('sourceAuto')) : null)),
          h('div', { className: 'dsh-memo-actions' },
            h('button', {
              type: 'button',
              className: 'dsh-memo-iconbtn',
              title: t('edit'),
              'aria-label': t('edit'),
              onClick: () => setEditing({ id: item.id, text: item.text, when: toLocalInput(item.dueAt) }),
            }, '✎'),
            h('button', {
              type: 'button',
              className: 'dsh-memo-iconbtn danger',
              title: t('remove'),
              'aria-label': t('remove'),
              onClick: () => {
                if (busy) return
                view.op({ op: 'remove', id: item.id }).catch(reportError)
              },
            }, '×')))
      }

      const section = (key, title, list, emptyText) => {
        if (list.length === 0) {
          return h('section', { key, className: 'dsh-memo-section' },
            h('div', { className: 'dsh-memo-sectionhead' }, h('span', null, title)),
            h('div', { className: 'dsh-memo-empty' }, emptyText))
        }
        return h('section', { key, className: 'dsh-memo-section' },
          h('div', { className: 'dsh-memo-sectionhead' },
            h('span', null, title),
            h('span', { className: 'dsh-memo-count' }, t('count', { count: String(list.length) }))),
          h('ul', { className: 'dsh-memo-list' }, list.map(row)))
      }

      let body
      if (state === null) {
        body = h('div', { className: 'dsh-memo-empty' }, snapshot.status === 'error'
          ? t('loadFailed', { message: snapshot.error ?? '' })
          : t('loading'))
      } else if (filter === 'done') {
        body = section('done', t('sectionDone'), done, t('emptyDone'))
      } else if (filter === 'all') {
        body = items.length === 0
          ? h('div', { className: 'dsh-memo-empty' }, t('emptyAll'))
          : section('all', t('filterAll'), items, t('emptyAll'))
      } else if (open.length === 0) {
        body = h('div', { className: 'dsh-memo-empty' }, t('emptyOpen'))
      } else {
        body = [
          reminders.length > 0 ? section('reminders', t('sectionReminders'), reminders, t('emptyOpen')) : null,
          memos.length > 0 ? section('memos', t('sectionMemos'), memos, t('emptyOpen')) : null,
        ]
      }

      const filterButton = (id, label) => h('button', {
        type: 'button',
        className: 'dsh-memo-filter',
        'aria-pressed': filter === id ? 'true' : 'false',
        onClick: () => setFilter(id),
      }, label)

      return h('div', { className: 'dsh-memo-root' },
        h('style', null, CSS_PAGE),
        h('div', { className: 'dsh-memo-scroll' },
          h('div', { className: 'dsh-memo-inner' },
            h('header', { className: 'dsh-memo-head' },
              h('div', null,
                h('h1', { className: 'dsh-memo-title' }, t('pageTitle')),
                h('p', { className: 'dsh-memo-sub' }, t('pageSubtitle'))),
              h('div', { className: 'dsh-memo-headactions' },
                h('button', {
                  type: 'button',
                  className: 'dsh-memo-btn',
                  onClick: () => { view.refresh().catch(reportError) },
                }, t('refresh')),
                h('button', {
                  type: 'button',
                  className: 'dsh-memo-btn',
                  onClick: () => { perform(() => view.op({ op: 'test' }), t('noticeTest')).catch(reportError) },
                  disabled: busy,
                }, t('test')))),
            h('form', {
              className: 'dsh-memo-composer',
              onSubmit: event => { event.preventDefault(); add() },
            },
            h('input', {
              className: 'dsh-memo-input',
              placeholder: t('addPlaceholder'),
              'aria-label': t('addPlaceholder'),
              value: draft,
              onChange: event => setDraft(event.target.value),
            }),
            h('input', {
              className: 'dsh-memo-input when',
              type: 'datetime-local',
              'aria-label': t('addWhen'),
              title: t('addWhen'),
              value: draftWhen,
              onChange: event => setDraftWhen(event.target.value),
            }),
            h('button', {
              type: 'submit',
              className: 'dsh-memo-btn primary',
              disabled: busy || draft.trim() === '',
            }, t('add'))),
            h('p', { className: 'dsh-memo-notice', 'data-tone': notice?.tone ?? 'ok', role: 'status' }, notice?.text ?? ''),
            h('div', { className: 'dsh-memo-toolbar' },
              h('div', { className: 'dsh-memo-filters', role: 'group' },
                filterButton('open', t('filterOpen')),
                filterButton('done', t('filterDone')),
                filterButton('all', t('filterAll'))),
              h('span', { className: 'dsh-memo-total' }, state === null ? '' : t('count', { count: String(open.length) }))),
            body,
            h('p', { className: 'dsh-memo-footnote' }, t('footerHint')))))
    }

    /* --------------------------------------------------------------- app -- */

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'dsh-memo-kit: dictionaries')
      translate = ctx.locale.bind(NS)
      const view = createView()

      ctx.effect(() => {
        const id = setInterval(() => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
          view.refresh()
        }, POLL_MS)
        return () => clearInterval(id)
      }, 'dsh-memo-kit: poll')

      ctx.effect(() => {
        const onVisible = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') view.refresh()
        }
        document.addEventListener('visibilitychange', onVisible)
        window.addEventListener('focus', onVisible)
        view.refresh()
        return () => {
          document.removeEventListener('visibilitychange', onVisible)
          window.removeEventListener('focus', onVisible)
        }
      }, 'dsh-memo-kit: focus refresh')

      ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: 'memo',
        order: 30,
        label: () => translate('panelLabel'),
        locale: NS,
      }, MemoIcon)), 'dsh-memo-kit: sidebar entry')

      ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: 'memo',
        locale: NS,
        inject: () => ({ view }),
      }, MemoPage)), 'dsh-memo-kit: manager page')

      ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'memo-popups',
        order: 90,
        locale: NS,
        inject: () => ({ view }),
      }, MemoPopups)), 'dsh-memo-kit: reminder popups')
    }

    return { inject: ['slots', 'locale'], apply }
  },
})
