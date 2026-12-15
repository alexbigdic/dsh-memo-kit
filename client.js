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
    /** Seed text handed to the manager page by the quick-add shortcut. */
    let quickAddSeed = ''

    function selectedText() {
      try {
        return String(window.getSelection?.() ?? '').trim().slice(0, 500)
      } catch {
        return ''
      }
    }

    function broadcastQuickAdd(seed) {
      quickAddSeed = seed
      try {
        window.dispatchEvent(new window.CustomEvent('dsh-memo:quick-add', { detail: { seed } }))
      } catch {
        /* the page also reads the seed on mount */
      }
    }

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
      pickDateTime: '选择日期与时间',
      timeLabel: '时间',
      hourLabel: '小时',
      minuteLabel: '分钟',
      prevMonth: '上个月',
      nextMonth: '下个月',
      today: '今天',
      now: '此刻',
      confirm: '完成',
      clearTime: '清除时间',
      add: '添加',
      refresh: '刷新',
      test: '测试提醒',
      filterOpen: '待办',
      filterDone: '已完成',
      filterAll: '全部',
      sectionReminders: '提醒',
      sectionMemos: '备忘',
      sectionDone: '已完成',
      sectionTrash: '回收站',
      deletedLabel: '已删除，24 小时后清除',
      restore: '恢复',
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
      searchPlaceholder: '搜索备忘或标签',
      repeatLabel: '重复',
      repeatNone: '不重复',
      repeatDaily: '每天',
      repeatWeekly: '每周',
      repeatMonthly: '每月',
      repeatYearly: '每年',
      repeatShort: '重复：{label}',
      tagsLabel: '标签',
      captureTitle: '已从对话记下',
      captureUndo: '撤销',
      captureDismiss: '关闭',
      exportData: '导出',
      importData: '导入',
      importDone: '已导入',
      importFailed: '导入失败：{message}',
      removed: '已删除',
      undoRemove: '撤销删除',
      restored: '已恢复',
      badgeDue: '{count} 条到期',
      badgeOpen: '{count} 条待办',
      quickAdd: '快速记一笔',
      groupOverdue: '已过期',
      groupToday: '今天',
      groupTomorrow: '明天',
      groupLater: '以后',
      groupNoTime: '无时间',
      snoozeOptionMin: '{minutes} 分钟',
      snoozeOptionHour: '{hours} 小时',
      snoozeOptionDay: '{days} 天',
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
      pickDateTime: 'Pick a date and time',
      timeLabel: 'Time',
      hourLabel: 'Hour',
      minuteLabel: 'Minute',
      prevMonth: 'Previous month',
      nextMonth: 'Next month',
      today: 'Today',
      now: 'Now',
      confirm: 'Done',
      clearTime: 'Clear time',
      add: 'Add',
      refresh: 'Refresh',
      test: 'Test reminder',
      filterOpen: 'Open',
      filterDone: 'Done',
      filterAll: 'All',
      sectionReminders: 'Reminders',
      sectionMemos: 'Memos',
      sectionDone: 'Done',
      sectionTrash: 'Trash',
      deletedLabel: 'Deleted, cleared after 24 hours',
      restore: 'Restore',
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
      searchPlaceholder: 'Search memos or tags',
      repeatLabel: 'Repeat',
      repeatNone: 'Does not repeat',
      repeatDaily: 'Daily',
      repeatWeekly: 'Weekly',
      repeatMonthly: 'Monthly',
      repeatYearly: 'Yearly',
      repeatShort: 'Repeats: {label}',
      tagsLabel: 'Tags',
      captureTitle: 'Captured from chat',
      captureUndo: 'Undo',
      captureDismiss: 'Dismiss',
      exportData: 'Export',
      importData: 'Import',
      importDone: 'Imported',
      importFailed: 'Import failed: {message}',
      removed: 'Deleted',
      undoRemove: 'Undo delete',
      restored: 'Restored',
      badgeDue: '{count} due',
      badgeOpen: '{count} open',
      quickAdd: 'Quick memo',
      groupOverdue: 'Overdue',
      groupToday: 'Today',
      groupTomorrow: 'Tomorrow',
      groupLater: 'Later',
      groupNoTime: 'No time',
      snoozeOptionMin: '{minutes} min',
      snoozeOptionHour: '{hours} h',
      snoozeOptionDay: '{days} d',
      footerHint: 'Reminders pop up only while the DSH page is open; missed ones reappear next time. Data stays on this machine.',
    }

    /* --------------------------------------------------------------- css -- */

    const CSS_CONTROLS = `
.dsh-memo-btn{height:32px;padding:0 13px;border-radius:9px;border:1px solid var(--dsw-alias-border-l1);background:linear-gradient(180deg,color-mix(in srgb,var(--dsw-alias-bg-layer-2) 60%,transparent),var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;font-weight:500;line-height:1;cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;justify-content:center;gap:6px;box-shadow:0 1px 2px color-mix(in srgb,var(--dsw-alias-label-primary) 7%,transparent);transition:background .16s,border-color .16s,box-shadow .16s,transform .08s}
.dsh-memo-btn:hover{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}
.dsh-memo-btn:active{transform:translateY(1px);box-shadow:none}
.dsh-memo-btn:disabled{opacity:.5;cursor:default;transform:none;box-shadow:none}
.dsh-memo-btn.primary{background:linear-gradient(180deg,color-mix(in srgb,var(--dsw-alias-brand-primary) 20%,transparent),color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent));border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 42%,transparent);color:var(--dsw-alias-brand-primary);font-weight:600;box-shadow:0 1px 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,transparent)}
.dsh-memo-btn.primary:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 24%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,transparent)}
.dsh-memo-btn.danger{color:var(--dsw-alias-state-error-primary)}
.dsh-memo-btn.danger:hover{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 40%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.dsh-memo-btn:focus-visible{outline:none;box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 26%,transparent)}
.dsh-memo-input{min-width:0;height:36px;padding:0 13px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1);background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 85%,transparent);color:inherit;font:inherit;font-size:13px;transition:border-color .16s,box-shadow .16s,background .16s}
.dsh-memo-input::placeholder{color:var(--dsw-alias-label-secondary);opacity:.8}
.dsh-memo-input:hover{border-color:var(--dsw-alias-border-l2)}
.dsh-memo-input:focus-visible{outline:none;border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,var(--dsw-alias-border-l1));box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,transparent);background:var(--dsw-alias-bg-layer-1)}
.dsh-memo-select{position:relative;display:flex;min-width:0}
.dsh-memo-select-trigger{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-width:118px;height:36px;padding:0 11px 0 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1);background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 85%,transparent);color:inherit;font:inherit;font-size:12.5px;cursor:pointer;transition:border-color .16s,box-shadow .16s,background .16s}
.dsh-memo-select-trigger:hover{border-color:var(--dsw-alias-border-l2)}
.dsh-memo-select[data-open] .dsh-memo-select-trigger{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,var(--dsw-alias-border-l1));box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 16%,transparent);background:var(--dsw-alias-bg-layer-1)}
.dsh-memo-select-trigger:focus-visible{outline:none;box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 22%,transparent)}
.dsh-memo-select-value{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-memo-select-value[data-placeholder]{color:var(--dsw-alias-label-secondary);opacity:.8}
.dsh-memo-select-arrow{flex:none;width:7px;height:7px;margin-top:-3px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(45deg);opacity:.55;transition:transform .16s,margin .16s,opacity .16s}
.dsh-memo-select[data-open] .dsh-memo-select-arrow{transform:rotate(-135deg);margin-top:2px;opacity:.9}
.dsh-memo-select-menu{position:absolute;z-index:50;top:calc(100% + 6px);left:0;min-width:100%;max-height:260px;overflow:auto;margin:0;padding:5px;list-style:none;border-radius:12px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-overlay);box-shadow:0 18px 44px color-mix(in srgb,var(--dsw-alias-label-primary) 18%,transparent),0 2px 8px color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent);animation:dsh-memo-pop .15s cubic-bezier(.2,.8,.3,1)}
.dsh-memo-select-option{display:flex;align-items:center;gap:8px;width:100%;padding:8px 10px;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:12.5px;text-align:left;cursor:pointer;transition:background .12s,color .12s}
.dsh-memo-select-option:hover,.dsh-memo-select-option[data-active]{background:var(--dsw-alias-bg-layer-2)}
.dsh-memo-select-option[aria-selected=true]{color:var(--dsw-alias-brand-primary);font-weight:600}
.dsh-memo-select-option[aria-selected=true]::after{content:'✓';margin-left:auto;font-size:11px}
.dsh-memo-select.compact .dsh-memo-select-trigger{height:32px;min-width:92px;border-radius:9px;padding:0 9px 0 10px}
.dsh-memo-select.compact .dsh-memo-select-menu{max-height:220px}
.dsh-memo-iconbtn{width:28px;height:28px;padding:0;border-radius:8px;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font-size:14px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:background .14s,color .14s,border-color .14s}
.dsh-memo-iconbtn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l1)}
.dsh-memo-iconbtn.danger:hover{color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 30%,transparent)}
.dsh-memo-iconbtn:focus-visible{outline:none;box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 22%,transparent)}
@keyframes dsh-memo-pop{from{opacity:0;transform:translateY(-4px) scale(.99)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.dsh-memo-btn,.dsh-memo-input,.dsh-memo-select-trigger,.dsh-memo-select-arrow,.dsh-memo-select-option,.dsh-memo-iconbtn{transition:none}.dsh-memo-select-menu{animation:none}}
`

    const CSS_POPUP = `${CSS_CONTROLS}
.dsh-memo-toasts{position:fixed;right:20px;bottom:88px;z-index:60;display:flex;flex-direction:column;gap:10px;width:min(370px,calc(100vw - 32px));pointer-events:none;box-sizing:border-box}
.dsh-memo-toasts *{box-sizing:border-box}
.dsh-memo-toast{pointer-events:auto;position:relative;overflow:hidden;border:1px solid var(--dsw-alias-border-l1);border-radius:14px;background:var(--dsw-alias-bg-overlay);box-shadow:0 18px 44px color-mix(in srgb,var(--dsw-alias-label-primary) 16%,transparent),0 2px 6px color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent);padding:14px 15px 13px;animation:dsh-memo-toast-in .2s cubic-bezier(.2,.8,.3,1)}
.dsh-memo-toast::before{content:'';position:absolute;inset:0 auto 0 0;width:3px;background:linear-gradient(180deg,var(--dsw-alias-state-warn-primary),color-mix(in srgb,var(--dsw-alias-state-warn-primary) 30%,transparent))}
.dsh-memo-toast.dsh-memo-capture::before{background:linear-gradient(180deg,var(--dsw-alias-brand-primary),color-mix(in srgb,var(--dsw-alias-brand-primary) 25%,transparent))}
.dsh-memo-toasthead{display:flex;align-items:center;gap:9px;color:var(--dsw-alias-state-warn-primary);font-size:12px;font-weight:600;letter-spacing:.02em}
.dsh-memo-toasthead>span:first-child{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:9px;background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent);font-size:13px}
.dsh-memo-capture .dsh-memo-toasthead{color:var(--dsw-alias-brand-primary)}
.dsh-memo-capture .dsh-memo-toasthead>span:first-child{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent)}
.dsh-memo-toasttext{margin:9px 0 0;font-size:13.5px;line-height:1.55;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;white-space:pre-wrap}
.dsh-memo-toasttime{margin:5px 0 0;font-size:11.5px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.dsh-memo-toastactions{display:flex;flex-wrap:wrap;gap:7px;margin-top:13px;justify-content:flex-end;align-items:center}
.dsh-memo-toastmore{pointer-events:none;text-align:right;font-size:11.5px;color:var(--dsw-alias-label-secondary);padding-right:4px}
@keyframes dsh-memo-toast-in{from{opacity:0;transform:translateY(8px) scale(.985)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.dsh-memo-toast{animation:none}}
`

    const CSS_PAGE = `${CSS_CONTROLS}
.dsh-memo-root{height:100%;min-height:0;display:flex;flex-direction:column;color:var(--dsw-alias-label-primary);font-size:13.5px;line-height:1.55}
.dsh-memo-root *{box-sizing:border-box}
.dsh-memo-scroll{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--dsw-alias-label-secondary) 35%,transparent) transparent}
.dsh-memo-scroll::-webkit-scrollbar{width:10px;height:10px}
.dsh-memo-scroll::-webkit-scrollbar-thumb{border:3px solid transparent;border-radius:999px;background-clip:content-box;background-color:color-mix(in srgb,var(--dsw-alias-label-secondary) 32%,transparent)}
.dsh-memo-scroll::-webkit-scrollbar-thumb:hover{background-color:color-mix(in srgb,var(--dsw-alias-label-secondary) 50%,transparent)}
.dsh-memo-inner{max-width:860px;margin:0 auto;padding:calc(26px + var(--dsh-frame-top-clearance,0px)) 26px 72px}
.dsh-memo-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:4px}
.dsh-memo-title{margin:0;font-size:26px;line-height:1.2;font-weight:650;letter-spacing:-.5px}
.dsh-memo-sub{margin:5px 0 0;color:var(--dsw-alias-label-secondary);font-size:12.5px;line-height:1.5}
.dsh-memo-headactions{display:flex;gap:7px;flex:none;flex-wrap:wrap;justify-content:flex-end}
.dsh-memo-composer{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:18px 0 8px;padding:10px;border:1px solid var(--dsw-alias-border-l1);border-radius:15px;background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 62%,transparent);box-shadow:0 1px 2px color-mix(in srgb,var(--dsw-alias-label-primary) 5%,transparent)}
.dsh-memo-composer .dsh-memo-input{flex:1 1 260px}
.dsh-memo-composer .dsh-memo-dt{flex:0 1 205px}
.dsh-memo-composer .dsh-memo-select{flex:0 0 auto}
.dsh-memo-notice{margin:2px 0 0;min-height:18px;font-size:12px;color:var(--dsw-alias-state-success-primary)}
.dsh-memo-notice[data-tone=error]{color:var(--dsw-alias-state-error-primary)}
.dsh-memo-toolbar{display:flex;align-items:center;gap:10px;margin:14px 0 4px;flex-wrap:wrap}
.dsh-memo-toolbar>.dsh-memo-input{flex:1 1 220px;max-width:320px;height:32px;border-radius:999px}
.dsh-memo-filters{display:flex;gap:2px;padding:3px;flex-wrap:wrap;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 70%,transparent)}
.dsh-memo-filter{height:26px;padding:0 11px;border-radius:999px;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer;transition:background .14s,color .14s,box-shadow .14s}
.dsh-memo-filter:hover{color:var(--dsw-alias-label-primary)}
.dsh-memo-filter[aria-pressed=true]{background:var(--dsw-alias-bg-overlay);border-color:var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary);box-shadow:0 1px 3px color-mix(in srgb,var(--dsw-alias-label-primary) 10%,transparent)}
.dsh-memo-filter:focus-visible{outline:none;box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 22%,transparent)}
.dsh-memo-total{margin-left:auto;color:var(--dsw-alias-label-secondary);font-size:12px;font-variant-numeric:tabular-nums}
.dsh-memo-section{margin-top:20px}
.dsh-memo-sectionhead{display:flex;align-items:baseline;gap:8px;margin:0 0 8px;font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--dsw-alias-label-secondary)}
.dsh-memo-count{font-weight:500;opacity:.8;letter-spacing:0;text-transform:none}
.dsh-memo-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.dsh-memo-row{display:flex;align-items:flex-start;gap:11px;padding:11px 13px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);transition:border-color .15s,box-shadow .15s,background .15s}
.dsh-memo-row:hover{border-color:var(--dsw-alias-border-l2);box-shadow:0 2px 10px color-mix(in srgb,var(--dsw-alias-label-primary) 7%,transparent)}
.dsh-memo-row[data-done]{opacity:.6;background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 65%,transparent)}
.dsh-memo-check{flex:none;width:19px;height:19px;margin-top:2px;padding:0;border-radius:50%;border:1.5px solid var(--dsw-alias-border-l2);background:transparent;color:transparent;font-size:11px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:background .15s,border-color .15s,transform .1s}
.dsh-memo-check:hover{border-color:var(--dsw-alias-brand-primary)}
.dsh-memo-check:active{transform:scale(.92)}
.dsh-memo-check[aria-checked=true]{background:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-bg-base)}
.dsh-memo-check:focus-visible{outline:none;box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 22%,transparent)}
.dsh-memo-body{flex:1;min-width:0}
.dsh-memo-text{overflow-wrap:anywhere;white-space:pre-wrap}
.dsh-memo-row[data-done] .dsh-memo-text{text-decoration:line-through;text-decoration-color:color-mix(in srgb,currentColor 45%,transparent)}
.dsh-memo-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;margin-top:5px;font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.dsh-memo-due{font-variant-numeric:tabular-nums}
.dsh-memo-due[data-tone=overdue]{color:var(--dsw-alias-state-error-primary);font-weight:600}
.dsh-memo-due[data-tone=soon]{color:var(--dsw-alias-state-warn-primary);font-weight:600}
.dsh-memo-tag{padding:1px 8px;border-radius:999px;border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 24%,transparent);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent);color:var(--dsw-alias-brand-primary);font:inherit;font-size:11px;cursor:pointer;transition:background .14s,border-color .14s}
.dsh-memo-tag:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 16%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 40%,transparent)}
.dsh-memo-actions{flex:none;display:flex;gap:2px;opacity:.5;transition:opacity .14s}
.dsh-memo-row:hover .dsh-memo-actions,.dsh-memo-row:focus-within .dsh-memo-actions{opacity:1}
.dsh-memo-empty{padding:28px 14px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:12.5px;border:1px dashed var(--dsw-alias-border-l1);border-radius:12px;background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 40%,transparent)}
.dsh-memo-editrow{display:flex;flex:1;min-width:0;flex-wrap:wrap;gap:8px;align-items:center}
.dsh-memo-editrow .dsh-memo-input{height:34px;flex:1 1 180px}
.dsh-memo-editrow .dsh-memo-dt{flex:1 1 190px}
.dsh-memo-editrow .dsh-memo-select{flex:0 1 130px}
.dsh-memo-footnote{margin:28px 0 0;color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:1.6}
.dsh-memo-dt{position:relative;display:flex;min-width:0}
.dsh-memo-dt-trigger{display:flex;align-items:center;gap:8px;width:100%;min-width:0;height:36px;padding:0 32px 0 11px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1);background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 85%,transparent);color:inherit;font:inherit;font-size:12.5px;cursor:pointer;transition:border-color .16s,box-shadow .16s,background .16s}
.dsh-memo-dt-trigger:hover{border-color:var(--dsw-alias-border-l2)}
.dsh-memo-dt[data-open] .dsh-memo-dt-trigger{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,var(--dsw-alias-border-l1));box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 16%,transparent);background:var(--dsw-alias-bg-layer-1)}
.dsh-memo-dt-trigger:focus-visible{outline:none;box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 22%,transparent)}
.dsh-memo-dt-glyph{flex:none;font-size:14px;opacity:.7;line-height:1}
.dsh-memo-dt-value{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left;font-variant-numeric:tabular-nums}
.dsh-memo-dt-value[data-empty]{color:var(--dsw-alias-label-secondary);opacity:.8}
.dsh-memo-dt-clear{position:absolute;right:7px;top:50%;transform:translateY(-50%);width:19px;height:19px;padding:0;border:0;border-radius:50%;background:transparent;display:inline-flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1;cursor:pointer;transition:background .14s,color .14s}
.dsh-memo-dt-clear:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dsh-memo-dt-clear:focus-visible{outline:none;box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-brand-primary) 30%,transparent)}
.dsh-memo-dt-pop{position:absolute;z-index:60;top:calc(100% + 6px);left:0;width:300px;padding:12px;border-radius:14px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-overlay);box-shadow:0 20px 48px color-mix(in srgb,var(--dsw-alias-label-primary) 20%,transparent),0 2px 8px color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent);animation:dsh-memo-pop .16s cubic-bezier(.2,.8,.3,1)}
.dsh-memo-dt-pophead{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:8px}
.dsh-memo-dt-month{font-weight:600;font-size:13px;letter-spacing:-.1px}
.dsh-memo-dt-week{display:grid;grid-template-columns:repeat(7,1fr);gap:2px;margin-bottom:4px}
.dsh-memo-dt-week span{text-align:center;font-size:10px;font-weight:600;letter-spacing:.03em;text-transform:uppercase;color:var(--dsw-alias-label-secondary);opacity:.85}
.dsh-memo-dt-grid{display:grid;grid-template-columns:repeat(7,1fr);gap:2px}
.dsh-memo-dt-day{height:33px;border:0;border-radius:9px;background:transparent;color:inherit;font:inherit;font-size:12px;font-variant-numeric:tabular-nums;cursor:pointer;transition:background .12s,color .12s,box-shadow .12s}
.dsh-memo-dt-day:hover{background:var(--dsw-alias-bg-layer-2)}
.dsh-memo-dt-day[data-outside]{opacity:.32}
.dsh-memo-dt-day[data-today]{box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l2);font-weight:600}
.dsh-memo-dt-day[data-selected]{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);font-weight:600;box-shadow:0 2px 6px color-mix(in srgb,var(--dsw-alias-brand-primary) 35%,transparent)}
.dsh-memo-dt-day[data-selected]:hover{background:var(--dsw-alias-brand-primary)}
.dsh-memo-dt-timerow{display:flex;align-items:center;gap:6px;margin-top:10px;padding-top:10px;border-top:1px solid var(--dsw-alias-border-l1)}
.dsh-memo-dt-timelabel{font-size:11px;color:var(--dsw-alias-label-secondary);margin-right:2px}
.dsh-memo-dt-timerow .dsh-memo-select{flex:0 0 70px}
.dsh-memo-dt-colon{opacity:.5;font-weight:600}
.dsh-memo-dt-foot{display:flex;justify-content:flex-end;gap:6px;margin-top:11px}
@media (max-width:640px){
  .dsh-memo-inner{padding-left:16px;padding-right:16px}
  .dsh-memo-head{flex-direction:column;align-items:stretch}
  .dsh-memo-headactions{justify-content:flex-start}
  .dsh-memo-composer .dsh-memo-dt,.dsh-memo-composer .dsh-memo-select{flex:1 1 100%}
  .dsh-memo-dt-pop{width:min(300px,calc(100vw - 40px))}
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
      const refresh = (wait = false) => {
        if (inflight !== null) return inflight
        const revision = snapshot.state?.revision
        const path = wait && Number.isInteger(revision) ? `state?after=${revision}&wait=1` : 'state'
        inflight = request(path)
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

    const REPEAT_KEYS = { day: 'repeatDaily', week: 'repeatWeekly', month: 'repeatMonthly', year: 'repeatYearly' }
    /** Preset select values, one per repeat unit. */
    const REPEAT_PRESETS = { day: 'daily', week: 'weekly', month: 'monthly', year: 'yearly' }

    /** Select value for a stored repeat rule; the preset keeps its unit. */
    function repeatPreset(repeat) {
      return repeat === null || typeof repeat !== 'object' ? 'none' : (REPEAT_PRESETS[repeat.unit] ?? 'none')
    }

    /** Repeat unit for a preset select value. */
    function presetUnit(preset) {
      return Object.keys(REPEAT_PRESETS).find(unit => REPEAT_PRESETS[unit] === preset) ?? null
    }

    function repeatLabel(repeat, t) {
      if (repeat === null || typeof repeat !== 'object') return ''
      const key = REPEAT_KEYS[repeat.unit]
      if (key === undefined) return ''
      const label = t(key)
      return repeat.interval > 1 ? `${label} ×${repeat.interval}` : label
    }

    function formatSpan(minutes, t) {
      if (minutes % 1440 === 0) return t('snoozeOptionDay', { days: String(minutes / 1440) })
      if (minutes % 60 === 0) return t('snoozeOptionHour', { hours: String(minutes / 60) })
      return t('snoozeOptionMin', { minutes: String(minutes) })
    }

    function dueBucket(item, nowMs) {
      if (typeof item.dueAt !== 'string' || item.dueAt === '') return 'none'
      const at = Date.parse(item.dueAt)
      if (!Number.isFinite(at)) return 'none'
      if (at <= nowMs) return 'overdue'
      const start = new Date(nowMs)
      start.setHours(0, 0, 0, 0)
      const tomorrow = new Date(start)
      tomorrow.setDate(tomorrow.getDate() + 1)
      const dayAfter = new Date(start)
      dayAfter.setDate(dayAfter.getDate() + 2)
      if (at < tomorrow.getTime()) return 'today'
      if (at < dayAfter.getTime()) return 'tomorrow'
      return 'later'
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

    const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

    /** Parse the `YYYY-MM-DDTHH:mm` value used by the custom picker. */
    function parseLocalInput(value) {
      const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(typeof value === 'string' ? value : '')
      if (match === null) return null
      const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), 0, 0)
      return Number.isNaN(date.getTime()) ? null : date
    }

    function localInputValue(date) {
      return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`
    }

    function startOfMonth(date) {
      return new Date(date.getFullYear(), date.getMonth(), 1)
    }

    function shiftMonth(date, delta) {
      return new Date(date.getFullYear(), date.getMonth() + delta, 1)
    }

    function monthText(date) {
      try {
        return date.toLocaleDateString(undefined, { year: 'numeric', month: 'long' })
      } catch {
        return `${date.getFullYear()} ${MONTH_NAMES[date.getMonth()]}`
      }
    }

    /** Weekday headers, Monday first. */
    function weekdayTexts() {
      return Array.from({ length: 7 }, (_, index) => {
        const day = new Date(2024, 0, 1 + index)
        try {
          return day.toLocaleDateString(undefined, { weekday: 'short' })
        } catch {
          return ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'][index]
        }
      })
    }

    /**
     * Styled listbox replacing the native select. Keyboard: arrows move,
     * Enter picks, Escape closes; the menu closes on outside pointer down.
     */
    function Select(props) {
      const { value, options, onChange, ariaLabel, className, placeholder, disabled, compact } = props
      const [open, setOpen] = React.useState(false)
      const [highlight, setHighlight] = React.useState(0)
      const rootRef = React.useRef(null)
      React.useEffect(() => {
        if (!open) return undefined
        const close = event => {
          const root = rootRef.current
          if (root !== null && typeof root.contains === 'function' && root.contains(event.target)) return
          setOpen(false)
        }
        document.addEventListener?.('mousedown', close)
        return () => document.removeEventListener?.('mousedown', close)
      }, [open])
      const currentIndex = options.findIndex(option => option.value === value)
      const current = currentIndex >= 0 ? options[currentIndex] : undefined
      const openMenu = () => {
        setHighlight(currentIndex >= 0 ? currentIndex : 0)
        setOpen(true)
      }
      const choose = option => {
        setOpen(false)
        if (option.value !== value) onChange(option.value)
      }
      const onKeyDown = event => {
        if (!open) {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            openMenu()
          }
          return
        }
        if (event.key === 'Escape') {
          event.preventDefault()
          setOpen(false)
        } else if (event.key === 'ArrowDown') {
          event.preventDefault()
          setHighlight((highlight + 1) % options.length)
        } else if (event.key === 'ArrowUp') {
          event.preventDefault()
          setHighlight((highlight - 1 + options.length) % options.length)
        } else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          const option = options[highlight]
          if (option !== undefined) choose(option)
        }
      }
      return h('div', {
        ref: rootRef,
        className: `dsh-memo-select${className === undefined ? '' : ` ${className}`}${compact ? ' compact' : ''}`,
        'data-open': open ? '' : undefined,
      },
      h('button', {
        type: 'button',
        className: 'dsh-memo-select-trigger',
        'aria-haspopup': 'listbox',
        'aria-expanded': open ? 'true' : 'false',
        'aria-label': ariaLabel,
        disabled,
        onClick: () => {
          if (open) setOpen(false)
          else openMenu()
        },
        onKeyDown,
      },
      h('span', { className: 'dsh-memo-select-value', 'data-placeholder': current === undefined ? '' : undefined },
        current === undefined ? (placeholder ?? '') : current.label),
      h('span', { className: 'dsh-memo-select-arrow', 'aria-hidden': 'true' })),
      open
        ? h('ul', { className: 'dsh-memo-select-menu', role: 'listbox', 'aria-label': ariaLabel },
          options.map((option, position) => h('li', { key: option.value, role: 'presentation' },
            h('button', {
              type: 'button',
              role: 'option',
              className: 'dsh-memo-select-option',
              'aria-selected': option.value === value ? 'true' : 'false',
              'data-active': position === highlight ? '' : undefined,
              onClick: () => choose(option),
              onMouseEnter: () => setHighlight(position),
            }, option.label))))
        : null)
    }

    /**
     * Styled date + time field replacing `input[type=datetime-local]`. Keeps the
     * same `YYYY-MM-DDTHH:mm` value contract; the popover has a month grid and
     * hour/minute listboxes.
     */
    function DateTimeField(props) {
      const { value, onChange, ariaLabel, className, t } = props
      const parsed = parseLocalInput(value)
      const [open, setOpen] = React.useState(false)
      const [view, setView] = React.useState(() => startOfMonth(parsed ?? new Date()))
      const rootRef = React.useRef(null)
      React.useEffect(() => {
        if (!open) return undefined
        const close = event => {
          const root = rootRef.current
          if (root !== null && typeof root.contains === 'function' && root.contains(event.target)) return
          setOpen(false)
        }
        document.addEventListener?.('mousedown', close)
        return () => document.removeEventListener?.('mousedown', close)
      }, [open])
      const base = parsed ?? new Date()
      const display = parsed === null
        ? ''
        : `${parsed.getFullYear()}-${pad2(parsed.getMonth() + 1)}-${pad2(parsed.getDate())} ${pad2(parsed.getHours())}:${pad2(parsed.getMinutes())}`
      const emit = date => onChange(localInputValue(date))
      const pickDay = day => {
        const next = new Date(day)
        next.setHours(base.getHours(), base.getMinutes(), 0, 0)
        emit(next)
        setView(startOfMonth(day))
      }
      const first = startOfMonth(view)
      const offset = (first.getDay() + 6) % 7
      const cells = Array.from({ length: 42 }, (_, index) => {
        const day = new Date(first.getFullYear(), first.getMonth(), 1 - offset + index)
        return { day, outside: day.getMonth() !== view.getMonth() }
      })
      const today = new Date()
      const hourOptions = Array.from({ length: 24 }, (_, hour) => ({ value: pad2(hour), label: pad2(hour) }))
      const minuteValues = [...new Set([...Array.from({ length: 12 }, (_, index) => index * 5), base.getMinutes()])].sort((left, right) => left - right)
      const minuteOptions = minuteValues.map(minute => ({ value: pad2(minute), label: pad2(minute) }))
      return h('div', {
        ref: rootRef,
        className: `dsh-memo-dt${className === undefined ? '' : ` ${className}`}`,
        'data-open': open ? '' : undefined,
      },
      h('button', {
        type: 'button',
        className: 'dsh-memo-dt-trigger',
        'aria-label': ariaLabel,
        'aria-haspopup': 'dialog',
        'aria-expanded': open ? 'true' : 'false',
        onClick: () => {
          if (!open) setView(startOfMonth(parsed ?? new Date()))
          setOpen(!open)
        },
        onKeyDown: event => {
          if (event.key === 'Escape') setOpen(false)
        },
      },
      h('span', { className: 'dsh-memo-dt-glyph', 'aria-hidden': 'true' }, '🗓'),
      h('span', { className: 'dsh-memo-dt-value', 'data-empty': parsed === null ? '' : undefined },
        parsed === null ? (t?.('pickDateTime') ?? '') : display)),
      parsed === null
        ? null
        : h('button', {
          type: 'button',
          className: 'dsh-memo-dt-clear',
          'aria-label': t?.('clearTime') ?? 'Clear',
          onClick: event => {
            event.stopPropagation()
            onChange('')
          },
        }, '×'),
      open
        ? h('div', { className: 'dsh-memo-dt-pop', role: 'dialog', 'aria-label': ariaLabel },
          h('div', { className: 'dsh-memo-dt-pophead' },
            h('button', {
              type: 'button',
              className: 'dsh-memo-iconbtn',
              'aria-label': t?.('prevMonth') ?? 'Previous month',
              onClick: () => setView(shiftMonth(view, -1)),
            }, '‹'),
            h('span', { className: 'dsh-memo-dt-month' }, monthText(view)),
            h('button', {
              type: 'button',
              className: 'dsh-memo-iconbtn',
              'aria-label': t?.('nextMonth') ?? 'Next month',
              onClick: () => setView(shiftMonth(view, 1)),
            }, '›')),
          h('div', { className: 'dsh-memo-dt-week' }, weekdayTexts().map((label, index) => h('span', { key: index }, label))),
          h('div', { className: 'dsh-memo-dt-grid' }, cells.map((cell, index) => h('button', {
            key: index,
            type: 'button',
            className: 'dsh-memo-dt-day',
            'data-outside': cell.outside ? '' : undefined,
            'data-today': sameDay(cell.day, today) ? '' : undefined,
            'data-selected': parsed !== null && sameDay(cell.day, parsed) ? '' : undefined,
            'aria-pressed': parsed !== null && sameDay(cell.day, parsed) ? 'true' : 'false',
            onClick: () => pickDay(cell.day),
          }, String(cell.day.getDate())))),
          h('div', { className: 'dsh-memo-dt-timerow' },
            h('span', { className: 'dsh-memo-dt-timelabel' }, t?.('timeLabel') ?? ''),
            h(Select, {
              value: pad2(base.getHours()),
              options: hourOptions,
              onChange: hour => {
                const next = new Date(base)
                next.setHours(Number(hour), base.getMinutes(), 0, 0)
                emit(next)
              },
              ariaLabel: t?.('hourLabel'),
              compact: true,
            }),
            h('span', { className: 'dsh-memo-dt-colon' }, ':'),
            h(Select, {
              value: pad2(base.getMinutes()),
              options: minuteOptions,
              onChange: minute => {
                const next = new Date(base)
                next.setHours(base.getHours(), Number(minute), 0, 0)
                emit(next)
              },
              ariaLabel: t?.('minuteLabel'),
              compact: true,
            })),
          h('div', { className: 'dsh-memo-dt-foot' },
            h('button', {
              type: 'button',
              className: 'dsh-memo-btn',
              onClick: () => {
                const now = new Date()
                now.setSeconds(0, 0)
                emit(now)
                setView(startOfMonth(now))
              },
            }, t?.('now')),
            h('button', {
              type: 'button',
              className: 'dsh-memo-btn',
              onClick: () => {
                onChange('')
                setOpen(false)
              },
            }, t?.('clearTime')),
            h('button', {
              type: 'button',
              className: 'dsh-memo-btn primary',
              onClick: () => setOpen(false),
            }, t?.('confirm'))))
        : null)
    }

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

    /** Inline sidebar badge: how many reminders are due right now. */
    function MemoBadge(props) {
      const snapshot = useSnapshot(props.view)
      const count = snapshot.state?.counts?.due ?? 0
      if (count === 0) return null
      return h('span', {
        className: 'dsh-memo-badge',
        title: translate('badgeDue', { count: String(count) }),
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          minWidth: '16px',
          height: '16px',
          padding: '0 4px',
          borderRadius: '999px',
          background: 'var(--dsw-alias-state-error-primary)',
          color: 'var(--dsw-alias-bg-base)',
          fontSize: '10px',
          fontWeight: 600,
          lineHeight: 1,
        },
      }, String(count))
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
      const capture = state?.capture ?? null
      const ids = due.map(item => item.id).join('|')
      const announced = React.useRef(new Set())
      React.useEffect(() => {
        for (const item of due) {
          if (announced.current.has(item.id)) continue
          announced.current.add(item.id)
          notifySystem(t('popupTitle'), item.text)
        }
      }, [ids])
      const snoozeMinutes = typeof state?.snoozeMinutes === 'number' ? state.snoozeMinutes : 10
      const snoozePresets = Array.isArray(state?.snoozePresets) && state.snoozePresets.length > 0
        ? state.snoozePresets
        : [snoozeMinutes]
      const firstDue = due[0]
      React.useEffect(() => {
        if (firstDue === undefined) return undefined
        const onKey = event => {
          const tag = event.target?.tagName
          if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return
          if (event.defaultPrevented) return
          if (event.key === 'Enter') {
            event.preventDefault()
            view.op({ op: 'ack', ids: [firstDue.id] }).catch(reportError)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            view.op({ op: 'snooze', id: firstDue.id, minutes: snoozePresets[0] }).catch(reportError)
          }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [firstDue?.id, snoozePresets.join(',')])
      if (due.length === 0 && capture === null) return null
      const visible = due.slice(0, MAX_POPUPS)
      const hidden = due.length - visible.length
      const captureCard = capture === null ? null : h('div', {
        className: 'dsh-memo-toast dsh-memo-capture',
        role: 'status',
      },
      h('div', { className: 'dsh-memo-toasthead' }, h('span', { 'aria-hidden': 'true' }, '📝'), h('span', null, t('captureTitle'))),
      h('p', { className: 'dsh-memo-toasttext' }, capture.item.text),
      h('div', { className: 'dsh-memo-toastactions' },
        h('button', {
          type: 'button',
          className: 'dsh-memo-btn primary',
          onClick: () => { view.op({ op: 'undoCapture' }).catch(reportError) },
        }, t('captureUndo')),
        h('button', {
          type: 'button',
          className: 'dsh-memo-btn',
          onClick: () => { view.op({ op: 'dismissCapture' }).catch(reportError) },
        }, t('captureDismiss'))))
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
          h(Select, {
            value: '',
            options: snoozePresets.map(minutes => ({ value: String(minutes), label: formatSpan(minutes, t) })),
            placeholder: '⏱',
            ariaLabel: t('snooze', { minutes: String(snoozeMinutes) }),
            compact: true,
            onChange: value => {
              const minutes = Number(value)
              if (Number.isFinite(minutes) && minutes > 0) {
                view.op({ op: 'snooze', id: item.id, minutes }).catch(reportError)
              }
            },
          }),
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
      return h('div', {
        className: 'dsh-memo-toasts',
        role: 'region',
        'aria-label': t('popupsLabel'),
        'aria-live': 'assertive',
      },
        h('style', null, CSS_POPUP),
        captureCard,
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
      const [draftRepeat, setDraftRepeat] = React.useState('none')
      const [query, setQuery] = React.useState('')
      const [tag, setTag] = React.useState('')
      const [editing, setEditing] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState(null)
      const [undo, setUndo] = React.useState(null)
      const noticeTimer = React.useRef(null)
      const composerRef = React.useRef(null)
      const importRef = React.useRef(null)

      React.useEffect(() => {
        const focusComposer = seed => {
          if (typeof seed === 'string' && seed !== '') setDraft(seed)
          composerRef.current?.focus?.()
        }
        if (quickAddSeed !== '') {
          focusComposer(quickAddSeed)
          quickAddSeed = ''
        }
        const onQuickAdd = event => {
          focusComposer(event?.detail?.seed ?? '')
          quickAddSeed = ''
        }
        window.addEventListener('dsh-memo:quick-add', onQuickAdd)
        return () => window.removeEventListener('dsh-memo:quick-add', onQuickAdd)
      }, [])

      React.useEffect(() => {
        const id = setInterval(() => view.tick(), 30_000)
        return () => clearInterval(id)
      }, [view])

      React.useEffect(() => {
        if (notice === null) return undefined
        if (noticeTimer.current !== null) clearTimeout(noticeTimer.current)
        noticeTimer.current = setTimeout(() => {
          setNotice(null)
          setUndo(null)
        }, undo === null ? 3200 : 8000)
        return () => {
          if (noticeTimer.current !== null) clearTimeout(noticeTimer.current)
        }
      }, [notice, undo])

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
        let dueAt = fromLocalInput(draftWhen)
        if (dueAt === null && draftRepeat !== 'none') {
          const next = new Date()
          next.setHours(9, 0, 0, 0)
          if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1)
          dueAt = next.toISOString()
        }
        perform(() => view.op({
          op: 'add',
          text,
          due_at: dueAt,
          kind: dueAt === null ? 'memo' : 'reminder',
          repeat: draftRepeat,
        }), t('noticeAdded'))
          .then(ok => {
            if (!ok) return
            setDraft('')
            setDraftWhen('')
            setDraftRepeat('none')
          })
      }

      const saveEdit = () => {
        if (editing === null || busy) return
        const text = String(editing.text ?? '').trim()
        if (text === '') return
        const dueAt = editing.when === '' ? null : fromLocalInput(editing.when)
        const repeatUnit = presetUnit(editing.repeat)
        const repeat = repeatUnit === null
          ? null
          : repeatUnit === editing.repeatUnit
            ? { unit: repeatUnit, interval: editing.repeatInterval }
            : { unit: repeatUnit, interval: 1 }
        perform(() => view.op({
          op: 'update',
          id: editing.id,
          text,
          due_at: dueAt,
          repeat,
        }), t('noticeUpdated'))
          .then(ok => { if (ok) setEditing(null) })
      }

      const removeItem = item => {
        if (busy) return
        view.op({ op: 'remove', id: item.id })
          .then(() => {
            setUndo({ id: item.id, text: item.text })
            setNotice({ tone: 'ok', text: t('removed') })
          })
          .catch(reportError)
      }

      const undoRemove = () => {
        if (undo === null || busy) return
        view.op({ op: 'restore', id: undo.id })
          .then(() => {
            setUndo(null)
            setNotice({ tone: 'ok', text: t('restored') })
          })
          .catch(reportError)
      }

      const restoreTrash = item => {
        if (busy) return
        view.op({ op: 'restore', id: item.id })
          .then(() => setNotice({ tone: 'ok', text: t('restored') }))
          .catch(reportError)
      }

      const importFile = event => {
        const file = event?.target?.files?.[0]
        if (file === undefined || typeof FileReader !== 'function') return
        const reader = new FileReader()
        reader.onload = () => {
          try {
            const data = JSON.parse(String(reader.result))
            perform(() => view.op({ op: 'import', data }), t('importDone')).catch(reportError)
          } catch (error) {
            setNotice({ tone: 'error', text: t('importFailed', { message: String(error?.message ?? error) }) })
          }
        }
        reader.readAsText(file)
      }

      const items = state === null ? [] : state.items
      const normalizedQuery = query.trim().toLowerCase()
      const tagsOf = item => (Array.isArray(item.tags) ? item.tags : [])
      const matches = item => (normalizedQuery === ''
        || item.text.toLowerCase().includes(normalizedQuery)
        || tagsOf(item).some(value => value.includes(normalizedQuery)))
        && (tag === '' || tagsOf(item).includes(tag))
      const open = items.filter(item => !item.done && matches(item))
      const reminders = open.filter(item => item.kind === 'reminder')
      const memos = open.filter(item => item.kind !== 'reminder')
      const done = items.filter(item => item.done)
      const trash = Array.isArray(state?.trash) ? state.trash : []
      const allTags = [...new Set(items.flatMap(tagsOf))].sort()
      const groups = [
        { key: 'overdue', title: t('groupOverdue'), list: reminders.filter(item => dueBucket(item, snapshot.now) === 'overdue') },
        { key: 'today', title: t('groupToday'), list: reminders.filter(item => dueBucket(item, snapshot.now) === 'today') },
        { key: 'tomorrow', title: t('groupTomorrow'), list: reminders.filter(item => dueBucket(item, snapshot.now) === 'tomorrow') },
        { key: 'later', title: t('groupLater'), list: reminders.filter(item => dueBucket(item, snapshot.now) === 'later') },
        { key: 'none', title: t('groupNoTime'), list: [...memos, ...reminders.filter(item => dueBucket(item, snapshot.now) === 'none')] },
      ]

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
              h(DateTimeField, {
                value: editing.when,
                onChange: when => setEditing({ ...editing, when }),
                ariaLabel: t('addWhen'),
                t,
              }),
              h(Select, {
                value: editing.repeat ?? 'none',
                options: repeatChoices(),
                onChange: value => setEditing({ ...editing, repeat: value }),
                ariaLabel: t('repeatLabel'),
                className: 'when',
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
              item.repeat != null
                ? h('span', null, t('repeatShort', { label: repeatLabel(item.repeat, t) }))
                : null,
              tagsOf(item).map(value => h('button', {
                key: value,
                type: 'button',
                className: 'dsh-memo-tag',
                onClick: () => setTag(tag === value ? '' : value),
              }, `#${value}`)),
              item.source === 'auto' ? h('span', null, t('sourceAuto')) : null)),
          h('div', { className: 'dsh-memo-actions' },
            h('button', {
              type: 'button',
              className: 'dsh-memo-iconbtn',
              title: t('edit'),
              'aria-label': t('edit'),
              onClick: () => setEditing({
                id: item.id,
                text: item.text,
                when: toLocalInput(item.dueAt),
                repeat: repeatPreset(item.repeat),
                repeatUnit: item.repeat?.unit ?? null,
                repeatInterval: item.repeat?.interval ?? 1,
              }),
            }, '✎'),
            h('button', {
              type: 'button',
              className: 'dsh-memo-iconbtn danger',
              title: t('remove'),
              'aria-label': t('remove'),
              onClick: () => removeItem(item),
            }, '×')))
      }

      const repeatChoices = () => ['none', 'daily', 'weekly', 'monthly', 'yearly'].map(value => ({
        value,
        label: value === 'none' ? t('repeatNone') : t(REPEAT_KEYS[presetUnit(value)]),
      }))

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

      const trashRow = item => h('li', { key: item.id, className: 'dsh-memo-row', 'data-done': '' },
        h('div', { className: 'dsh-memo-body' },
          h('div', { className: 'dsh-memo-text' }, item.text),
          h('div', { className: 'dsh-memo-meta' }, h('span', null, t('deletedLabel')))),
        h('div', { className: 'dsh-memo-actions' },
          h('button', {
            type: 'button',
            className: 'dsh-memo-btn',
            onClick: () => restoreTrash(item),
          }, t('restore'))))

      const trashSection = trash.length === 0
        ? null
        : h('section', { key: 'trash', className: 'dsh-memo-section' },
          h('div', { className: 'dsh-memo-sectionhead' },
            h('span', null, t('sectionTrash')),
            h('span', { className: 'dsh-memo-count' }, t('count', { count: String(trash.length) }))),
          h('ul', { className: 'dsh-memo-list' }, trash.map(trashRow)))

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
        body = groups
          .filter(group => group.list.length > 0)
          .map(group => section(group.key, group.title, group.list, t('emptyOpen')))
      }

      const filterButton = (id, label) => h('button', {
        type: 'button',
        className: 'dsh-memo-filter',
        'aria-pressed': filter === id ? 'true' : 'false',
        onClick: () => setFilter(id),
      }, label)

      return h('div', {
        className: 'dsh-memo-root',
        onKeyDown: event => {
          const tagName = event.target?.tagName
          if (event.key === '/' && tagName !== 'INPUT' && tagName !== 'TEXTAREA' && tagName !== 'SELECT') {
            event.preventDefault()
            composerRef.current?.focus?.()
          }
        },
      },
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
                h('a', {
                  className: 'dsh-memo-btn',
                  href: apiUrl('export'),
                  download: 'memos.json',
                  style: { display: 'inline-flex', alignItems: 'center', textDecoration: 'none' },
                }, t('exportData')),
                h('input', {
                  ref: importRef,
                  type: 'file',
                  accept: 'application/json',
                  style: { display: 'none' },
                  onChange: importFile,
                }),
                h('button', {
                  type: 'button',
                  className: 'dsh-memo-btn',
                  onClick: () => importRef.current?.click?.(),
                }, t('importData')),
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
              ref: composerRef,
              className: 'dsh-memo-input',
              placeholder: t('addPlaceholder'),
              'aria-label': t('addPlaceholder'),
              value: draft,
              onChange: event => setDraft(event.target.value),
              onKeyDown: event => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                  event.preventDefault()
                  add()
                }
              },
            }),
            h(DateTimeField, {
              value: draftWhen,
              onChange: setDraftWhen,
              ariaLabel: t('addWhen'),
              t,
            }),
            h(Select, {
              value: draftRepeat,
              options: repeatChoices(),
              onChange: setDraftRepeat,
              ariaLabel: t('repeatLabel'),
              className: 'when',
            }),
            h('button', {
              type: 'submit',
              className: 'dsh-memo-btn primary',
              disabled: busy || draft.trim() === '',
            }, t('add'))),
            h('p', { className: 'dsh-memo-notice', 'data-tone': notice?.tone ?? 'ok', role: 'status' },
              notice?.text ?? '',
              undo !== null
                ? h('button', { type: 'button', className: 'dsh-memo-btn', onClick: undoRemove }, t('undoRemove'))
                : null),
            h('div', { className: 'dsh-memo-toolbar' },
              h('div', { className: 'dsh-memo-filters', role: 'group' },
                filterButton('open', t('filterOpen')),
                filterButton('done', t('filterDone')),
                filterButton('all', t('filterAll'))),
              h('input', {
                className: 'dsh-memo-input',
                placeholder: t('searchPlaceholder'),
                'aria-label': t('searchPlaceholder'),
                value: query,
                onChange: event => setQuery(event.target.value),
                style: { flex: '1 1 200px', height: '28px' },
              }),
              h('span', { className: 'dsh-memo-total' }, state === null ? '' : t('count', { count: String(open.length) }))),
            allTags.length > 0
              ? h('div', { className: 'dsh-memo-filters', role: 'group', 'aria-label': t('tagsLabel') },
                allTags.map(value => h('button', {
                  key: value,
                  type: 'button',
                  className: 'dsh-memo-filter',
                  'aria-pressed': tag === value ? 'true' : 'false',
                  onClick: () => setTag(tag === value ? '' : value),
                }, `#${value}`)))
              : null,
            body,
            trashSection,
            h('p', { className: 'dsh-memo-footnote' }, t('footerHint')))))
    }

    /* --------------------------------------------------------------- app -- */

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'dsh-memo-kit: dictionaries')
      translate = ctx.locale.bind(NS)
      const view = createView()

      ctx.effect(() => {
        let stopped = false
        const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
        const loop = async () => {
          while (!stopped) {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
              await sleep(1000)
              continue
            }
            await view.refresh(true).catch(() => {})
            // A short pause keeps an instantly-answered poll from spinning.
            if (!stopped) await sleep(250)
          }
        }
        loop()
        return () => { stopped = true }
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

      ctx.effect(() => ctx.slots.inject('sidebar.panellist.trailing', () => ctx.slots.register({
        name: 'sidebar.panellist.trailing',
        id: 'memo',
        order: 30,
        inject: () => ({ view }),
      }, MemoBadge)), 'dsh-memo-kit: sidebar badge')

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

      ctx.inject(['shortcuts', 'layout'], (sub) => {
        sub.effect(() => sub.shortcuts.register({
          id: 'memo.quickAdd',
          label: () => translate('quickAdd'),
          aliases: ['memo', 'quick memo', '备忘', '快速备忘'],
          defaults: {
            'desktop:macos': { code: 'KeyM', modifiers: ['primary', 'shift'] },
            'desktop:windows': { code: 'KeyM', modifiers: ['primary', 'shift'] },
            'desktop:linux': { code: 'KeyM', modifiers: ['primary', 'shift'] },
            'web:macos': { code: 'KeyM', modifiers: ['primary', 'shift'] },
            'web:windows': { code: 'KeyM', modifiers: ['primary', 'shift'] },
            'web:linux': { code: 'KeyM', modifiers: ['primary', 'shift'] },
          },
          regions: ['page'],
          modals: [],
          resolve: () => ({
            status: 'handled',
            run: () => {
              sub.layout.selectPanel('memo')
              broadcastQuickAdd(selectedText())
            },
          }),
        }), 'dsh-memo-kit: quick add shortcut')
      })
    }

    return { inject: ['slots', 'locale'], apply }
  },
})
