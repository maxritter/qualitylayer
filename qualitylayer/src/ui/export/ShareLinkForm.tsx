// Share › Link before there is one: who can open it, what leaves and where it is kept.

import {
  ClockIcon,
  FileTextIcon,
  GlobeIcon,
  HistoryIcon,
  LinkIcon,
  LockIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { type ReactNode, useId } from "react"
import { Button } from "@/components/ui/button"
import { SHARE_PASSWORD_MAX, SHARE_PASSWORD_MIN } from "../../core/share/limits.ts"
import type { ShareState } from "../../core/share/types.ts"
import { Segmented } from "../Segmented.tsx"
import { commentsWords, holdsWords } from "../share-words.ts"
import { Hint } from "../sidebar/Hint.tsx"
import type { SharedLink } from "./use-share-link.ts"

const WHO = [
  { id: "anyone", label: "Anyone with the link", icon: <GlobeIcon aria-hidden="true" /> },
  { id: "password", label: "With password", icon: <LockIcon aria-hidden="true" /> },
] as const

type Choices = SharedLink["choices"]

function PasswordField({ choices, busy }: { choices: Choices; busy: boolean }) {
  const id = useId()
  return (
    <div className="q-share-field">
      <input
        type="text"
        aria-label="Password"
        aria-describedby={choices.short ? id : undefined}
        aria-invalid={choices.short}
        className="q-share-mono"
        value={choices.password}
        maxLength={SHARE_PASSWORD_MAX}
        disabled={busy}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => choices.setPassword(event.target.value)}
      />
      <Hint label="New password">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="New password"
          disabled={busy}
          onClick={choices.suggest}
        >
          <RefreshCwIcon aria-hidden="true" />
        </Button>
      </Hint>
      {choices.short ? (
        <p id={id} className="q-share-short">
          At least {SHARE_PASSWORD_MIN} characters
        </p>
      ) : null}
    </div>
  )
}

/** The open comments go along unless the person leaves them out. */
export function CommentsChoice({
  count,
  choices,
  busy = false,
}: {
  count: number
  choices: Choices
  busy?: boolean
}) {
  if (count === 0) return null
  return (
    <label className="q-share-check">
      <input
        type="checkbox"
        checked={choices.comments}
        disabled={busy}
        onChange={(event) => choices.setComments(event.target.checked)}
      />
      {commentsWords(count)}
    </label>
  )
}

function Holds({ state, unit }: { state: ShareState | null; unit: string }) {
  return (
    <p className="q-share-row" data-testid="share-holds">
      <FileTextIcon aria-hidden="true" />
      {state === null ? <span className="q-share-wait">Reading the page…</span> : null}
      {state === null ? null : <span>{holdsWords(state, unit)}</span>}
    </p>
  )
}

export function ShareLinkForm({
  shared,
  unit,
  held,
  children,
}: {
  shared: SharedLink
  unit: string
  held: boolean
  /** What stays here, beside what goes out. */
  children?: ReactNode
}) {
  const { choices, state, doing, problem, make } = shared
  const making = doing === "making"
  const unread = state === null && problem !== null
  const waits = doing !== null || choices.short
  return (
    <>
      <Segmented
        size="md"
        label="Who can open it"
        value={choices.locked ? "password" : "anyone"}
        options={WHO.map((option) => ({ ...option, disabled: making }))}
        onChange={(who) => choices.setLocked(who === "password")}
      />
      {choices.locked ? <PasswordField choices={choices} busy={making} /> : null}
      {unread ? null : <Holds state={state} unit={unit} />}
      {held ? (
        <p className="q-share-row" data-testid="share-held">
          <HistoryIcon aria-hidden="true" />
          <span>The newer version goes out, not the one you are reading</span>
        </p>
      ) : null}
      <CommentsChoice count={state?.contents.comments ?? 0} choices={choices} busy={making} />
      {children}
      <p className="q-share-row">
        <ClockIcon aria-hidden="true" />
        <span>Stored at ShipStatic for about 3 days</span>
      </p>
      {state?.warning ? (
        <p className="q-export-warning" role="status" data-testid="share-warning">
          <TriangleAlertIcon aria-hidden="true" />
          <span>{state.warning}</span>
        </p>
      ) : null}
      {problem ? (
        <p className="q-export-error" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="q-share-actions">
        {shared.renewing ? (
          <Button variant="outline" disabled={making} onClick={shared.keepLink}>
            Cancel
          </Button>
        ) : null}
        {unread ? (
          <Button className="q-export-go" variant="outline" onClick={shared.readAgain}>
            <RefreshCwIcon aria-hidden="true" />
            Try again
          </Button>
        ) : (
          <Button
            className="q-export-go"
            aria-disabled={waits}
            aria-busy={making}
            onClick={() => {
              if (!waits) void make()
            }}
          >
            <LinkIcon aria-hidden="true" />
            {making ? "Creating the link…" : "Create link"}
          </Button>
        )}
      </div>
    </>
  )
}
