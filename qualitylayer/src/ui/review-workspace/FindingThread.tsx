// A reviewer's finding on its line of the change: who found it, how it was settled, and what the
// person can do with it. Fixed ones say so and can be reopened as the person's change request; one
// the build kept against its reviewer, or one still open, needs the person at their decision: make it a
// change request, or say why it is not a problem, which becomes a project lesson. While agents fix the
// change it is theirs and only says so; in a finished review nobody is on it, and it is open.

import { useState } from "react"
import type { LineFinding } from "../../core/review/findings.ts"
import { initialsOf } from "../model.ts"
import { needsYou } from "./workspace-model.ts"

/** `forPerson`: a decision waits and takes this finding. `fixing`: agents work on the change now. */
function findingTag(f: LineFinding, forPerson: boolean, fixing: boolean): string {
  if (f.disposition?.kind === "adopted") return "your change request"
  if (f.disposition?.kind === "dismissed") return "not a problem"
  if (f.state === "fixed" || f.state === "noted") return f.state
  if (forPerson) return "needs you"
  return fixing ? "agents are on it" : "open"
}

function DismissReasonForm({
  id,
  why,
  busy,
  onChange,
  onSave,
  onCancel,
}: {
  id: string
  why: string
  busy: boolean
  onChange: (value: string) => void
  onSave: () => void
  onCancel: () => void
}) {
  return (
    <div className="acts">
      <label className="sr-only" htmlFor={`why-${id}`}>
        Why it is not a problem
      </label>
      <input
        id={`why-${id}`}
        className="rw-why"
        // biome-ignore lint/a11y/noAutofocus: the box opens because the person asked for it
        autoFocus
        value={why}
        placeholder="Why it is not a problem; the next reviewers learn it"
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        className="q-link"
        disabled={busy || why.trim() === ""}
        onClick={onSave}
      >
        Save
      </button>
      <button type="button" className="q-link" onClick={onCancel}>
        Cancel
      </button>
    </div>
  )
}

function FindingActionBar({
  finding: f,
  busy,
  onAct,
  onStartDismiss,
}: {
  finding: LineFinding
  busy: boolean
  onAct: (kind: "adopted" | "dismissed", reason?: string) => void
  onStartDismiss: () => void
}) {
  return (
    <div className="acts">
      <button type="button" className="q-link" disabled={busy} onClick={() => onAct("adopted")}>
        {f.state === "fixed" ? "Reopen" : "Make it a change request"}
      </button>
      {f.state === "kept" && f.reason !== undefined ? (
        <button
          type="button"
          className="q-link"
          disabled={busy}
          onClick={() => onAct("dismissed", f.reason)}
        >
          Agree with the build
        </button>
      ) : f.state === "open" ? (
        <button type="button" className="q-link" onClick={onStartDismiss}>
          Not a problem…
        </button>
      ) : null}
      {f.state === "fixed" ? (
        <span className="rw-fdim">fixed by the build session · checked again</span>
      ) : null}
    </div>
  )
}

export function FindingThread({
  finding: f,
  fixing,
  onFinding,
}: {
  finding: LineFinding
  fixing: boolean
  onFinding?: (f: LineFinding, kind: "adopted" | "dismissed", reason?: string) => Promise<void>
}) {
  const [why, setWhy] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const done = f.disposition
  const act = async (kind: "adopted" | "dismissed", reason?: string) => {
    if (onFinding === undefined) return
    setBusy(true)
    try {
      await onFinding(f, kind, reason)
      setWhy(null)
    } finally {
      setBusy(false)
    }
  }
  const open = needsYou(f)
  const canAct = onFinding !== undefined && done === undefined
  const waits = open && onFinding !== undefined
  return (
    <div className="rw-thread" data-testid="finding-thread">
      <div className="who">
        <span className="q-av sm" aria-hidden="true">
          {initialsOf(f.by.replace(/ · .*$/, ""))}
        </span>
        {f.by} · line {f.line}
        <span className={waits ? "rw-ftag need" : "rw-ftag"}>
          {findingTag(f, onFinding !== undefined, fixing)}
        </span>
      </div>
      <p>{f.what}</p>
      {f.state === "kept" && f.reason !== undefined ? (
        <p className="rw-fdim">
          Kept by the build: {f.reason}
          {waits ? " The reviewer still disagrees, so this one is yours." : ""}
        </p>
      ) : null}
      {done?.kind === "dismissed" ? (
        <p className="rw-fdim">Saved as a project lesson: {done.reason}</p>
      ) : null}
      {onFinding !== undefined && why !== null ? (
        <DismissReasonForm
          id={f.id}
          why={why}
          busy={busy}
          onChange={setWhy}
          onSave={() => void act("dismissed", why.trim())}
          onCancel={() => setWhy(null)}
        />
      ) : canAct ? (
        <FindingActionBar
          finding={f}
          busy={busy}
          onAct={(kind, reason) => void act(kind, reason)}
          onStartDismiss={() => setWhy("")}
        />
      ) : null}
    </div>
  )
}
