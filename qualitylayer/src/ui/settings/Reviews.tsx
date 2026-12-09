// Settings › Workflow › Reviews and Security scans. Reviews is three compact rows (Max approved the
// review-models draft, 11 November 2026): Independent review, Design review and Second opinion, each
// with where it runs, who runs it for each agent here as chips that open Settings › Models, and its
// switch. The models are changed in Models; the scans of each change and their advisories follow.

import {
  ArrowRightIcon,
  ChevronRightIcon,
  ClockIcon,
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
  UserCheckIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import { Switch } from "@/components/ui/switch"
import { AGENT_NAMES, type NativeAgent } from "../../core/agents/ids.ts"
import { modelName } from "../../core/agents/model-values.ts"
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

/** Each review's step pills, with the icons the step header uses (DESIGN.md › Icons). */
const PILL = "size-3"
const AT_VERIFY: [ReactNode, string] = [<ShieldCheckIcon key="v" className={PILL} />, "Verify"]
const AT_PLAN: [ReactNode, string] = [<NetworkIcon key="p" className={PILL} />, "Plan"]

/**
 * One compact review row: its step pills and one line, who runs it for each agent here (chips that
 * open Models), and its switch. A row switched off keeps its chips, quieter.
 */
function ReviewRow({
  testId,
  icon,
  label,
  on,
  where,
  says,
  below,
  disabled,
  title,
  onToggle,
}: {
  testId: string
  icon: ReactNode
  label: ModelsRow
  on: boolean
  where: [ReactNode, string][]
  says: string
  below: ReactNode
  disabled?: boolean
  title?: string | undefined
  onToggle: (on: boolean) => void
}) {
  return (
    <div data-testid={testId} data-off={!on} className={on ? "q-rv-row" : "q-rv-row off"}>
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
        stay
      >
        <Switch
          checked={on}
          disabled={disabled}
          data-testid={`${testId}-choice`}
          aria-label={label}
          title={title}
          onCheckedChange={onToggle}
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
 * Settings › Workflow › Security scans: QualityLayer's own scans of what a task changed, run on this
 * computer beside the project checks. Dependency advisories is the one choice about what leaves it,
 * and only matters while scanning is on.
 */
function SecurityScansGroup({ config, onChange }: { config: Config; onChange: Change }) {
  const scans = config.securityScans
  return (
    <SettingsGroup
      title="Security scans"
      testId="security-scans"
      data-reviews=""
      end={
        <span className="q-rv-cost" data-testid="scans-tradeoff">
          <ClockIcon className="size-3.5" aria-hidden="true" />
          <span>Local scans · adds verify time</span>
        </span>
      }
    >
      <div data-testid="scan-each-change" data-off={!scans.enabled}>
        <SettingRow
          icon={<ShieldCheckIcon className={ICON} />}
          label="Scan each change"
          hint={
            scans.enabled
              ? "Each task's changes are scanned on this computer. Findings go to Verify and active reviews."
              : "Off by default. Turn on to scan each change locally for secrets, advisories and risky code."
          }
          stay
        >
          <Switch
            checked={scans.enabled}
            data-testid="scan-each-change-choice"
            aria-label="Scan each change"
            onCheckedChange={(enabled) => onChange({ securityScans: { enabled } })}
          />
        </SettingRow>
      </div>
      {scans.enabled ? (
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
          Secrets, vulnerable or malicious packages, unsafe GitHub workflows and risky code. osv.dev
          is Google's open vulnerability database; only package names and versions go to it, and
          your code stays on this computer. The local copy is about 250 MB for npm and PyPI,
          downloaded the first time a project needs it and refreshed daily.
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
  const second = config.secondOpinion.enabled && enough
  const design = config.designReview === "designs"
  return (
    <>
      <SettingsGroup
        title="Reviews"
        testId="reviews"
        data-reviews=""
        end={
          <span className="q-rv-cost" data-testid="reviews-tradeoff">
            <CoinsIcon className="size-3.5" aria-hidden="true" />
            <span>Extra agent runs · more tokens &amp; time</span>
          </span>
        }
      >
        <ReviewRow
          testId="independent-review"
          icon={<ScaleIcon className={ICON} />}
          label="Independent review"
          on={config.independentReview.enabled}
          where={[AT_VERIFY, [<RotateCwIcon key="r" className={PILL} />, "Each recheck"]]}
          says="A fresh session checks the change and adds missing tests."
          below={
            <ModelChips
              here={here}
              modelOf={(agent) => config.models[agent].judge}
              row="Independent review"
            />
          }
          onToggle={(enabled) => onChange({ independentReview: { enabled } })}
        />
        <ReviewRow
          testId="design-review"
          icon={<ScanEyeIcon className={ICON} />}
          label="Design review"
          on={design}
          where={[AT_PLAN, [<PaletteIcon key="d" className={PILL} />, "Each design"]]}
          says="A fresh session checks it before you see it."
          below={
            <ModelChips
              here={here}
              modelOf={(agent) => config.models[agent].design}
              row="Design review"
            />
          }
          onToggle={(next) => onChange({ designReview: next ? "designs" : "off" })}
        />
        <ReviewRow
          testId="second-opinion"
          icon={<UserCheckIcon className={ICON} />}
          label="Second opinion"
          on={second}
          where={[AT_PLAN, AT_VERIFY]}
          says={
            enough
              ? "Another agent reads risky work and changes nothing."
              : "Needs a second coding agent on this computer."
          }
          below={enough ? <SecondOpinionPairs config={config} here={here} /> : null}
          disabled={!enough}
          title={enough ? undefined : "Needs a second coding agent on this computer"}
          onToggle={(enabled) => onChange({ secondOpinion: { enabled } })}
        />
        <SettingsMore summary="How the reviews work">
          <p className="q-sg-foot">
            All reviews start off for faster runs and lower token use. Turning a review on spawns
            extra agent sessions. Each agent's review models are set in Models; click a model to
            open that agent. A second opinion is read-only. A design review takes about a minute per
            design.
          </p>
        </SettingsMore>
      </SettingsGroup>
      <SecurityScansGroup config={config} onChange={onChange} />
    </>
  )
}
