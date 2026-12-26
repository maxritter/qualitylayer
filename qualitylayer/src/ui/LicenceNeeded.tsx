// What the App says when work needs a licence: the trial ended, the updates ended before this version
// came out, the licence is not active here, or it could not be checked. It takes the place of Home;
// tasks, plans, artifacts, factories and Settings stay open. Enter a key here or go to the website.

import { useEffect, useId, useRef, useState } from "react"
import { Input } from "@/components/ui/input"
import { ADD_UPDATES_URL, BUY_URL, PORTAL_URL } from "../core/licensing-client/links.ts"
import { RELEASE_REPO } from "../core/update/notes.ts"
import { LicenceRefusal } from "./LicenceRefusal.tsx"
import { Logo } from "./Logo.tsx"
import { type LicenceNeed, untilWords } from "./licence-words.ts"
import { WithCode, words } from "./setup-parts.tsx"

const RELEASES = `https://github.com/${RELEASE_REPO}/releases`

const TITLES: Record<LicenceNeed["reason"], string> = {
  trial_ended: "Your trial has ended",
  updates_ended: "Your updates have ended",
  inactive: "This licence is no longer active here",
  missing: "A licence is required",
  offline: "The licence could not be checked",
  unchecked: "The licence could not be checked",
}

/** The one sentence under what is kept; none where the title says it all. */
const WHY: Partial<Record<LicenceNeed["reason"], (need: LicenceNeed) => string | null>> = {
  updates_ended: ({ until }) =>
    until === undefined
      ? "This version came out after your updates ended."
      : `This version came out after your updates ended on ${untilWords(until)}.`,
  offline: () => "Go online, then try again.",
  inactive: () => "Enter its key to use it here again, or open your billing account.",
  missing: () => "Enter your key, or choose a plan.",
  unchecked: ({ message }) => message ?? null,
}

/** Where the main button leads: who has bought goes to their account, everyone else to the plans. */
function wayOn(need: LicenceNeed): { words: string; url: string } {
  if (need.reason === "updates_ended")
    return { words: "Add a year of updates", url: ADD_UPDATES_URL }
  if (need.reason === "inactive") return { words: "Open billing account", url: PORTAL_URL }
  return { words: "Choose a plan", url: need.url ?? BUY_URL }
}

/** The key, as Setup and Settings take it: Enter or Activate, with the refusal's own words under it. */
function KeyEntry({
  working,
  error,
  onActivate,
}: {
  working: boolean
  error: string | null
  onActivate: (key: string) => void
}) {
  const [key, setKey] = useState("")
  const field = useRef<HTMLInputElement>(null)
  const problem = useId()
  useEffect(() => field.current?.focus(), [])
  const ready = key.trim() !== ""
  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (ready && !working) onActivate(key)
      }}
    >
      <div className="flex flex-wrap gap-2">
        <Input
          ref={field}
          aria-label="Licence key"
          placeholder="Licence key"
          autoComplete="off"
          spellCheck={false}
          value={key}
          className="h-10 min-w-0 flex-1"
          // Not disabled: the field keeps the focus while the key is checked.
          readOnly={working}
          aria-invalid={error !== null || undefined}
          aria-describedby={error !== null ? problem : undefined}
          onChange={(event) => setKey(event.target.value)}
        />
        <button type="submit" className="q-btn h-10" disabled={working || !ready}>
          Activate
        </button>
      </div>
      {error !== null ? (
        <p role="alert" className="alert" id={problem}>
          <LicenceRefusal text={error} />
        </p>
      ) : null}
    </form>
  )
}

/** The main button: where the person goes from here. */
function WayOn({ need }: { need: LicenceNeed }) {
  const way = wayOn(need)
  return (
    <a className="q-btn primary end h-10" href={way.url} target="_blank" rel="noopener noreferrer">
      {way.words}
    </a>
  )
}

/** The release the licence's updates still cover, for who stays on it. */
function CoveredRelease({ version }: { version: string | undefined }) {
  return (
    <a
      className="q-link"
      href={version ? `${RELEASES}/tag/v${version}` : RELEASES}
      target="_blank"
      rel="noopener noreferrer"
    >
      {version ? `Get version ${version}` : "Get an earlier version"}
    </a>
  )
}

/** Under the buttons: the covered release, and Check again for who has paid meanwhile. */
function AfterPaying({
  need,
  working,
  onCheck,
}: {
  need: LicenceNeed
  working: "key" | "check" | null
  onCheck: () => void
}) {
  return (
    <p className="q-onb-after">
      {need.reason === "updates_ended" ? (
        <>
          <CoveredRelease version={need.coveredVersion} />
          {" · "}
        </>
      ) : null}
      Already paid?{" "}
      <button type="button" className="q-link" disabled={working !== null} onClick={onCheck}>
        {working === "check" ? "Checking…" : "Check again"}
      </button>
    </p>
  )
}

export function LicenceNeeded({
  need,
  onKey,
  onRetry,
}: {
  need: LicenceNeed
  /** Takes the key like `qualitylayer licence activate`; rejects with the refusal's own words. */
  onKey: (key: string) => Promise<void>
  /** Asks for the licence again; rejects with why it still does not answer. */
  onRetry: () => Promise<void>
}) {
  const [keying, setKeying] = useState(false)
  const [working, setWorking] = useState<"key" | "check" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const run = async (what: "key" | "check", action: () => Promise<void>) => {
    setWorking(what)
    setError(null)
    try {
      await action()
    } catch (cause) {
      if (alive.current) setError(words(cause))
    }
    if (alive.current) setWorking(null)
  }

  const why = WHY[need.reason]?.(need) ?? null
  const checks = need.reason === "offline" || need.reason === "unchecked"
  const recheck = () => void run("check", onRetry)
  return (
    <div className="q-onb-card narrow" data-testid="blocked" data-reason={need.reason}>
      <h1>
        <Logo className="size-6" />
        {TITLES[need.reason]}
      </h1>
      <p>Your plans and tasks are kept.</p>
      {why !== null ? (
        <p data-testid="blocked-why">
          <WithCode text={why} />
        </p>
      ) : null}
      {keying ? (
        <KeyEntry
          working={working !== null}
          error={error}
          onActivate={(key) => void run("key", () => onKey(key))}
        />
      ) : error !== null ? (
        <p role="alert" className="alert">
          <LicenceRefusal text={error} />
        </p>
      ) : null}
      <div className="foot">
        <button
          type="button"
          className="q-link min-h-10"
          disabled={working !== null}
          onClick={() => {
            setError(null)
            setKeying((on) => !on)
          }}
        >
          {keying ? "Cancel" : "I have a licence key"}
        </button>
        {checks ? (
          <button
            type="button"
            className="q-btn primary end h-10"
            disabled={working !== null}
            onClick={recheck}
          >
            {working === "check" ? "Checking…" : "Try again"}
          </button>
        ) : (
          <WayOn need={need} />
        )}
      </div>
      {checks ? null : <AfterPaying need={need} working={working} onCheck={recheck} />}
    </div>
  )
}
