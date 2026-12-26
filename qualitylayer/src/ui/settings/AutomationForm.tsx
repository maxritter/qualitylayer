// Form for creating or editing a single automation in Settings › Webhooks. A new one starts minimal
// (no event, the current project only) and says what it sends beside its destination.

import { LinkIcon, SquareTerminalIcon, WebhookIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { Input } from "@/components/ui/input"
import type { AutomationDraft, AutomationsApi, AutomationsReply, AutomationView } from "../api.ts"
import {
  AutomationFormFooter,
  automationKindIcon,
  EventsBox,
  ProjectsScopeField,
  SigningSecretRow,
  toggleInSet,
} from "./AutomationFormParts.tsx"
import { runDraftRemove, runDraftSave, runDraftTest } from "./automation-draft-actions.ts"
import { Choice, SettingRow, SettingsGroup } from "./Rows.tsx"

const ICON = "size-[15px]"
const SMALL = "size-3.5"

function newSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
}

function useEditingSecret(api: AutomationsApi, editing: AutomationView | null) {
  const [secret, setSecret] = useState<string | null>(editing === null ? newSecret : null)
  const editingId = editing?.id
  const editingKind = editing?.kind
  useEffect(() => {
    if (editingId === undefined || editingKind !== "url") return
    let live = true
    api.secret(editingId).then(
      (whole) => live && setSecret(whole),
      () => {},
    )
    return () => {
      live = false
    }
  }, [api, editingId, editingKind])
  return secret
}

/**
 * Where a form starts. One being edited shows what it holds. A new one starts minimal: no event yet,
 * and only the current project when it is known (the only one, or the one the list shows), else no
 * project ticked. Every project is a choice the person makes.
 */
export function startingScope(
  editing: AutomationView | null,
  reply: Pick<AutomationsReply, "events" | "projects">,
  currentProject?: string,
): { events: Set<string>; scope: "all" | "some"; chosen: Set<string> } {
  if (editing !== null)
    return {
      events: new Set(editing.events === "all" ? reply.events : editing.events),
      scope: editing.projects === "all" ? "all" : "some",
      chosen: new Set(editing.projects === "all" ? [] : editing.projects),
    }
  const only = reply.projects.length === 1 ? reply.projects[0]?.id : undefined
  const known = reply.projects.some((p) => p.id === currentProject) ? currentProject : only
  return { events: new Set(), scope: "some", chosen: new Set(known === undefined ? [] : [known]) }
}

/** What the draft sends, in a few words: "2 events · acme" or "All events · All projects". */
export function scopeSummary(
  reply: Pick<AutomationsReply, "events" | "projects">,
  picked: ReadonlySet<string>,
  scope: "all" | "some",
  chosen: ReadonlySet<string>,
): string {
  const events =
    picked.size === 0
      ? "No event yet"
      : picked.size === reply.events.length
        ? "All events"
        : `${picked.size} ${picked.size === 1 ? "event" : "events"}`
  const names = reply.projects.filter((p) => chosen.has(p.id)).map((p) => p.name)
  const where =
    scope === "all"
      ? "All projects"
      : names.length === 0
        ? "No project yet"
        : names.length <= 2
          ? names.join(", ")
          : `${names.length} projects`
  return `${events} · ${where}`
}

/** The form of a new automation, or of one being edited. */
export function AutomationForm({
  api,
  reply,
  editing,
  currentProject,
  onClose,
  onCopy,
}: {
  api: AutomationsApi
  reply: AutomationsReply
  editing: AutomationView | null
  /** The project the person works in, when known: a new automation starts with it alone. */
  currentProject?: string
  onClose: (saved: boolean) => void
  onCopy: (text: string, note: string) => unknown
}) {
  const [kind, setKind] = useState<"url" | "command">(editing?.kind ?? "url")
  const [target, setTarget] = useState(editing?.target ?? "")
  const start = startingScope(editing, reply, currentProject)
  const [picked, setPicked] = useState<Set<string>>(start.events)
  const [scope, setScope] = useState<"all" | "some">(start.scope)
  const [chosen, setChosen] = useState<Set<string>>(start.chosen)
  const secret = useEditingSecret(api, editing)
  const [problem, setProblem] = useState<string | null>(null)
  const [tested, setTested] = useState<string | null>(null)
  const [busy, setBusy] = useState<"test" | "save" | "remove" | null>(null)
  const [confirming, setConfirming] = useState(false)

  const text = target.trim()
  const draft: AutomationDraft = {
    kind,
    target: text,
    events:
      picked.size === reply.events.length ? "all" : reply.events.filter((id) => picked.has(id)),
    projects:
      scope === "all" ? "all" : reply.projects.filter((p) => chosen.has(p.id)).map((p) => p.id),
  }
  const canSave = text !== "" && picked.size > 0 && (scope === "all" || chosen.size > 0)
  const secretFor = kind === "url" ? secret : null
  const field = kind === "url" ? "URL" : "Command"

  return (
    <SettingsGroup
      title={editing === null ? "New webhook" : "Edit webhook"}
      testId="automation-new"
    >
      <SettingRow
        icon={<WebhookIcon className={ICON} />}
        label="Send to"
        hint={
          kind === "url"
            ? "Signed JSON over HTTP, retried while the receiver is down."
            : "Runs on this computer with the event as JSON on its input."
        }
      >
        <Choice
          label="Send to"
          value={kind}
          options={[
            { id: "url", name: "URL", icon: <LinkIcon className={SMALL} /> },
            { id: "command", name: "Command", icon: <SquareTerminalIcon className={SMALL} /> },
          ]}
          onChange={(next) => {
            setKind(next)
            setTested(null)
          }}
        />
      </SettingRow>
      <SettingRow
        icon={automationKindIcon(kind)}
        label={<label htmlFor="automation-target">{field}</label>}
        hint={
          <span data-testid="automation-summary" aria-live="polite">
            {scopeSummary(reply, picked, scope, chosen)}
          </span>
        }
      >
        <Input
          id="automation-target"
          className="au-field"
          autoFocus
          value={target}
          onChange={(event) => {
            setTarget(event.target.value)
            setTested(null)
          }}
          placeholder={kind === "url" ? "https://example.com/hook" : "./scripts/on-event.sh"}
          spellCheck={false}
          autoComplete="off"
        />
      </SettingRow>
      <ProjectsScopeField
        scope={scope}
        projects={reply.projects}
        chosen={chosen}
        onScope={setScope}
        onToggleProject={(id) => setChosen(toggleInSet(chosen, id))}
      />
      <EventsBox events={reply.events} picked={picked} onPick={setPicked} />
      {kind === "url" ? (
        <SigningSecretRow secret={secretFor} editing={editing} onCopy={onCopy} />
      ) : null}
      {problem !== null ? (
        <p role="alert" className="q-sg-foot q-sg-problem">
          {problem}
        </p>
      ) : null}
      <AutomationFormFooter
        editing={editing !== null}
        confirming={confirming}
        busy={busy !== null}
        tested={tested}
        canTest={text !== ""}
        canSave={canSave}
        setConfirming={setConfirming}
        onRemove={() => void runDraftRemove({ api, editing, setBusy, setProblem, onClose })}
        onClose={() => onClose(false)}
        onTest={() =>
          void runDraftTest({
            api,
            kind,
            target: text,
            secret: secretFor,
            projects: draft.projects,
            setBusy,
            setProblem,
            setTested,
          })
        }
        onSave={() =>
          void runDraftSave({
            api,
            editing,
            draft,
            secret: secretFor,
            setBusy,
            setProblem,
            onClose,
          })
        }
      />
    </SettingsGroup>
  )
}
