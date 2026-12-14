# dsh-memo-kit

A durable memo list for DeepSeek Harness with reminders that pop up in the Web
GUI when they are due.

## What it does

- **Records from chat automatically (explicit requests only).** The Host captures
  a message only when it opens with a memo/reminder request (`提醒我…`,
  `帮我记一下…`, `记得…` with a time, `remind me…`, `don't forget…`), optionally
  after a short lead-in or a time phrase (`明天下午三点提醒我开会`). Keywords that
  merely appear inside a longer task prompt (for example `变更记录` or
  `结果通过备忘录提醒我`) are ignored, and the captured body is capped at 300
  characters. A time in the request (`明天下午三点`, `周五上午10点`, `30分钟后`,
  `2026-12-09 09:00`) becomes the reminder instant; without a time the item is a
  plain memo.
- **Reminders pop up.** While the GUI page is open, a reminder appears as a popup
  above every column once its instant has passed (**知道了 / 推迟 10 分钟 /
  完成**). Future reminders stay hidden until then; missed ones reappear the next
  time the page loads.
- **A manager page in the sidebar.** The `备忘录` entry opens the full list:
  add with an optional time, edit text or time, toggle completion, delete, filter
  open/done/all, and send a test reminder to confirm popups work.
- **Tools for the agent.** `memo_add`, `memo_list`, `memo_update`, and
  `memo_remove` read and write the same list, so the model can answer questions
  about pending items and update them.

## Where things live

- Records: `$DSH_HOME/memo/memos.json` (default `~/.dsh/memo/memos.json`), written
  atomically after every change. Nothing leaves the machine.
- Host API: `GET /memo/api/state` and `POST /memo/api/op` on the DSH Web server,
  behind the same authentication as the GUI.
- Client polls that API every 15 seconds while the page is visible, and on focus.

## Install

From a checkout of this directory:

```bash
dsh plugin install-bundle /path/to/dsh-memo-kit      # or: pnpm dsh plugin install-bundle …
```

The package declares `dsh.bundle`, so install enables it; reload the Web page once
so the browser loads the new client module.

## Configuration

The row accepts optional settings in `cordis.patch.yml`:

```yaml
- id: memo
  name: dsh-memo
  config:
    autoCapture: true        # capture memo/reminder intent from chat (default true)
    dataDir: /custom/dir     # store directory (default DSH_HOME/memo)
    maxText: 500             # longest stored text (default 500)
    retentionDays: 90        # drop completed items older than this (default 90)
    dedupeMinutes: 10        # merge a similar open item created this recently (default 10)
    snoozeMinutes: 10        # default Snooze delay (default 10)
```

## Limitations

- Reminders pop up only while the DSH Web GUI is open; there is no background
  scheduler or system tray integration.
- Chat capture is conservative: the trigger must open the message (after an
  optional lead-in/time phrase), incidental keywords in the middle or end of a
  message never capture, command lines and messages containing code fences are
  ignored, bodies over 300 characters are not auto-captured, and secrets are
  never stored. Use the `memo_add` tool for anything longer or more deliberate.
- Times are parsed in the Host's local time zone. A time that cannot be
  understood is left out; the item is still recorded as a memo.
