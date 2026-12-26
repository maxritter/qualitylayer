// Settings › Licence: the plan and its billing account (where subscription, invoices and seats are
// managed), until when a bought licence gets new versions, the key, and the command that puts the
// licence on another computer. What leaves this computer and the version live in About.

import { AwardIcon, KeyRoundIcon, LaptopIcon, PackageIcon } from "lucide-react"
import { type ReactNode, useEffect, useId, useRef, useState } from "react"
import { ButtonLink } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  ADD_UPDATES_URL,
  BUY_URL,
  COMPUTERS_PER_KEY,
  PORTAL_URL,
} from "../../core/licensing-client/links.ts"
import type { Licence } from "../api.ts"
import { LicenceRefusal } from "../LicenceRefusal.tsx"
import { planLine, renewsWords, untilWords } from "../licence-words.ts"
import { SettingRow, SettingsGroup, SettingsMore } from "./Rows.tsx"

export const ACTIVATE = "qualitylayer licence activate <key>"

const ICON = "size-[15px]"

/** The first row: the plan by name, who it is for, and where seats, invoices and the payment method are managed. */
function BillingRow({ licence }: { licence: Licence | null }) {
  const email = licence?.email
  const renews = licence?.tier === "trial" ? null : renewsWords(licence?.renews)
  const choose =
    licence !== null &&
    (licence.tier === "trial" || licence.state === "trial_expired" || licence.state === "missing")
  return (
    <SettingRow
      label={<span data-testid="licence-plan">{planLine(licence)}</span>}
      icon={<AwardIcon className={ICON} />}
      hint={
        <>
          {email ? (
            <>
              <span data-testid="licence-email">{email}</span> ·{" "}
            </>
          ) : null}
          {renews !== null ? (
            <>
              <span data-testid="licence-renews">{renews}</span>.{" "}
            </>
          ) : null}
          <span data-testid="licence-status">
            {licence?.state === "validation_required" ? (
              "QualityLayer checks it again once you are online."
            ) : choose ? (
              <>
                <a
                  className="q-link"
                  href={licence.buy || BUY_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Choose a plan
                </a>{" "}
                on qualitylayer.dev to keep going.
              </>
            ) : (
              "Manage it in your billing account."
            )}
          </span>
        </>
      }
    >
      <ButtonLink variant="outline" href={PORTAL_URL} target="_blank" rel="noopener noreferrer">
        Open billing account
      </ButtonLink>
    </SettingRow>
  )
}

/** Until when a licence bought once gets new versions. What it has keeps working after that. */
function UpdatesRow({ updates }: { updates: NonNullable<Licence["updates"]> }) {
  const ended = updates.until < Date.now()
  let hint = "Every version up to then is included."
  if (!updates.covered) hint = "This version came out later."
  else if (ended) hint = "This version keeps working."
  return (
    <SettingRow
      testId="licence-updates"
      label={`Updates ${ended ? "ended on" : "until"} ${untilWords(updates.until)}`}
      icon={<PackageIcon className={ICON} />}
      hint={hint}
    >
      <ButtonLink
        variant="outline"
        href={ADD_UPDATES_URL}
        target="_blank"
        rel="noopener noreferrer"
      >
        Add a year of updates
      </ButtonLink>
    </SettingRow>
  )
}

/** The new key's field with Activate and Cancel; Enter activates, Escape cancels. */
function KeyField({
  working,
  problem,
  onActivate,
  onClose,
}: {
  working: boolean
  /** The id of the refusal's words, while there are some. */
  problem: string | undefined
  onActivate: (key: string) => void
  onClose: () => void
}) {
  const [key, setKey] = useState("")
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => field.current?.focus(), [])
  const ready = key.trim() !== ""
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Input
        ref={field}
        aria-label="New licence key"
        placeholder="Licence key"
        className="w-[240px] max-w-full"
        value={key}
        // Not disabled: the field keeps the focus while the key is checked.
        readOnly={working}
        aria-invalid={problem !== undefined || undefined}
        aria-describedby={problem}
        onChange={(event) => setKey(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && ready && !working && !event.nativeEvent.isComposing)
            onActivate(key)
          if (event.key === "Escape") onClose()
        }}
      />
      <button
        type="button"
        className="q-btn primary"
        disabled={working || !ready}
        onClick={() => onActivate(key)}
      >
        Activate
      </button>
      <button type="button" className="q-btn quiet" disabled={working} onClick={onClose}>
        Cancel
      </button>
    </span>
  )
}

