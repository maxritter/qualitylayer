// Share › Link before there is one: who can open it, what leaves and where it is kept.

import {
  CalendarDaysIcon,
  CalendarRangeIcon,
  CircleCheckIcon,
  ClockIcon,
  FileMinusIcon,
  FileTextIcon,
  GlobeIcon,
  HistoryIcon,
  InfinityIcon,
  KeyRoundIcon,
  LinkIcon,
  LockIcon,
  RefreshCwIcon,
} from "lucide-react"
import { type ReactNode, type RefObject, useId, useLayoutEffect } from "react"
import { Button } from "@/components/ui/button"
import { SHARE_PASSWORD_MAX, SHARE_PASSWORD_MIN } from "../../core/share/limits.ts"
import type { ShareLink, ShareState } from "../../core/share/types.ts"
import { Segmented } from "../Segmented.tsx"
import { KEY_ROW, openSharing } from "../settings/sharing/open.ts"
import {
  endsWords,
  holdsWords,
  omittedWords,
  STILL_DELETING,
  stillWorksWords,
} from "../share-words.ts"
import { Hint } from "../sidebar/Hint.tsx"
import { KeyFound, useAskedFocus } from "./KeyFound.tsx"
import { CommentsStay, PreviewFailed } from "./PreviewFailed.tsx"
import { CommentsChoice } from "./ShareComments.tsx"
import type { Days } from "./share-choices.ts"
import type { CardLink } from "./use-share-link.ts"

const WHO = [
  { id: "anyone", label: "Anyone with the link", icon: <GlobeIcon aria-hidden="true" /> },
  { id: "password", label: "With password", icon: <LockIcon aria-hidden="true" /> },
] as const

const DAY_MS = 86_400_000
const LIVES = [
  { id: "1", label: "1 day", days: 1, icon: <ClockIcon aria-hidden="true" /> },
  { id: "7", label: "7 days", days: 7, icon: <CalendarDaysIcon aria-hidden="true" /> },
  { id: "30", label: "30 days", days: 30, icon: <CalendarRangeIcon aria-hidden="true" /> },
  { id: "null", label: "No end", days: null, icon: <InfinityIcon aria-hidden="true" /> },
] as const satisfies readonly { id: string; label: string; days: Days; icon: ReactNode }[]

type Choices = CardLink["choices"]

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

/** What the choice means; a page anyone can read for good is said in full. */
function livesWords({ days, locked }: Choices): string {
  if (days !== null) return `${endsWords(Date.now() + days * DAY_MS)}, in your ShipStatic account`
  return locked
    ? "Works until you delete it, in your ShipStatic account"
    : "Anyone with the link can read this until you delete it"
}

/** With the person's own key a link lives as long as they say; without one ShipStatic decides. */
function Lifetime({ choices, busy }: { choices: Choices; busy: boolean }) {
  const { days, setDays } = choices
  return (
    <>
      <div className="q-share-lives">
        <Segmented
          size="md"
          label="How long the link works"
          value={String(days)}
          options={LIVES.map(({ id, label, icon }) => ({
            ...{ id: id as string, label, icon },
            disabled: busy,
          }))}
          onChange={(next) => setDays(LIVES.find(({ id }) => id === next)?.days ?? null)}
        />
      </div>
      <p className="q-share-row" data-testid="share-ends">
        <ClockIcon aria-hidden="true" />
        <span>{livesWords(choices)}</span>
      </p>
    </>
  )
}

function WithoutKey() {
  return (
    <>
      <p className="q-share-row">
        <ClockIcon aria-hidden="true" />
        <span>Stored at ShipStatic for about 3 days</span>
      </p>
      <p className="q-share-row">
        <KeyRoundIcon aria-hidden="true" />
        <span>
          To delete links later,{" "}
          <button type="button" className="q-link" onClick={() => openSharing(KEY_ROW)}>
            add a free ShipStatic key
          </button>
        </span>
      </p>
    </>
  )
}

/** What becomes of the link there is once the new one is made. */
function OldLink({ old, choices, busy }: { old: ShareLink; choices: Choices; busy: boolean }) {
  const still = stillWorksWords(old.ends)
  if (!old.deletable)
    return (
      <p className="q-share-row">
        <HistoryIcon aria-hidden="true" />
        <span>The old link {still}</span>
      </p>
    )
  return (
    <label className="q-share-check">
      <input
        type="checkbox"
        checked={choices.dropOld}
        disabled={busy}
        onChange={(event) => choices.setDropOld(event.target.checked)}
      />
      <span>
        Delete the old link
        <small>
          {choices.dropOld ? "As soon as the new one is ready" : `Otherwise it ${still}`}
        </small>
      </span>
    </label>
  )
}

