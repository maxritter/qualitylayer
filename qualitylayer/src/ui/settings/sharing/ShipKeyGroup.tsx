// The optional ShipStatic key: entered, tested, changed and removed in one row.

import { CircleCheckIcon, ExternalLinkIcon, KeyRoundIcon } from "lucide-react"
import { type ReactNode, useEffect, useId, useRef, useState } from "react"
import { Input } from "@/components/ui/input"
import { SettingRow, SettingsGroup, SettingsMore } from "../Rows.tsx"
import { KEY_ROW } from "./open.ts"
import type { ShipKey } from "./use-ship-key.ts"

const GET_KEY_URL = "https://my.shipstatic.com/api-key"

type KeyProps = {
  shipKey: ShipKey
  /** Links made with the key that work until somebody deletes them. */
  endless: number
}

type Step = "shown" | "typing" | "removing"

function KeyField({
  saving,
  problem,
  onSave,
  onClose,
}: {
  saving: boolean
  /** The id of the refusal's words, while there are some. */
  problem: string | undefined
  onSave: (key: string) => void
  onClose: () => void
}) {
  const [key, setKey] = useState("")
  const field = useRef<HTMLInputElement | null>(null)
  useEffect(() => field.current?.focus(), [])
  const typed = key.trim()
  return (
    <span className="sh-acts">
      <Input
        ref={field}
        type="password"
        aria-label={KEY_ROW}
        placeholder="ship-…"
        className="w-[200px]"
        value={key}
        // Not disabled: the field keeps the focus while the key is checked.
        readOnly={saving}
        autoComplete="off"
        aria-invalid={problem !== undefined || undefined}
        aria-describedby={problem}
        onChange={(event) => setKey(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && typed && !saving && !event.nativeEvent.isComposing)
            onSave(typed)
          if (event.key === "Escape") onClose()
        }}
      />
      <button
        type="button"
        className="q-btn primary"
        disabled={saving || typed === ""}
        onClick={() => onSave(typed)}
      >
        {saving ? "Checking…" : "Save"}
      </button>
      <button type="button" className="q-btn quiet" disabled={saving} onClick={onClose}>
        Cancel
      </button>
    </span>
  )
}

/** What stays behind when the key goes. */
export function removeWords(endless: number): string {
  if (endless === 0)
    return "Your links stay online until they end. Before that you can then delete them only at ShipStatic."
  const [links, stay] = endless === 1 ? ["1 link", "stays"] : [`${endless} links`, "stay"]
  return `${links} without an end ${stay} online and can then only be deleted at ShipStatic.`
}

function KeyHint({ shipKey, step, endless }: { shipKey: ShipKey; step: Step; endless: number }) {
  const { key, works } = shipKey
  if (step === "removing") return removeWords(endless)
  if (step === "typing")
    return "Anyone using QualityLayer on this computer can manage this account’s links, also those made elsewhere. The key is kept in a file only your user can read."
  if (key === undefined) return "Looking for your key…"

  if (key === null) return "Optional. Lets you delete links and choose how long they work."
  return (
    <>
      <span className="font-mono text-[12.5px]">{key}</span> ·{" "}
      {works ? (
        <span className="sh-gone" role="status">
          <CircleCheckIcon size={14} className="q-share-ok" aria-hidden="true" />
          ShipStatic accepts it
        </span>
      ) : (
        "Only on this computer"
      )}
    </>
  )
}

function SavedButtons({
  shipKey: { doing, run, hush },
  go,
}: {
  shipKey: ShipKey
  go: (step: Step) => void
}) {
  const to = (step: Step) => () => {
    hush()
    go(step)
  }
  return (
    <span className="sh-acts">
      <button
        type="button"
        className="q-btn quiet"
        disabled={doing !== null}
        onClick={() => void run("test")}
      >
        {doing === "test" ? "Testing…" : "Test"}
      </button>
      <button
        type="button"
        className="q-btn quiet"
        disabled={doing !== null}
        onClick={to("typing")}
      >
        Change…
      </button>
      <button type="button" className="q-btn" disabled={doing !== null} onClick={to("removing")}>
        Remove
      </button>
    </span>
  )
}

function NoKeyButtons({ onEnter }: { onEnter: () => void }) {
  return (
    <span className="sh-acts">
      <a className="q-btn quiet" href={GET_KEY_URL} target="_blank" rel="noopener noreferrer">
        Get a free key
        <ExternalLinkIcon size={14} aria-hidden="true" />
      </a>
      <button type="button" className="q-btn" onClick={onEnter}>
        Enter key…
      </button>
    </span>
  )
}

function RemoveQuestion({ shipKey, close }: { shipKey: ShipKey; close: () => void }) {
  const keep = useRef<HTMLButtonElement | null>(null)
  useEffect(() => keep.current?.focus(), [])
  const busy = shipKey.doing === "remove"
  return (
    <span className="sh-acts">
      <button ref={keep} type="button" className="q-btn" disabled={busy} onClick={close}>
        Cancel
      </button>
      <button
        type="button"
        className="q-btn danger"
        disabled={busy}
        onClick={() => void shipKey.run("remove").then(close)}
      >
        Remove key
      </button>
    </span>
  )
}

function KeyRow({ shipKey, endless }: KeyProps) {
  const { key, problem, doing, run, hush } = shipKey
  const [step, setStep] = useState<Step>("shown")
  const id = useId()
  let control: ReactNode
  if (key === undefined) control = undefined
  else if (step === "typing")
    control = (
      <KeyField
        saving={doing === "save"}
        problem={problem === null ? undefined : id}
        onSave={(typed) => void run("save", typed).then((ok) => ok && setStep("shown"))}
        onClose={() => {
          hush()
          setStep("shown")
        }}
      />
    )
  else if (step === "removing")
    control = <RemoveQuestion shipKey={shipKey} close={() => setStep("shown")} />
  else if (key === null)
    control = (
      <NoKeyButtons
        onEnter={() => {
          hush()
          setStep("typing")
        }}
      />
    )
  else control = <SavedButtons shipKey={shipKey} go={setStep} />
  return (
    <SettingRow
      testId="ship-key"
      icon={<KeyRoundIcon className="size-[15px]" />}
      label={step === "removing" ? "Remove the ShipStatic key?" : KEY_ROW}
      hint={
        <>
          <KeyHint shipKey={shipKey} step={step} endless={endless} />
          {problem === null ? null : (
            <span role="alert" id={id} className="q-sr-err">
              {problem}
            </span>
          )}
        </>
      }
    >
      {control}
    </SettingRow>
  )
}

const COMMANDS = [
  ["share key", "asks for the key, so it never lands in your shell history"],
  ["share links", "lists the links"],
  ["share delete <link>", "deletes one or several"],
] as const

export function ShipKeyGroup(props: KeyProps) {
  return (
    <SettingsGroup title="ShipStatic" testId="ship-key-group">
      <KeyRow {...props} />
      <SettingsMore summary="By command">
        <dl className="sh-commands">
          {COMMANDS.map(([command, says]) => (
            <div key={command}>
              <dt>qualitylayer {command}</dt>
              <dd>{says}</dd>
            </div>
          ))}
        </dl>
      </SettingsMore>
    </SettingsGroup>
  )
}
