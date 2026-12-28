import { type Dispatch, type SetStateAction, useEffect, useRef } from "react"
import { toast } from "sonner"
import { runPermissionWaiting } from "../core/run/contracts.ts"
import { chooseWindowView } from "./agent-window/conversation/view-choice.ts"
import { type LiveNotice, runLiveNoticeOf, tellShell } from "./live-notify.ts"
import { NOTICE_HOLD_MS } from "./live-notify-app.ts"
import { answersInTerminal, permissionToastId, waitsNow } from "./permission-toasts.ts"
import type { RunWindow } from "./run-context.tsx"
import { permissionAttention } from "./run-context-helpers.ts"

function showPermissionToast(
  run: RunWindow,
  title: string,
  route: string,
  select: (id: string) => void,
): void {
  const terminalOnly = run.terminalPrompt === "permission"
  toast(title, {
    id: permissionToastId(run),
    description: terminalOnly
      ? "The agent is waiting. Open Terminal to allow or refuse the request."
      : "The agent is waiting. Allow or deny the request in Conversation.",
    duration: Infinity,
    action: {
      label: terminalOnly ? "Open Terminal" : "Open Conversation",
      onClick: () => {
        chooseWindowView(run.id, terminalOnly ? "terminal" : "conversation")
        select(run.id)
        window.location.hash = route
      },
    },
  })
}

function nextAttentionDeadline(runs: readonly RunWindow[], now: number): number | null {
  const deadlines = runs.flatMap((run) => {
    if (run.agent === "other" || !run.waitSince) return []
    if (run.status !== "running" && run.status !== "starting") return []
    const deadline = Date.parse(run.waitSince) + NOTICE_HOLD_MS
    return Number.isFinite(deadline) && deadline > now ? [deadline] : []
  })
  return deadlines.length > 0 ? Math.min(...deadlines) - now : null
}

function dismissResolvedPermissionToasts(
  runs: readonly RunWindow[],
  permissionToasts: Set<string>,
  now: number,
): void {
  const active = new Set(runs.filter(runPermissionWaiting).map(permissionToastId))
  waitsNow(active, now)
  for (const id of permissionToasts) {
    if (!active.has(id)) {
      toast.dismiss(id)
      permissionToasts.delete(id)
    }
  }
}

function collectRunNotices(opts: {
  runs: readonly RunWindow[]
  now: number
  closed: Set<string>
  noticesSeen: Set<string>
  permissionToasts: Set<string>
  select: (id: string) => void
}): LiveNotice[] {
  const out: LiveNotice[] = []
  for (const run of opts.runs) {
    const notice = runLiveNoticeOf(run, opts.now)
    if (!notice || opts.noticesSeen.has(notice.key) || answersInTerminal(run)) continue
    opts.noticesSeen.add(notice.key)
    if (runPermissionWaiting(run)) {
      opts.permissionToasts.add(permissionToastId(run))
      showPermissionToast(run, notice.title, notice.route, opts.select)
    }
    if (!opts.closed.has(`${run.id}:${run.generation}`)) opts.select(run.id)
    if (opts.noticesSeen.size > 512) {
      const oldest = opts.noticesSeen.values().next().value
      if (oldest) opts.noticesSeen.delete(oldest)
    }
    out.push(notice)
  }
  return out
}

export function useRunNotifications(
  runs: readonly RunWindow[],
  closed: Set<string>,
  select: (id: string) => void,
  setRuns: Dispatch<SetStateAction<RunWindow[]>>,
): void {
  const noticesSeen = useRef(new Set<string>())
  const permissionToasts = useRef(new Set<string>())
  useEffect(() => {
    const now = Date.now()
    const notices = collectRunNotices({
      runs,
      now,
      closed,
      noticesSeen: noticesSeen.current,
      permissionToasts: permissionToasts.current,
      select,
    })
    tellShell(notices)
    dismissResolvedPermissionToasts(runs, permissionToasts.current, now)
    const delay = nextAttentionDeadline(runs, now)
    if (delay === null) return
    const timer = setTimeout(
      () => setRuns((before) => before.map((run) => permissionAttention(run, Date.now()))),
      delay,
    )
    return () => clearTimeout(timer)
  }, [runs, closed, select, setRuns])
}