/** Links ShipStatic is deleting stay in sight until their address is closed. */
export function Going({ ids }: { ids: readonly string[] }) {
  return ids.map((id) => (
    <div key={id} className="q-share-going" data-testid="share-going">
      <span className="q-share-mono">{id}.shipstatic.com</span>
      <p className="q-share-row" role="status">
        <ClockIcon aria-hidden="true" />
        <span>{STILL_DELETING}</span>
      </p>
    </div>
  ))
}

function Deleted({ how }: { how: CardLink["deleted"] }) {
  if (how !== "gone") return null
  return (
    <p className="q-share-row" role="status">
      <CircleCheckIcon className="q-share-ok" aria-hidden="true" />
      <span>Deleted, the link no longer opens</span>
    </p>
  )
}

export function Holds({ state, unit = "page" }: { state: ShareState | null; unit?: string }) {
  return (
    <p className="q-share-row" data-testid="share-holds">
      <FileTextIcon aria-hidden="true" />
      {state === null ? <span className="q-share-wait">Reading the page…</span> : null}
      {state === null ? null : <span>{holdsWords(state, unit)}</span>}
    </p>
  )
}

/** What the page has beside it and does not take along. */
export function NotIncluded({ state }: { state: ShareState | null }) {
  const omitted = state?.omitted ?? []
  const words = omittedWords(omitted)
  if (words === null) return null
  return (
    <p className="q-share-row" data-testid="share-omitted">
      <FileMinusIcon aria-hidden="true" />
      <span title={omitted.join("\n")}>{words}</span>
    </p>
  )
}

/** Create link, with Cancel beside it while another link is there. */
function FormActions({
  shared,
  go,
}: {
  shared: CardLink
  go: RefObject<HTMLButtonElement | null>
}) {
  const { choices, doing, make } = shared
  const making = doing === "making"
  const waits = doing !== null || choices.short || !shared.ready
  // The form takes the place of a link that was just deleted, and the focus with it.
  const deleted = shared.deleted !== null
  useLayoutEffect(() => {
    if (deleted) go.current?.focus()
  }, [deleted, go])
  return (
    <div className="q-share-actions">
      {shared.renewing ? (
        <Button variant="outline" disabled={making} onClick={shared.keepLink}>
          Cancel
        </Button>
      ) : null}
      <Button
        ref={go}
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
    </div>
  )
}

/** Who can open it and, with a key, for how long. */
function Access({ shared, making }: { shared: CardLink; making: boolean }) {
  const { choices, state } = shared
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
      {state?.key ? <Lifetime choices={choices} busy={making} /> : null}
    </>
  )
}

/** Making it, or what stopped it. */
function FormEnd({ shared }: { shared: CardLink }) {
  const { found, problem } = shared
  const { back, go } = useAskedFocus(found !== null || shared.asks)
  if (found !== null)
    return (
      <KeyFound
        found={found}
        done="shared"
        backRef={back}
        onBack={shared.hush}
        onAnyway={(confirm) => void shared.make(confirm)}
      />
    )
  if (shared.asks) return <PreviewFailed shared={shared} backRef={back} />
  return (
    <>
      {problem ? (
        <p className="q-export-error" role="alert">
          {problem}
        </p>
      ) : null}
      <FormActions shared={shared} go={go} />
    </>
  )
}

export function ShareLinkForm({
  shared,
  unit,
  held,
  children,
}: {
  shared: CardLink
  unit: string
  held: boolean
  /** What stays here, beside what goes out. */
  children?: ReactNode
}) {
  const { choices, state, preview, doing, unread, old } = shared
  const making = doing === "making"
  return (
    <>
      <Going ids={shared.going} />
      <Deleted how={shared.deleted} />
      <Access shared={shared} making={making} />
      {unread === null ? <Holds state={preview} unit={unit} /> : null}
      <NotIncluded state={preview} />
      {held ? (
        <p className="q-share-row" data-testid="share-held">
          <HistoryIcon aria-hidden="true" />
          <span>The newer version goes out, not the one you are reading</span>
        </p>
      ) : null}
      <CommentsChoice
        state={preview}
        choices={choices}
        busy={making}
        changed={shared.changedComments}
      />
      <CommentsStay shared={shared} />
      {children}
      {state?.key === false ? <WithoutKey /> : null}
      {old ? <OldLink old={old} choices={choices} busy={making} /> : null}
      <FormEnd shared={shared} />
    </>
  )
}
