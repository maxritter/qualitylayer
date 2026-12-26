// The three ways to start a factory, and what each one needs from the person.
import {
  BanIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleXIcon,
  EyeIcon,
  FileCode2Icon,
  LayersIcon,
  type LucideIcon,
  ScanSearchIcon,
  ThumbsUpIcon,
} from "lucide-react"
import type { FactoryDiagnostic, FactoryDiscoveryEntry } from "../../factory-contracts.ts"
import { blueprintIcon, blueprintName, PreviewChip } from "./FactoryCards.tsx"
import { FactoryPrompt } from "./FactoryPrompt.tsx"
import { plural } from "./factory-format.ts"
import type { NewFactoryPath } from "./new-factory-form.ts"

const STARTS: ReadonlyArray<{
  path: NewFactoryPath
  Icon: LucideIcon
  title: string
  text: string
  recommended?: boolean
}> = [
  {
    path: "analyze",
    Icon: ScanSearchIcon,
    title: "Your agent drafts it",
    text: "It reads your rules, skills and checks, then shows you a factory to review.",
    recommended: true,
  },
  {
    path: "copy",
    Icon: LayersIcon,
    title: "Copy a built-in",
    text: "A full copy that is yours to change.",
  },
  {
    path: "template",
    Icon: FileCode2Icon,
    title: "Build on a built-in",
    text: "Only your changes. The rest keeps getting updates.",
  },
]

export function StartChoice({
  path: chosen,
  onPath,
}: {
  path: NewFactoryPath
  onPath: (path: NewFactoryPath) => void
}) {
  return (
    <fieldset className="fac-paths">
      <legend>Start from</legend>
      {STARTS.map(({ path, Icon, title, text, recommended }) => (
        <label key={path} className="fac-path" data-on={chosen === path ? "true" : undefined}>
          <input
            type="radio"
            name="fac-new-path"
            value={path}
            checked={chosen === path}
            onChange={() => onPath(path)}
          />
          <b>
            <Icon size={16} aria-hidden="true" />
            {title}
          </b>
          <span>{text}</span>
          {recommended ? (
            <span className="fac-kind">
              <ThumbsUpIcon size={11} aria-hidden="true" />
              Recommended
            </span>
          ) : null}
        </label>
      ))}
    </fieldset>
  )
}

/** What the agent reads and never does, and the request to hand it. */
export function AgentStart({
  prompt,
  disabled,
  onError,
}: {
  prompt: string
  disabled: boolean
  onError: (message: string) => void
}) {
  return (
    <div className="fac-detail">
      <div className="fac-detail-2">
        <div>
          <h4>
            <EyeIcon size={13} aria-hidden="true" />
            Reads
          </h4>
          <ul>
            <li>AGENTS.md, CLAUDE.md</li>
            <li>package.json scripts</li>
            <li>.github/workflows</li>
            <li>Project skills and Project Memory</li>
          </ul>
        </div>
        <div>
          <h4>
            <BanIcon size={13} aria-hidden="true" />
            Never
          </h4>
          <ul>
            <li>Runs commands</li>
            <li>Reads secrets</li>
            <li>Commits</li>
            <li>Turns on schedules</li>
          </ul>
        </div>
      </div>
      <FactoryPrompt prompt={prompt} disabled={disabled} onError={onError} />
    </div>
  )
}

/** What the server found in the exact text it checked. */
export type DraftReceipt = {
  key: string
  valid: boolean
  diagnostics: readonly FactoryDiagnostic[]
}

function ReceiptState({ receipt }: { receipt: DraftReceipt | null }) {
  if (receipt === null)
    return (
      <span data-s="stale">
        <CircleDashedIcon size={13} aria-hidden="true" />
        Validate it before saving
      </span>
    )
  if (receipt.valid)
    return (
      <span data-s="valid">
        <CircleCheckIcon size={13} aria-hidden="true" />
        Valid
      </span>
    )
  return (
    <span data-s="invalid">
      <CircleXIcon size={13} aria-hidden="true" />
      {plural(receipt.diagnostics.length, "problem")}:{" "}
      {receipt.diagnostics[0]?.message ?? "invalid"}
    </span>
  )
}

/** The built-in factory to copy or to build on. */
export function BuiltinStart({
  path,
  templates,
  chosen,
  receipt,
  onTemplate,
}: {
  path: NewFactoryPath
  templates: readonly FactoryDiscoveryEntry[]
  chosen: string
  receipt: DraftReceipt | null
  onTemplate: (template: string) => void
}) {
  return (
    <div className="fac-detail">
      <h4>
        <LayersIcon size={13} aria-hidden="true" />
        Built-in factory
      </h4>
      <div className="fac-tpl-grid">
        {templates.map((t) => {
          const Icon = blueprintIcon(t.id)
          const name = blueprintName(t.id)
          return (
            <label key={t.id} className="fac-tpl" data-on={chosen === name ? "true" : undefined}>
              <input
                type="radio"
                name="fac-new-template"
                value={name}
                checked={chosen === name}
                onChange={() => onTemplate(name)}
              />
              <Icon size={14} aria-hidden="true" />
              <span>{t.name}</span>
              {t.preview ? <PreviewChip title={t.preview} /> : null}
              <small>{plural(t.stageCount, "stage")}</small>
            </label>
          )
        })}
      </div>
      {path === "template" ? (
        <div className="fac-receipt" data-testid="factory-new-receipt">
          <ReceiptState receipt={receipt} />
        </div>
      ) : (
        <p className="fac-note">An existing folder is never overwritten.</p>
      )}
    </div>
  )
}
