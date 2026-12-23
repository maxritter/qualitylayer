import { ChevronDownIcon, ExternalLinkIcon, UploadIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { OutsideState } from "../../core/integrations/approval-app.ts"
import { PortableReviewDraft } from "./PortableReviewDraft.tsx"
import { ReviewProviderIcon } from "./ReviewProviderIcon.tsx"
import "./request-review.css"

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

export function PortableDraftControl({
  task,
  destination,
  disabled,
  sending,
  draft,
  onPrepare,
  onCloseDraft,
}: {
  task: string
  destination: NonNullable<OutsideState["destination"]>
  disabled: boolean
  sending: boolean
  draft: { title: string; body: string } | null
  onPrepare: () => void
  onCloseDraft: () => void
}) {
  return (
    <span className="q-ga" data-testid="request-review">
      <Button
        variant="outline"
        disabled={disabled || sending}
        onClick={onPrepare}
        data-testid="pull-request"
      >
        <ReviewProviderIcon provider={destination.provider} />
        Request review…
      </Button>
      {draft && (
        <PortableReviewDraft
          key={task}
          destination={destination}
          initialTitle={draft.title}
          initialBody={draft.body}
          onClose={onCloseDraft}
        />
      )}
    </span>
  )
}

export function GitHubPullRequestMenu({
  state,
  number,
  url,
  disabled,
  sending,
  onUpdate,
}: {
  state: OutsideState
  number: number
  url: string | undefined
  disabled: boolean
  sending: boolean
  onUpdate: () => void
}) {
  const stale = state.state === "stale"
  const suffix = stale ? "update" : "open"
  const ariaSuffix = stale ? "changed since the push" : "open"
  const label = sending ? "Pushing…" : `#${number} · ${suffix}`
  return (
    <span className="q-ga" data-testid="request-review" data-state={state.state}>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="outline"
              disabled={sending}
              aria-label={`Pull request #${number} on GitHub, ${ariaSuffix}`}
              title={url}
              data-testid="pull-request"
            />
          }
        >
          <ReviewProviderIcon provider="github" size={14} />
          {label}
          <ChevronDownIcon size={14} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionPadding={8} className="review-approval-menu">
          <DropdownMenuItem
            data-testid="request-review-open"
            onClick={() => window.open(url, "_blank", "noopener")}
          >
            <ExternalLinkIcon size={14} aria-hidden="true" />
            {`#${number} on GitHub`}
          </DropdownMenuItem>
          {stale ? (
            <DropdownMenuItem
              disabled={disabled}
              data-testid="pull-request-update"
              onClick={onUpdate}
            >
              <UploadIcon size={14} aria-hidden="true" />
              Push the update
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}