/** The masked key, or where a bought key is found when none is held; then a refusal's own words. */
function KeyHint({
  masked,
  error,
  errorId,
}: {
  masked: string | null
  error: string | null
  errorId: string
}) {
  return (
    <>
      {masked !== null ? (
        <span className="font-mono text-[12.5px]">{masked}</span>
      ) : (
        "Bought a licence? Enter its key from qualitylayer.dev/billing."
      )}
      {error !== null ? (
        <span role="alert" id={errorId} className="mt-1 block text-destructive">
          <LicenceRefusal text={error} />
        </span>
      ) : null}
    </>
  )
}

/** Entering another key: the field open or shut, the key being tried, and the refusal's own words. */
function useKeyChange(onKey: ((key: string) => Promise<void>) | undefined) {
  const [changing, setChanging] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The button and the field take each other's place: the keyboard's place moves with them.
  const opener = useRef<HTMLButtonElement>(null)
  const wasChanging = useRef(false)
  useEffect(() => {
    if (wasChanging.current && !changing) opener.current?.focus()
    wasChanging.current = changing
  }, [changing])
  const close = () => {
    setChanging(false)
    setError(null)
  }
  const activate = async (key: string) => {
    if (onKey === undefined) return
    setWorking(true)
    setError(null)
    try {
      await onKey(key)
      close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
    setWorking(false)
  }
  return { changing, setChanging, working, error, opener, close, activate }
}

/**
 * The key this computer holds, masked, with Change… (Enter key… when it holds none, as on a trial):
 * a field takes the key the way setup does (`qualitylayer licence activate`) and says the
 * refusal's own words when it is not accepted.
 */
function KeyRow({
  masked,
  onKey,
}: {
  /** Null when this computer holds no key yet (a trial, or no licence). */
  masked: string | null
  /** Takes the key like `qualitylayer licence activate`; rejects with the refusal's own words. */
  onKey: ((key: string) => Promise<void>) | undefined
}) {
  const { changing, setChanging, working, error, opener, close, activate } = useKeyChange(onKey)
  const errorId = useId()
  const none = masked === null
  let control: ReactNode
  if (onKey === undefined) control = undefined
  else if (changing)
    control = (
      <KeyField
        working={working}
        problem={error !== null ? errorId : undefined}
        onActivate={(key) => void activate(key)}
        onClose={close}
      />
    )
  else
    control = (
      <button
        ref={opener}
        type="button"
        className={none ? "q-btn primary" : "q-btn"}
        onClick={() => setChanging(true)}
      >
        {none ? "Enter key…" : "Change…"}
      </button>
    )
  return (
    <SettingRow
      label="Licence key"
      icon={<KeyRoundIcon className={ICON} />}
      testId="licence-key"
      hint={<KeyHint masked={masked} error={error} errorId={errorId} />}
    >
      {control}
    </SettingRow>
  )
}

export function LicenceTab({
  licence,
  onCopy,
  onKey,
}: {
  licence: Licence | null
  /** The App's copy: it says it copied, or that it could not. */
  onCopy: (text: string, note: string) => unknown
  /** Takes a new key like setup does; without it the key is shown and not changed here. */
  onKey?: (key: string) => Promise<void>
}) {
  return (
    <div className="q-sgs">
      <SettingsGroup testId="licence-card" title="Your licence">
        <BillingRow licence={licence} />
        {licence?.updates ? <UpdatesRow updates={licence.updates} /> : null}
        {/* Every licence state takes a key here: a trial, a missing licence, or one not read. */}
        {onKey !== undefined || licence?.key ? (
          <KeyRow masked={licence?.key ?? null} onKey={onKey} />
        ) : null}
        <SettingRow
          label="On another computer"
          icon={<LaptopIcon className={ICON} />}
          hint={
            <>
              Install QualityLayer there, then run{" "}
              <code className="rounded bg-sunken px-1.5 py-px font-mono text-[12.5px]">
                {ACTIVATE}
              </code>{" "}
              with your licence key. One licence covers up to
              {` ${COMPUTERS_PER_KEY} `}of your computers.
            </>
          }
        >
          <button
            type="button"
            className="q-btn"
            onClick={() => void onCopy(ACTIVATE, "Copied the activation command")}
          >
            Copy activation command
          </button>
        </SettingRow>
        <SettingsMore summary="What the billing account holds">
          <p className="q-sg-foot">
            Subscription, invoices, payment method and seats. Sign in with your checkout email.
          </p>
        </SettingsMore>
      </SettingsGroup>
    </div>
  )
}
