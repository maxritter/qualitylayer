// Standard's Config panel (Section B): one direct control per choice, grouped Plan → Implement →
// Verify, with a stage filter synced to the blueprint. standard/use-standard-defaults.ts reads and
// saves the values.
import {
  ArrowLeftIcon,
  BotIcon,
  CheckIcon,
  CopyIcon,
  GitMergeIcon,
  HammerIcon,
  LayoutListIcon,
  ListChecksIcon,
  LockIcon,
  type LucideIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  WorkflowIcon,
} from "lucide-react"
import type { ReactElement } from "react"
import { ownValue } from "../../core/own-value.ts"
import type { FactorySpec, FactoryTeammateReadiness } from "../../factory-contracts.ts"
import type { StandardDefaultsApi } from "../api-factories.ts"
import { Button } from "../components/ui/button.tsx"
import { Segmented } from "../Segmented.tsx"
import { StandardPageRow } from "./FactoryPageSections.tsx"
import { plural } from "./factory-helpers.ts"
import { StandardConfigRow } from "./standard/StandardConfigRow.tsx"
import { StandardProblems, StandardScope } from "./standard/StandardScope.tsx"
import {
  RESET,
  type StandardDefaults,
  useStandardDefaults,
} from "./standard/use-standard-defaults.ts"
import { type ConfigGroup, standardConfigGroups } from "./standard-config.ts"

const STAGE_ICONS: Readonly<Record<string, LucideIcon>> = {
  plan: ListChecksIcon,
  implement: HammerIcon,
  verify: ShieldCheckIcon,
}

export type FactoryStandardConfigProps = {
  /** Effective Standard from the factory detail; replaced by the defaults route once it answers. */
  spec: FactorySpec
  readiness?: FactoryTeammateReadiness | null
  /** The repository picked in the scope switcher, or null for your personal defaults. */
  project: { id: string; name: string; checkoutId?: string; usesStandard: boolean } | null
  api: StandardDefaultsApi | null
  stageFilter: string
  onStageFilter: (stageId: string) => void
  onSpecChange?: (spec: FactorySpec) => void
  onRefineWithAgent: () => void
  onCopyToRepository: () => void
}

const ALL_STAGES = "__all__"

function StageFilter({
  groups,
  stageFilter,
  onStageFilter,
}: Pick<FactoryStandardConfigProps, "stageFilter" | "onStageFilter"> & {
  groups: readonly ConfigGroup[]
}) {
  return (
    <div className="fac-cfg-filter">
      <Segmented
        size="sm"
        label="Show settings for"
        value={stageFilter || ALL_STAGES}
        onChange={(next) => onStageFilter(next === ALL_STAGES ? "" : next)}
        options={[
          { id: ALL_STAGES, label: "All stages", icon: <LayoutListIcon aria-hidden="true" /> },
          ...groups.map((g) => {
            const StageIcon = ownValue(STAGE_ICONS, g.stageId) ?? WorkflowIcon
            return { id: g.stageId, label: g.label, icon: <StageIcon aria-hidden="true" /> }
          }),
        ]}
      />
    </div>
  )
}

function AutoMergeRow() {
  return (
    <div className="fac-cfg-row" data-param-id="autoMerge">
      <div className="fac-cfg-l">
        <GitMergeIcon size={15} aria-hidden="true" />
        <span className="fac-cfg-name">Auto-merge</span>
        <span className="fac-cfg-end fac-cfg-lock">
          <LockIcon size={12} aria-hidden="true" />
          Never
        </span>
      </div>
      <span className="fac-cfg-hint">You merge. QualityLayer never does.</span>
    </div>
  )
}

