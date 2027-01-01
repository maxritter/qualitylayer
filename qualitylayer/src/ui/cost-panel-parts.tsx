import { ChevronDownIcon } from "lucide-react"
import { Fragment } from "react"
import { type CostHelper, type CostStep, type TaskCost, tokenWords } from "../core/cost/labels.ts"
import { FLOW_STEPS, type FlowStepId } from "../core/flow.ts"

export const unpricedTokens = (line: { unpriced?: { tokens: number }[] }) =>
  line.unpriced?.reduce((sum, row) => sum + row.tokens, 0) ?? 0

export const costWords = (line: {
  usd: number | null
  all: number
  unpriced?: { model: string; tokens: number }[]
}) => {
  const unpriced = unpricedTokens(line)
  if (line.usd === null || (line.usd === 0 && unpriced > 0 && unpriced >= line.all)) return "—"
  return `$${line.usd.toFixed(2)}`
}

/** "<1 min", "27 min", "2 h 26 min". */
export function timeWords(ms: number): string {
  if (ms < 60_000) return "<1 min"
  const min = Math.round(ms / 60_000)
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`
}

export const STEP_COLOUR: Record<FlowStepId, string> = {
  plan: "color-mix(in oklab, var(--ql-text) 36%, var(--ql-bg))",
  implement: "color-mix(in oklab, var(--ql-text) 64%, var(--ql-bg))",
  verify: "color-mix(in oklab, var(--ql-text) 90%, var(--ql-bg))",
}
export const LIVE_COLOUR = "var(--ql-accent)"

export const NUM =
  "whitespace-nowrap py-1.5 pl-3 text-right font-mono tabular-nums @max-[400px]:pl-1.5 @max-[400px]:text-[11px]"
const TITLE = "max-w-0 truncate py-1.5"

/** The factory's own names for the step, else Standard's. */
export const stepLabel = ({ step, label }: Pick<CostStep, "step" | "label">): string =>
  label ?? FLOW_STEPS.find(({ id }) => id === step)?.label ?? step
const named = (h: CostHelper) => `${h.label} · ${h.modelLabel}`

const GROUPS: { name: string; kinds: CostHelper["kind"][] }[] = [
  // Until version 17: the helpers of a Chat build of 16.0.
  { name: "Steps", kinds: ["slice"] },
  { name: "Checks", kinds: ["judge"] },
  { name: "Fixes", kinds: ["fix"] },
]
const SHOWN = 5
const byCost = (a: CostHelper, b: CostHelper) => (b.usd ?? -1) - (a.usd ?? -1) || b.all - a.all

export function CostBar({ cost, live }: { cost: TaskCost; live?: FlowStepId }) {
  return (
    <div
      className="flex h-2 gap-px overflow-hidden rounded-full"
      data-testid="cost-bar"
      aria-hidden="true"
    >
      {cost.steps.map((s) => (
        <span
          key={s.step}
          className="h-full min-w-1"
          style={{
            flexGrow: Math.max(s.all, 0.01),
            background: s.step === live ? LIVE_COLOUR : STEP_COLOUR[s.step],
          }}
        />
      ))}
    </div>
  )
}

function SubRow({
  name,
  ms,
  all,
  usd,
  indent = "pl-5",
}: {
  name: string
  ms?: number
  all: number | null
  usd: string
  indent?: string
}) {
  return (
    <tr className="border-t border-line text-muted-foreground">
      <td className={`${TITLE} ${indent}`} title={name}>
        {name}
      </td>
      <td className={NUM}>{ms !== undefined ? timeWords(ms) : ""}</td>
      <td className={NUM}>{all === null ? "–" : tokenWords(all)}</td>
      <td className={NUM}>{usd}</td>
    </tr>
  )
}

function HelperGroup({
  name,
  helpers,
  folded,
  all,
  onFold,
  onAll,
}: {
  name: string
  helpers: CostHelper[]
  folded: boolean
  all: boolean
  onFold: () => void
  onAll: () => void
}) {
  const sorted = [...helpers].sort(byCost)
  const shown = all ? sorted : sorted.slice(0, SHOWN)
  const tokens = helpers.reduce((sum, h) => sum + h.all, 0)
  const priced = helpers.some((h) => h.usd !== null)
  const usd = helpers.reduce((sum, h) => sum + (h.usd ?? 0), 0)
  const unpriced = helpers.flatMap((h) => h.unpriced ?? [])
  return (
    <>
      <tr className="border-t border-line text-muted-foreground">
        <td className={`${TITLE} pl-5`}>
          <button
            type="button"
            className="flex max-w-full cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left text-muted-foreground"
            aria-expanded={!folded}
            onClick={onFold}
          >
            <ChevronDownIcon className={`size-3.5 shrink-0 ${folded ? "-rotate-90" : ""}`} />
            <span className="truncate">{`${name} · ${helpers.length}`}</span>
          </button>
        </td>
        <td className={NUM} />
        <td className={NUM}>{tokenWords(tokens)}</td>
        <td className={NUM}>{costWords({ usd: priced ? usd : null, all: tokens, unpriced })}</td>
      </tr>
      {folded
        ? null
        : shown.map((h) => (
            <SubRow
              key={h.id}
              name={named(h)}
              ms={h.ms}
              all={h.all}
              usd={costWords(h)}
              indent="pl-9"
            />
          ))}
      {!folded && sorted.length > SHOWN ? (
        <tr className="border-t border-line">
          <td className="py-1.5 pl-9" colSpan={4}>
            <button
              type="button"
              className="cursor-pointer border-0 bg-transparent p-0 text-[12px] text-muted-foreground underline underline-offset-2"
              onClick={onAll}
            >
              {all ? "Show fewer" : `Show all ${sorted.length} · ${sorted.length - SHOWN} more`}
            </button>
          </td>
        </tr>
      ) : null}
    </>
  )
}

function StepDetailRows({
  step,
  helpers,
  checks,
  folded,
  listed,
  onFold,
  onList,
}: {
  step: TaskCost["steps"][number]
  helpers: CostHelper[]
  checks: NonNullable<TaskCost["checks"]> | null
  folded: Set<string>
  listed: Set<string>
  onFold: (key: string) => void
  onList: (key: string) => void
}) {
  const ungrouped = helpers.filter((h) => !GROUPS.some((g) => g.kinds.includes(h.kind)))
  return (
    <tbody data-testid={`cost-rows-${step.step}`}>
      {step.session !== null ? (
        <SubRow
          name={`Your session · ${step.session.modelLabel}`}
          all={step.session.all}
          usd={costWords(step.session)}
        />
      ) : null}
      {GROUPS.map((group) => {
        const members = helpers.filter((h) => group.kinds.includes(h.kind))
        const key = `${step.step}:${group.name}`
        return members.length === 0 ? null : (
          <HelperGroup
            key={key}
            name={group.name}
            helpers={members}
            folded={folded.has(key)}
            all={listed.has(key)}
            onFold={() => onFold(key)}
            onAll={() => onList(key)}
          />
        )
      })}
      {ungrouped.map((h) => (
        <SubRow key={h.id} name={named(h)} ms={h.ms} all={h.all} usd={costWords(h)} />
      ))}
      {checks !== null ? (
        <tr className="border-t border-line text-muted-foreground" data-testid="cost-checks">
          <td className="py-1.5 pl-5">
            {`Project checks · ${checks.runs} full ${checks.runs === 1 ? "run" : "runs"}`}
          </td>
          <td className={NUM}>{checks.ms !== null ? timeWords(checks.ms) : ""}</td>
          <td className={NUM}>–</td>
          <td className={NUM}>$0</td>
        </tr>
      ) : null}
    </tbody>
  )
}

export function CostStepSection({
  step,
  helpers,
  checks,
  live,
  isOpen,
  folded,
  listed,
  onToggle,
  onFold,
  onList,
}: {
  step: TaskCost["steps"][number]
  helpers: CostHelper[]
  checks: NonNullable<TaskCost["checks"]> | null
  live?: FlowStepId
  isOpen: boolean
  folded: Set<string>
  listed: Set<string>
  onToggle: (step: FlowStepId) => void
  onFold: (key: string) => void
  onList: (key: string) => void
}) {
  const expandable = step.session !== null || helpers.length > 0 || checks !== null
  const shown = expandable && isOpen
  const swatch = step.step === live ? LIVE_COLOUR : STEP_COLOUR[step.step]
  return (
    <Fragment>
      <tbody>
        <tr className="border-t border-line font-medium">
          <td className="py-2">
            {expandable ? (
              <button
                type="button"
                className="flex cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left font-medium text-foreground @max-[400px]:gap-1 @max-[400px]:text-[11px]"
                aria-expanded={shown}
                onClick={() => onToggle(step.step)}
              >
                <span className="size-2 shrink-0 rounded-[2px]" style={{ background: swatch }} />
                {stepLabel(step)}
                {helpers.length > 0 ? (
                  <span className="text-[12px] font-normal text-dim">
                    {helpers.length} {helpers.length === 1 ? "helper" : "helpers"}
                  </span>
                ) : null}
                <ChevronDownIcon
                  className={`size-3.5 text-dim transition-transform ${shown ? "" : "-rotate-90"}`}
                />
              </button>
            ) : (
              <span className="flex items-center gap-2">
                <span className="size-2 shrink-0 rounded-[2px]" style={{ background: swatch }} />
                {stepLabel(step)}
              </span>
            )}
          </td>
          <td className={NUM}>{timeWords(step.ms)}</td>
          <td className={NUM}>{tokenWords(step.all)}</td>
          <td className={NUM}>{costWords(step)}</td>
        </tr>
      </tbody>
      {shown ? (
        <StepDetailRows
          step={step}
          helpers={helpers}
          checks={checks}
          folded={folded}
          listed={listed}
          onFold={onFold}
          onList={onList}
        />
      ) : null}
    </Fragment>
  )
}
