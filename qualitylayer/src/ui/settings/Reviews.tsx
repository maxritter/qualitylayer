// Settings › Workflow › Reviews and Security scans. Unified 3-way `Off | Auto | Always` controls
// across Independent review, Design review, Second opinion, and Security scans, with honest
// trade-off headers and dynamic 1-line hints per selected mode.

import {
  ArrowRightIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleOffIcon,
  CloudIcon,
  CoinsIcon,
  DatabaseIcon,
  HardDriveIcon,
  NetworkIcon,
  PaletteIcon,
  RotateCwIcon,
  ScaleIcon,
  ScanEyeIcon,
  ShieldCheckIcon,
  SparklesIcon,
  UserCheckIcon,
  ZapIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import { AGENT_NAMES, type NativeAgent } from "../../core/agents/ids.ts"
import { modelName } from "../../core/agents/model-values.ts"
import {
  designReviewOf,
  independentReviewModeOf,
  type ReviewMode,
  secondOpinionModeOf,
  securityScansModeOf,
} from "../../core/config-values.ts"
import type { Config } from "../api.ts"
import { routeHash } from "../hooks.ts"
import { AgentMark } from "../kit/marks/index.ts"
import { Choice, SettingRow, SettingsGroup, SettingsMore } from "./Rows.tsx"
import { askReveal } from "./reveal.ts"
import { groupBy, secondOpinionOf } from "./second-opinion.ts"

type Change = (patch: unknown) => void

const ICON = "size-[15px]"
/** The icons of a segmented choice, 13 px: one meaning each. */
const SEG = "size-[13px]"

/** A row of Settings › Models › Reviews, by the name the page's search and reveal know it by. */
type ModelsRow = "Independent review" | "Design review" | "Second opinion"

/** Settings › Models on one agent, its review row brought into view (the sidebar search's reveal). */
function openModels(agent: NativeAgent, row: ModelsRow) {
  askReveal("models", row)
  window.location.hash = routeHash({ view: "settings", tab: "models", modelAgent: agent })
}

/** Where a review runs: one quiet pill per step or moment, each led by its icon. */
function Where({ steps }: { steps: [ReactNode, string][] }) {
  return (
    <span className="q-rv-where">
      {steps.map(([icon, label]) => (
        <span key={label} className="q-rv-step">
          {icon}
          {label}
        </span>
      ))}
    </span>
  )
}

/** The link at the end of a row's chips. */
function ChangeInModels({ agent, row }: { agent: NativeAgent; row: ModelsRow }) {
  return (
    <li>
      <button type="button" className="q-link q-rv-go" onClick={() => openModels(agent, row)}>
        Change in Models
        <ChevronRightIcon className="size-3" aria-hidden="true" />
      </button>
    </li>
  )
}

/** The marks of the agents a chip stands for. */
function Marks({ of }: { of: readonly NativeAgent[] }) {
  return (
    <span className="q-rv-of" aria-hidden="true">
      {of.map((agent) => (
        <AgentMark key={agent} agent={agent} size={13} />
      ))}
    </span>
  )
}

/**
 * One chip per model in use for a review: the marks of the agents on it, then the model. Clicking a
 * chip opens Models on its first agent, at this review's row.
 */
function ModelChips({
  here,
  modelOf,
  row,
}: {
  here: readonly NativeAgent[]
  modelOf: (agent: NativeAgent) => string
  row: ModelsRow
}) {
  const chips = groupBy(
    here,
    (agent) => modelName(agent, modelOf(agent)),
    (label) => label,
  )
  const first = here[0]
  if (first === undefined) return null
  return (
    <ul className="q-rv-chips" aria-label={`${row} model per agent`}>
      {chips.map(({ value: label, of }) => (
        <li key={label}>
          <button
            type="button"
            className="q-rv-chip"
            title={of.map((agent) => AGENT_NAMES[agent]).join(", ")}
            aria-label={`${of.map((agent) => AGENT_NAMES[agent]).join(", ")} · ${label} · change in Models`}
            onClick={() => openModels(of[0] ?? first, row)}
          >
            <Marks of={of} />
            <span>{label}</span>
          </button>
        </li>
      ))}
      <ChangeInModels agent={first} row={row} />
    </ul>
  )
}

/**
 * Who reads whose work, grouped by reader: the marks of the agents it reads, an arrow, then the
 * reader and its model. Each opens Models on the first agent it reads.
 */
function SecondOpinionPairs({ config, here }: { config: Config; here: readonly NativeAgent[] }) {
  const pairs = groupBy(
    here,
    (agent) => secondOpinionOf(config, agent, here),
    (second) => `${second.agent}|${second.model}`,
  )
  const first = here[0]
  if (first === undefined || pairs.length === 0) return null
  return (
    <ul className="q-rv-chips" aria-label="Who gives each agent's second opinion">
      {pairs.map(({ value: second, of }) => (
        <li key={`${second.agent}|${second.model}`}>
          <button
            type="button"
            className="q-rv-chip q-rv-pair"
            aria-label={`${of.map((agent) => AGENT_NAMES[agent]).join(", ")}: ${AGENT_NAMES[second.agent]} · ${second.label} · change in Models`}
            onClick={() => openModels(of[0] ?? first, "Second opinion")}
          >
            <Marks of={of} />
            <ArrowRightIcon className="size-3 opacity-60" aria-hidden="true" />
            <AgentMark agent={second.agent} size={13} />
            <b>{AGENT_NAMES[second.agent]}</b>
            <span className="q-rv-dim">{second.label}</span>
          </button>
        </li>
      ))}
      <ChangeInModels agent={first} row="Second opinion" />
    </ul>
  )
}

/** Shared Off | Auto | Always options for the 3-way segmented control. */
function modeOptions(disableActive?: { why: string }): {
  id: ReviewMode
  name: string
  icon: ReactNode
  disabled?: boolean
  why?: string
}[] {
  return [
    { id: "off", name: "Off", icon: <CircleOffIcon className={SEG} /> },
    {
      id: "auto",
      name: "Auto",
      icon: <SparklesIcon className={SEG} />,
      ...(disableActive ? { disabled: true, why: disableActive.why } : {}),
    },
    {
      id: "always",
      name: "Always",
      icon: <CheckIcon className={SEG} />,
      ...(disableActive ? { disabled: true, why: disableActive.why } : {}),
    },
  ]
}

/** Each review's step pills, with the icons the step header uses (DESIGN.md › Icons). */
const PILL = "size-3"
const AT_VERIFY: [ReactNode, string] = [<ShieldCheckIcon key="v" className={PILL} />, "Verify"]
const AT_PLAN: [ReactNode, string] = [<NetworkIcon key="p" className={PILL} />, "Plan"]

const INDEPENDENT_HINTS: Record<ReviewMode, string> = {
  off: "Off. Checks run, and you do the final review yourself.",
  auto: "Auto (default). Skips small tasks; runs a fresh reviewer on full or security-sensitive changes.",
  always: "Always. A fresh session checks every Verify round and adds missing tests.",
}

const DESIGN_HINTS: Record<ReviewMode, string> = {
  off: "Off (default). Designs reach you directly after your agent's own screenshots.",
  auto: "Auto. Checks substantial UI designs; skips wireframes and small tweaks.",
  always: "Always. A fresh session checks every finished design before you see it.",
}

const SECOND_HINTS: Record<ReviewMode, string> = {
  off: "Off (default). Use +second-opinion on a task when you want another agent's read.",
  auto: "Auto. Another agent reads risky Plans and changes without editing files.",
  always: "Always. Another agent reads every Plan and Verify change without editing files.",
}

const SCANS_HINTS: Record<ReviewMode, string> = {
  off: "Off. Skips local security scans unless you pass --security.",
  auto: "Auto (default). Runs diff-scoped secrets, lockfile, workflow, and code scans in Verify.",
  always: "Always. Runs all deterministic Verify scans plus a turn-end secrets scan.",
}

/**
 * One compact review row: its step pills and dynamic 1-line hint, who runs it for each agent here
 * (chips that open Models), and its unified 3-way `Off | Auto | Always` control.
 */
function ReviewRow({
  testId,
  icon,
  label,
  mode,
  where,
  says,
  below,
  disabledWhy,
  onSelect,
}: {
  testId: string
  icon: ReactNode
  label: ModelsRow
  mode: ReviewMode
  where: [ReactNode, string][]
  says: string
  below: ReactNode
  disabledWhy?: string | undefined
  onSelect: (mode: ReviewMode) => void
}) {
  const on = mode !== "off"
  return (
    <div
      data-testid={testId}
      data-off={!on}
      data-mode={mode}
      className={on ? "q-rv-row" : "q-rv-row off"}
    >
      <SettingRow
        icon={icon}
        label={label}
        hint={
          <>
            <Where steps={where} />
            {says}
          </>
        }
        below={below}
      >
        <Choice
          label={label}
          testId={`${testId}-choice`}
          value={mode}
          options={modeOptions(disabledWhy ? { why: disabledWhy } : undefined)}
          onChange={onSelect}
        />
      </SettingRow>
    </div>
  )
}

/** The text of Dependency advisories for each source. */
const ADVISORIES_SAY = {
  online: "A changed lockfile's package names and versions are checked against osv.dev.",
  local: "A local copy of the advisory database. Nothing leaves this computer.",
}

/**
 * Settings › Workflow › Security scans: QualityLayer's own deterministic scans of what a task
 * changed, run locally with 0 LLM tokens. Dependency advisories only matters while scanning is on.
 */
function SecurityScansGroup({ config, onChange }: { config: Config; onChange: Change }) {
  const scans = config.securityScans
  const mode = securityScansModeOf(config)
  const on = mode !== "off"
  return (
    <SettingsGroup
      title="Security scans"
      testId="security-scans"
      data-reviews=""
      end={
        <span className="q-rv-cost" data-testid="scans-tradeoff">
          <ZapIcon className="size-3.5" aria-hidden="true" />
          <span>0 LLM tokens · &lt;1s diff-scoped in Auto</span>
        </span>
      }
    >
      <div data-testid="scan-each-change" data-off={!on} data-mode={mode}>
        <SettingRow
          icon={<ShieldCheckIcon className={ICON} />}
          label="Scan each change"
          hint={SCANS_HINTS[mode]}
        >
          <Choice
            label="Scan each change"
            testId="scan-each-change-choice"
            value={mode}
            options={modeOptions()}
            onChange={(next) =>
              onChange({ securityScans: { enabled: next !== "off", mode: next } })
            }
          />
        </SettingRow>
      </div>
      {on ? (
        <div data-testid="dependency-advisories">
          <SettingRow
            icon={<DatabaseIcon className={ICON} />}
            label="Dependency advisories"
            hint={ADVISORIES_SAY[scans.advisories]}
          >
            <Choice
              label="Dependency advisories"
              testId="dependency-advisories-choice"
              value={scans.advisories}
              options={[
                { id: "online", name: "osv.dev", icon: <CloudIcon className={SEG} /> },
                { id: "local", name: "Local copy", icon: <HardDriveIcon className={SEG} /> },
              ]}
              onChange={(advisories) => onChange({ securityScans: { advisories } })}
            />
          </SettingRow>
        </div>
      ) : null}
      <SettingsMore summary="What each scan covers">
        <p className="q-sg-foot">
          Secrets (Betterleaks), vulnerable or malicious packages (OSV-Scanner on lockfiles), unsafe
          GitHub workflows (zizmor), and risky code (OpenGrep on JS/TS/Python diffs). osv.dev is
          Google's open vulnerability database; only package names and versions go to it, and your
          code stays on this computer. The local copy is about 250 MB for npm and PyPI, downloaded
          the first time a project needs it and refreshed daily.
        </p>
      </SettingsMore>
    </SettingsGroup>
  )
}

export function ReviewsGroups({
  config,
  available,
  onChange,
}: {
  config: Config
  /** The coding agents on this computer that can run; undefined while they are being read. */
  available?: readonly NativeAgent[] | undefined
  onChange: Change
}) {
  // Until the agents are read the row is not judged and lists nobody.
  const enough = available === undefined || available.length >= 2
  const here = available ?? []
  const independentMode = independentReviewModeOf(config)
  const designMode = designReviewOf(config.designReview)
  const secondMode: ReviewMode = enough ? secondOpinionModeOf(config) : "off"
  const needSecond = "Needs a second coding agent on this computer."
  return (
    <>
      <SettingsGroup
        title="Reviews"
        testId="reviews"
        data-reviews=""
        end={
          <span className="q-rv-cost" data-testid="reviews-tradeoff">
            <CoinsIcon className="size-3.5" aria-hidden="true" />
            <span>Auto / Always run extra agents · more tokens &amp; time</span>
          </span>
        }
      >
        <ReviewRow
          testId="independent-review"
          icon={<ScaleIcon className={ICON} />}
          label="Independent review"
          mode={independentMode}
          where={[AT_VERIFY, [<RotateCwIcon key="r" className={PILL} />, "Each recheck"]]}
          says={INDEPENDENT_HINTS[independentMode]}
          below={
            <ModelChips
              here={here}
              modelOf={(agent) => config.models[agent].judge}
              row="Independent review"
            />
          }
          onSelect={(mode) => onChange({ independentReview: { enabled: mode !== "off", mode } })}
        />
        <ReviewRow
          testId="design-review"
          icon={<ScanEyeIcon className={ICON} />}
          label="Design review"
          mode={designMode}
          where={[AT_PLAN, [<PaletteIcon key="d" className={PILL} />, "Each design"]]}
          says={DESIGN_HINTS[designMode]}
          below={
            <ModelChips
              here={here}
              modelOf={(agent) => config.models[agent].design}
              row="Design review"
            />
          }
          onSelect={(mode) => onChange({ designReview: mode })}
        />
        <ReviewRow
          testId="second-opinion"
          icon={<UserCheckIcon className={ICON} />}
          label="Second opinion"
          mode={secondMode}
          where={[AT_PLAN, AT_VERIFY]}
          says={enough ? SECOND_HINTS[secondMode] : needSecond}
          below={enough ? <SecondOpinionPairs config={config} here={here} /> : null}
          disabledWhy={enough ? undefined : needSecond}
          onSelect={(mode) =>
            onChange({
              secondOpinion:
                mode === "off"
                  ? { enabled: false }
                  : mode === "always"
                    ? { enabled: true, plan: "always", change: "always" }
                    : { enabled: true, plan: "risky", change: "risky" },
            })
          }
        />
        <SettingsMore summary="How the reviews work">
          <p className="q-sg-foot">
            Independent review starts on Auto so small tasks stay fast while large or
            security-sensitive changes get a fresh reviewer. Design review and Second opinion start
            Off. Turning a review to Auto or Always spawns extra agent sessions. Each agent's review
            models are set in Models; click a model to open that agent.
          </p>
        </SettingsMore>
      </SettingsGroup>
      <SecurityScansGroup config={config} onChange={onChange} />
    </>
  )
}