function StageGroup({
  group,
  defaults,
  readiness,
  stageFilter,
  onStageFilter,
}: Pick<FactoryStandardConfigProps, "readiness" | "stageFilter" | "onStageFilter"> & {
  group: ConfigGroup
  defaults: StandardDefaults
}) {
  const StageIcon = ownValue(STAGE_ICONS, group.stageId) ?? WorkflowIcon
  const mayMerge = group.stageId === "verify" && defaults.spec.parameters.pullRequest
  return (
    <section className="fac-cfg-group" data-stage={group.stageId}>
      <div className="fac-cfg-group-h">
        <h3>
          <StageIcon size={12} aria-hidden="true" />
          {group.label}
        </h3>
        {stageFilter ? (
          <button type="button" className="fac-cfg-back" onClick={() => onStageFilter("")}>
            <ArrowLeftIcon size={12} aria-hidden="true" />
            All stages
          </button>
        ) : null}
      </div>
      {group.rows.map((row) => (
        <StandardConfigRow key={row.def.id} row={row} defaults={defaults} readiness={readiness} />
      ))}
      {mayMerge ? <AutoMergeRow /> : null}
      <StandardPageRow stageId={group.stageId} />
    </section>
  )
}

function ResetRow({ defaults }: { defaults: StandardDefaults }) {
  const { override, canWrite, busy, savedAt, reset } = defaults
  const changeCount = defaults.changed.size
  const underneath = override ? "your defaults" : "built-in"
  return (
    <div className="fac-cfg-reset">
      <Button
        size="sm"
        variant="outline"
        disabled={!canWrite || busy || changeCount === 0}
        onClick={() => void reset()}
      >
        <RotateCcwIcon size={13} aria-hidden="true" />
        <span>{override ? "Use my defaults here" : "Reset to built-in defaults"}</span>
      </Button>
      <span className="fac-cfg-hint">
        {changeCount > 0
          ? `${plural(changeCount, "change")} from ${underneath}`
          : `Same as ${underneath}`}
      </span>
      {savedAt === RESET ? (
        <span className="fac-cfg-status" data-tone="ok" role="status">
          <CheckIcon size={12} aria-hidden="true" />
          Reset saved
        </span>
      ) : null}
    </div>
  )
}

function RefineRow({
  onRefineWithAgent,
  onCopyToRepository,
}: Pick<FactoryStandardConfigProps, "onRefineWithAgent" | "onCopyToRepository">) {
  return (
    <div className="fac-cfg-refine">
      <b>
        <BotIcon size={14} aria-hidden="true" />
        Refine with agent <small>optional</small>
      </b>
      <p>
        For custom stages, repository-specific checks, or a factory checked into Git. Not needed for
        anything above.
      </p>
      <div className="fac-cfg-refine-row">
        <Button size="sm" variant="outline" onClick={onRefineWithAgent}>
          <BotIcon size={13} aria-hidden="true" />
          <span>Refine with agent…</span>
        </Button>
        <Button size="sm" variant="ghost" onClick={onCopyToRepository}>
          <CopyIcon size={13} aria-hidden="true" />
          <span>Copy to a repository…</span>
        </Button>
      </div>
    </div>
  )
}

export function FactoryStandardConfig({
  spec: initialSpec,
  readiness,
  project,
  api,
  stageFilter,
  onStageFilter,
  onSpecChange,
  onRefineWithAgent,
  onCopyToRepository,
}: FactoryStandardConfigProps): ReactElement {
  const defaults = useStandardDefaults({ initialSpec, project, api, onSpecChange })
  const groups = standardConfigGroups(defaults.spec)
  const shown = stageFilter ? groups.filter((g) => g.stageId === stageFilter) : groups

  return (
    <div className="fac-cfg" data-testid="standard-config">
      <StageFilter groups={groups} stageFilter={stageFilter} onStageFilter={onStageFilter} />
      <StandardScope project={project} defaults={defaults} />
      <StandardProblems defaults={defaults} />
      {shown.map((group) => (
        <StageGroup
          key={group.stageId}
          group={group}
          defaults={defaults}
          readiness={readiness}
          stageFilter={stageFilter}
          onStageFilter={onStageFilter}
        />
      ))}
      <ResetRow defaults={defaults} />
      <RefineRow onRefineWithAgent={onRefineWithAgent} onCopyToRepository={onCopyToRepository} />
    </div>
  )
}
