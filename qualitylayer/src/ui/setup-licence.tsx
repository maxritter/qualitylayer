import { CheckIcon, CircleAlertIcon, KeyRoundIcon } from "lucide-react"
import { type ReactNode, useId, useState } from "react"
import type { SetupState } from "./api.ts"
import { planLine } from "./licence-words.ts"
import { Mark, WithCode } from "./setup-parts.tsx"

const licenceSays = (state: SetupState["licence"]): string =>
  `${planLine(state)}${state.email !== "" ? ` · ${state.email}` : ""}`

/** A paid licence that is active: one quiet line with a small check. */
export function DoneStrip({ licence }: { licence: SetupState["licence"] }) {
  return (
    <div className="q-onb-done" data-testid="setup-done">
      <span data-testid="licence-step">
        <CheckIcon className="size-3.5" aria-label="Done" />
        <b>{planLine(licence)}</b> {licence.email}
      </span>
    </div>
  )
}

/** The licence row while setup cannot be read: it takes a key, and starts no trial. */
export const UNREAD_LICENCE: SetupState["licence"] = {
  state: "validation_required",
  tier: null,
  email: "",
  expires: null,
  daysLeft: null,
  portal: "",
  buy: "",
}

/** The words the licence server's absence ends on: "try again" becomes the action itself. */
const TRY_AGAIN = /try again\.$/

function LicenceError({
  id,
  error,
  onRetry,
  checks,
}: {
  id: string
  error: string
  onRetry: (() => void) | null
  /** Asking again is the way on here, so it is offered whatever the words end on. */
  checks: boolean
}) {
  const retry = onRetry !== null && TRY_AGAIN.test(error)
  return (
    <p role="alert" id={id} className="q-onb-err">
      <CircleAlertIcon className="size-3.5" aria-hidden="true" />
      <span>
        <WithCode text={retry ? error.replace(TRY_AGAIN, "") : error} />
        {retry ? (
          <>
            <button type="button" className="q-link" onClick={onRetry}>
              try again
            </button>
            .
          </>
        ) : checks && onRetry !== null ? (
          <>
            {" "}
            <button type="button" className="q-link" onClick={onRetry}>
              Try again
            </button>
          </>
        ) : null}
      </span>
    </p>
  )
}

/** The key, as the path field reads: a key icon, the mono value, and Activate inside the frame. */
function KeyField({
  disabled,
  error,
  onActivate,
  extra,
  checks = false,
}: {
  disabled: boolean
  error: string | null
  onActivate: (key: string) => void
  /** Asking without a key means something: the licence of this computer is checked again. */
  checks?: boolean
  extra?: ReactNode
}) {
  const [key, setKey] = useState("")
  const problem = useId()
  const typed = key.trim() !== ""
  return (
    <div className="d">
      <form
        className="q-onb-keyfield"
        onSubmit={(event) => {
          event.preventDefault()
          if (typed && !disabled) onActivate(key)
        }}
      >
        <KeyRoundIcon className="size-3.5" aria-hidden="true" />
        <input
          aria-label="Licence key"
          placeholder="Licence key"
          spellCheck={false}
          autoComplete="off"
          value={key}
          aria-invalid={(error !== null && typed) || undefined}
          aria-describedby={error !== null ? problem : undefined}
          onChange={(event) => setKey(event.target.value)}
          // Not disabled: the field keeps the focus while the key is checked.
          readOnly={disabled}
        />
        <button type="submit" className="q-btn sm" disabled={disabled || !typed}>
          Activate
        </button>
      </form>
      {extra}
      {error !== null ? (
        <LicenceError
          id={problem}
          error={error}
          checks={checks}
          onRetry={(typed || checks) && !disabled ? () => onActivate(key) : null}
        />
      ) : null}
    </div>
  )
}

const STANDING: Partial<Record<SetupState["licence"]["state"], string>> = {
  trial_expired: "Trial ended",
  validation_required: "Not checked yet",
}

/** Where the licence stands, at the row's right end; a trial also offers the key field. */
function LicenceStanding({
  state,
  onKeying,
}: {
  state: SetupState["licence"]
  onKeying: () => void
}) {
  if (state.state !== "active") return STANDING[state.state] ?? "Needed"
  if (state.tier !== "trial") return licenceSays(state)
  return (
    <>
      {planLine(state)}
      <span className="q-onb-act">
        {" · "}
        <button type="button" className="q-link" onClick={onKeying}>
          I have a licence key
        </button>
      </span>
    </>
  )
}

/** The way on without a key: start a trial, or check the licence of this computer again. */
function WithoutKey({
  state,
  disabled,
  checks,
  onAsk,
}: {
  state: SetupState["licence"]["state"]
  disabled: boolean
  checks: boolean
  onAsk: () => void
}) {
  const missing = state === "missing"
  if (!missing && !(state === "validation_required" && checks)) return null
  return (
    <p className="q-onb-trial">
      {missing ? "No key yet?" : "Your licence couldn’t be checked yet."}{" "}
      <button type="button" className="q-link" disabled={disabled} onClick={onAsk}>
        {missing ? "Start a trial" : "Check again"}
      </button>
    </p>
  )
}

export function Licence({
  state,
  disabled,
  error,
  onActivate,
  retry = true,
}: {
  state: SetupState["licence"]
  disabled: boolean
  error: string | null
  onActivate: (key: string) => void
  /** Whether the row may check the licence again on its own (not while setup itself is unread). */
  retry?: boolean
}) {
  const [keying, setKeying] = useState(false)
  const toggleKeying = () => setKeying((on) => !on)
  const active = state.state === "active"
  const ended = state.state === "trial_expired"
  const showKey = keying || (!active && !ended) || (active && error !== null)
  return (
    <div className="q-onb-st" data-testid="licence-step">
      <Mark state={active ? "ok" : "you"} />
      <span className="t">Licence</span>
      <span className="r">
        <LicenceStanding state={state} onKeying={toggleKeying} />
      </span>
      {ended ? (
        <div className="d">
          Your tasks and plans are kept. Choose a plan, or{" "}
          <button type="button" className="q-link" onClick={toggleKeying}>
            enter a licence key
          </button>
          .
        </div>
      ) : null}
      {showKey ? (
        <KeyField
          disabled={disabled}
          error={error}
          onActivate={onActivate}
          checks={retry && state.state === "validation_required"}
          extra={
            <WithoutKey
              state={state.state}
              disabled={disabled}
              checks={retry && error === null}
              onAsk={() => onActivate("")}
            />
          }
        />
      ) : null}
    </div>
  )
}
