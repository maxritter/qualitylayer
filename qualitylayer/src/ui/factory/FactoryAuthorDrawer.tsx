// Create a custom component with your agent: the request to copy, and a check of the starter file.
// The check's result clears whenever its inputs change.
import { AlertTriangleIcon, BlocksIcon, ShieldCheckIcon, ShieldXIcon } from "lucide-react"
import { type ReactElement, useState } from "react"
import type {
  ComponentDescriptor,
  ComponentKind,
  ComponentScope,
  FactoryBrowserApi,
  FactoryDiagnostic,
} from "../../factory-contracts.ts"
import { Button } from "../components/ui/button.tsx"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.tsx"
import { FieldSelect } from "../kit/FieldSelect.tsx"
import { FactoryAlert } from "./FactoryAlert.tsx"
import { FactoryPrompt } from "./FactoryPrompt.tsx"
import { errorWords, plural } from "./factory-format.ts"
import { catalogKindIcon } from "./factory-icons.ts"

const COMPONENT_KINDS = (
  [
    ["plan-block", "Plan block"],
    ["check", "Check"],
    ["review", "Review"],
    ["stage", "Stage"],
  ] as const
).map(([value, label]) => {
  const Icon = catalogKindIcon(value)
  return { value, label, icon: <Icon aria-hidden="true" /> }
})

type FactoryAuthorDrawerProps = {
  scope: ComponentScope
  api: FactoryBrowserApi
  onClose: () => void
}

/** These kinds render something; the others run a command. */
const isDrawn = (kind: ComponentKind): boolean => kind === "plan-block" || kind === "stage"

function componentPrompt(name: string, kind: ComponentKind, tier: 1 | 2, goal: string): string {
  const tierFlag = isDrawn(kind) ? ` --tier ${tier}` : ""
  return [
    `Inspect this repository and create a reusable QualityLayer component named "${name}" (kind: ${kind}, tier: ${tier}).`,
    `Goal: ${goal.trim() || "A repo-local building block."}`,
    `1. Run \`qualitylayer component init ${name} --kind ${kind}${tierFlag}\`.`,
    `2. Edit \`.qualitylayer/components/${name}/\` with real schema, example data, and logic.`,
    `3. Validate with \`qualitylayer component validate local/${name}\` until valid.`,
  ].join("\n")
}

function componentStarter(name: string, kind: ComponentKind, tier: 1 | 2, goal: string): string {
  return [
    "protocol: 1",
    `id: local/${name}`,
    `kind: ${kind}`,
    'version: "0.1.0"',
    `title: "${name.replace(/-/g, " ")}"`,
    `description: "${(goal || "Repo-local composable building block.").replace(/"/g, "'")}"`,
    'license: "Apache-2.0"',
    isDrawn(kind)
      ? `render:\n  tier: ${tier}\n  tree:\n    - as: text\n      from: /summary`
      : 'command:\n  resultFormat: "ql-check-result/v1"\n  run: "./run.sh"',
  ].join("\n")
}

type ComponentReceipt = {
  key: string
  valid: boolean
  diagnostics: readonly FactoryDiagnostic[]
  descriptor?: ComponentDescriptor
}

/** What the check of the starter file found, for the exact text it read. */
function ValidationResult({ receipt, name }: { receipt: ComponentReceipt; name: string }) {
  return (
    <div className="fac-receipt" data-testid="author-validation-receipt">
      {receipt.valid ? (
        <span data-s="valid">
          <ShieldCheckIcon size={13} aria-hidden="true" />
          Valid · local/{name} · this exact text
        </span>
      ) : (
        <span data-s="invalid">
          <ShieldXIcon size={13} aria-hidden="true" />
          {plural(receipt.diagnostics.length, "problem")}
        </span>
      )}
      {receipt.diagnostics.length > 0 ? (
        <ul className="fac-diag-list">
          {receipt.diagnostics.map((d) => (
            <li
              key={`${d.code}-${d.file}-${d.line ?? 0}-${d.message}`}
              className="fac-diag-item"
              data-severity={d.severity}
            >
              <AlertTriangleIcon size={13} aria-hidden="true" />
              <span>
                <code>{d.file}</code>: {d.message}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

export function FactoryAuthorDrawer({
  scope,
  api,
  onClose,
}: FactoryAuthorDrawerProps): ReactElement {
  const [goal, setGoal] = useState("")
  const [name, setName] = useState("custom-check")
  const [kind, setKind] = useState<ComponentKind>("plan-block")
  const [tier, setTier] = useState<1 | 2>(1)
  const [validating, setValidating] = useState(false)
  const [receipt, setReceipt] = useState<ComponentReceipt | null>(null)
  const [error, setError] = useState<string | null>(null)

  const prompt = componentPrompt(name, kind, tier, goal)
  const starter = componentStarter(name, kind, tier, goal)
  const receiptKey = `${name}|${starter}`
  const current = receipt && receipt.key === receiptKey ? receipt : null

  async function validateComponent() {
    setValidating(true)
    setError(null)
    try {
      const res = await api.components.validateDraft({
        scope,
        name,
        baseTreeDigest: null,
        files: [{ relPath: "component.yaml", expectedDigest: null, content: starter }],
      })
      setReceipt({ key: receiptKey, ...res })
    } catch (err) {
      setError(errorWords(err, "Validation failed."))
    } finally {
      setValidating(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="fac-sheet sm:max-w-[600px]" data-testid="factory-author-drawer">
        <DialogHeader>
          <DialogTitle className="fac-dlg-title">
            <BlocksIcon size={16} />
            Create custom component
          </DialogTitle>
          <DialogDescription>
            Describe the building block. Commands and sandboxed views ask for your confirmation
            before they run.
          </DialogDescription>
        </DialogHeader>
        <div className="fac-dlg-body">
          <div className="fac-f2">
            <label className="fac-fld">
              <span>Component name</span>
              <input
                className="fac-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="custom-check"
              />
            </label>
            <div className="fac-fld">
              <span>Kind</span>
              <FieldSelect label="Kind" value={kind} onChange={setKind} options={COMPONENT_KINDS} />
            </div>
            {isDrawn(kind) ? (
              <fieldset className="fac-seg" aria-label="Render tier">
                <button
                  type="button"
                  className="fac-seg-btn"
                  aria-pressed={tier === 1}
                  onClick={() => setTier(1)}
                >
                  Native
                </button>
                <button
                  type="button"
                  className="fac-seg-btn"
                  aria-pressed={tier === 2}
                  onClick={() => setTier(2)}
                >
                  Sandboxed
                </button>
              </fieldset>
            ) : null}
          </div>

          <label className="fac-fld">
            <span>What should it do?</span>
            <textarea
              className="fac-input fac-textarea"
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="Describe the check, review or plan section you need"
            />
          </label>

          <FactoryPrompt
            prompt={prompt}
            testId="author-prompt"
            onCopy={() => setError(null)}
            onError={setError}
          />

          {current ? <ValidationResult receipt={current} name={name} /> : null}

          <FactoryAlert message={error} />
        </div>
        <div className="fac-sheet-go">
          <p>Scaffold it on disk with the command in the prompt.</p>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={validating}
            onClick={() => void validateComponent()}
          >
            <ShieldCheckIcon size={13} aria-hidden="true" />
            <span>{validating ? "Validating…" : "Validate"}</span>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
