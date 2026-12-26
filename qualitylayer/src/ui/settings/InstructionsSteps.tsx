// Steps list and Markdown preview panes for the workflow Instructions editor.

import { cn } from "cn"
import {
  CodeXmlIcon,
  type LucideIcon,
  NetworkIcon,
  PlusIcon,
  ShieldCheckIcon,
  SquareTerminalIcon,
  Trash2Icon,
} from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { FLOW_STEPS, type FlowStepId } from "../../core/flow.ts"
import {
  CHECK_STEPS,
  isProjectCheck,
  type RequiredLine,
  requiredLines,
  runCommand,
  stepLabel,
  withoutRequiredLine,
  withRequiredLine,
} from "../../core/required-parse.ts"
import { toBlocks } from "../reader/DocReader.tsx"
import { sanitizeWithoutTargets } from "../reader/doc-markdown.ts"
import { Pick } from "./Rows.tsx"

/** The text as it renders, through the reader's sanitiser, its links without their targets. */
export function InstructionsPreview({ text }: { text: string }) {
  return (
    <div className="q-ins-prev" data-testid="instructions-preview">
      {toBlocks(text).map((block) =>
        block.kind === "html" || block.kind === "added" ? (
          <div
            key={block.key}
            // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitised by DOMPurify right here
            dangerouslySetInnerHTML={{ __html: sanitizeWithoutTargets(block.html) }}
          />
        ) : null,
      )}
    </div>
  )
}

type Shown = RequiredLine & { added: boolean }

function shownLines(draft: string, filed: string): Shown[] {
  const kept = requiredLines(filed)
  const seen = new Map<string, number>()
  return requiredLines(draft).map((line) => {
    const key = `${line.step}\n${line.text}`
    const nth = (seen.get(key) ?? 0) + 1
    seen.set(key, nth)
    return {
      ...line,
      added:
        nth > kept.filter((saved) => saved.step === line.step && saved.text === line.text).length,
    }
  })
}

const STEP_ICONS: Record<FlowStepId, LucideIcon> = {
  plan: NetworkIcon,
  implement: CodeXmlIcon,
  verify: ShieldCheckIcon,
}

const STEP_OPTIONS = FLOW_STEPS.map(({ id, label }) => {
  const Mark = STEP_ICONS[id]
  return { id, name: label, icon: <Mark className="size-3.5" aria-hidden="true" /> }
})

function RequiredRow({ line, onRemove }: { line: Shown; onRemove: () => void }) {
  const check = isProjectCheck(line)
  const StepIcon = STEP_ICONS[line.step]
  const shown = line.run ?? line.text
  return (
    <li className="q-ins-line" data-line>
      {check ? (
        <SquareTerminalIcon className="q-ins-ic" aria-hidden="true" />
      ) : (
        <StepIcon className="q-ins-ic" aria-hidden="true" />
      )}
      <div className="q-ins-line-text">
        <b className={cn(line.run !== undefined && "mono")}>{shown}</b>
        <span className="q-ins-line-meta">
          <span>{check ? "Project check" : "Done or skipped with a reason"}</span>
          {line.added ? <span className="new">Added · save to keep</span> : null}
        </span>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={`Remove ${line.text}`}
        onClick={onRemove}
      >
        <Trash2Icon aria-hidden="true" />
      </Button>
    </li>
  )
}

/** The Steps view: what is required, grouped by step, and a row to add one. Edits go into the draft. */
export function InstructionsSteps({
  draft,
  filed,
  edit,
  help,
}: {
  draft: string
  filed: string
  edit: (next: string) => void
  help: string
}) {
  const [step, setStep] = useState<FlowStepId>("verify")
  const [words, setWords] = useState("")
  const lines = shownLines(draft, filed)
  const shown = FLOW_STEPS.filter(({ id }) => lines.some((line) => line.step === id))
  const given = words.replace(/\s+/g, " ").trim()
  const runs = runCommand(given) !== undefined && CHECK_STEPS.has(step)
  const add = () => {
    if (given === "") return
    edit(withRequiredLine(draft, step, given))
    setWords("")
  }
  return (
    <>
      <section className="q-ins-steps" aria-label="Step checks by step">
        {shown.length === 0 ? (
          <p className="q-ins-none">No step checks yet. Your text still guides every step.</p>
        ) : (
          shown.map(({ id, label }) => (
            <section key={id} className="q-ins-stepgroup">
              <h3 className="q-ins-step" data-step>
                {label}
              </h3>
              <ul className="q-ins-lines">
                {lines
                  .filter((line) => line.step === id)
                  .map((line) => (
                    <RequiredRow
                      key={line.n}
                      line={line}
                      onRemove={() => edit(withoutRequiredLine(draft, id, line.n))}
                    />
                  ))}
              </ul>
            </section>
          ))
        )}
      </section>
      <form
        className="q-ins-add"
        aria-label="Add a step check"
        onSubmit={(event) => {
          event.preventDefault()
          add()
        }}
      >
        <Pick
          label="Step"
          value={step}
          options={STEP_OPTIONS}
          onChange={(id) => setStep(id as FlowStepId)}
        />
        <Input
          aria-label="What the agent must do"
          placeholder="What the agent must do, or run: command"
          autoComplete="off"
          spellCheck={false}
          value={words}
          onChange={(event) => setWords(event.target.value)}
        />
        <button type="submit" className="q-btn" disabled={given === ""}>
          <PlusIcon aria-hidden="true" />
          Add
        </button>
        <p className="q-ins-add-hint">
          Adds <code>{`- [ ] ${given === "" ? "…" : given}`}</code> under{" "}
          <code>{`## ${stepLabel(step)}`}</code>.{" "}
          {runs
            ? "It runs with the Project checks you approve in the Plan."
            : "The agent does it or skips it with a reason; Verify shows which."}
        </p>
      </form>
      <p className="q-ins-help">{help}</p>
    </>
  )
}
