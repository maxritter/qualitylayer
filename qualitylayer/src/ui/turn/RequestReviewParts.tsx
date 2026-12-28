import { toast } from "sonner"
import type { OutsideState } from "../../core/integrations/approval-app.ts"

/** A refusal's words and its first fix, as the toast says them. */
class Refusal extends Error {
  constructor(
    message: string,
    readonly fix: string | undefined,
  ) {
    super(message)
  }
}

async function answer(response: Response): Promise<OutsideState> {
  if (response.status === 403)
    throw new Refusal("This browser may only watch the App.", "open it with qualitylayer app")
  const payload = (await response.json().catch(() => ({}))) as OutsideState & {
    ok?: boolean
    error?: { message?: string; missing?: { what?: string; move?: string }[] }
  }
  if (!response.ok || payload.ok !== true)
    throw new Refusal(
      payload.error?.message ?? "The App could not reach its server.",
      payload.error?.missing?.find((m) => m.move !== undefined)?.move,
    )
  return payload
}

export const outsideApi = {
  read: (task: string) =>
    fetch(`/api/tasks/${encodeURIComponent(task)}/outside-approval`).then(answer),
  /** `shown` is what the click was given for: the change goes out only as it was shown. */
  send: (task: string, shown?: OutsideState["send"]) =>
    fetch(`/api/tasks/${encodeURIComponent(task)}/outside-approval`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(shown ? { head: shown.head, to: shown.to } : {}),
    }).then(answer),
}

function pendingTab(): { go: (url: string) => void; drop: () => void } {
  const tab = window.open("", "_blank")
  if (tab !== null) tab.opener = null
  return {
    go: (url) => {
      if (tab === null || tab.closed) window.open(url, "_blank", "noopener")
      else tab.location.href = url
    },
    drop: () => tab?.close(),
  }
}

export async function pushOutsideApproval({
  task,
  withTab,
  state,
  onState,
  onPrepareDraft,
}: {
  task: string
  withTab: boolean
  state: OutsideState
  onState: (next: OutsideState) => void
  onPrepareDraft: () => void
}): Promise<void> {
  const tab = withTab ? pendingTab() : { go: () => undefined, drop: () => undefined }
  try {
    const next = await outsideApi.send(task, state.send)
    onState(next)
    if (next.open) tab.go(next.open)
    else tab.drop()
    toast.success(
      next.sent?.number !== undefined
        ? `Pushed · #${next.sent.number} follows on GitHub`
        : "Pushed · create the pull request on GitHub",
      next.open
        ? {
            action: {
              label: "Open",
              onClick: () => window.open(next.open, "_blank", "noopener"),
            },
          }
        : {},
    )
  } catch (cause) {
    tab.drop()
    const fix = (cause as { fix?: unknown } | null)?.fix
    const said = typeof fix === "string" && fix !== "" ? ` Fix: ${fix}` : ""
    toast.error("Not pushed", {
      description: `${cause instanceof Error ? cause.message : String(cause)}${said}`,
      ...(state.destination && state.sent?.number === undefined
        ? { action: { label: "Copy a draft", onClick: onPrepareDraft } }
        : {}),
    })
  }
}
