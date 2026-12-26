// Settings › General (formerly Interaction, before that Workflow): which factory new tasks start
// with, then the personal and machine preferences. Workflow mechanics (approval cadence, handover,
// reviews, security scans) are Standard's defaults, one link away in New tasks. The standalone
// artifact agent is chosen in Models.

import {
  AppWindowIcon,
  BadgeCheckIcon,
  CloudIcon,
  DatabaseIcon,
  HardDriveIcon,
  MessageCircleQuestionMarkIcon,
  MessageSquarePlusIcon,
  PanelRightIcon,
  ScrollTextIcon,
  SquareTerminalIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { type ReactNode, useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import type { Advisories, Answers } from "../../core/config-values.ts"
import { requiredLines } from "../../core/required-parse.ts"
import type { FactoryBrowserApi } from "../../factory-contracts.ts"
import type { Api, Config, InstructionsText } from "../api.ts"
import { whenWords } from "./About.tsx"
import { NewTasksGroup, type SaveSetting } from "./DefaultFactories.tsx"
import { InstructionsSheet, requiredSummary } from "./Instructions.tsx"
import { Choice, SettingRow, SettingsGroup, SettingsMore } from "./Rows.tsx"

/** Your own instructions, in Your agent: line count, last saved time, and Edit sheet. */
function InstructionsRow({ api }: { api: Api }) {
  const [file, setFile] = useState<InstructionsText | null>(null)
  const [problem, setProblem] = useState(false)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let live = true
    Promise.resolve()
      .then(() => api.instructions())
      .then((found) => live && setFile(found))
      .catch(() => live && setProblem(true))
    return () => {
      live = false
    }
  }, [api])
  const edit = async () => {
    try {
      setFile(await api.instructions())
      setProblem(false)
      setOpen(true)
    } catch {
      setProblem(true)
    }
  }
  const lines = file === null ? 0 : file.text.trimEnd().split("\n").length
  const required = file === null ? [] : requiredLines(file.text)
  const says = requiredSummary(required)
  const where =
    file === null
      ? problem
        ? "Could not read your instructions. Try again."
        : "Reading your instructions…"
      : file.updated === 0
        ? "None yet. Personal coding rules followed in every task."
        : `${lines} ${lines === 1 ? "line" : "lines"}${says === null ? "" : ` · ${says}`} · saved ${whenWords(file.updated)}.`
  return (
    <SettingRow
      icon={<ScrollTextIcon className="size-[15px]" />}
      label="Your instructions"
      hint={where}
      testId="instructions-row"
    >
      <button
        type="button"
        className="q-btn"
        disabled={file === null && !problem}
        onClick={() => void edit()}
      >
        Edit
      </button>
      {file !== null ? (
        <InstructionsSheet
          open={open}
          onOpenChange={setOpen}
          title="Your instructions"
          intro="The agent follows these in every task, like an AGENTS.md. They never appear in your documents."
          text={file.text}
          base={file.updated}
          save={api.putInstructions}
          onSaved={setFile}
        />
      ) : null}
    </SettingRow>
  )
}

/** What "In my own agent" covers (Max, 11 November 2026). */
export const OWN_AGENT_HINT =
  "Your terminal, IDE or agent app: Claude Code, Antigravity, Codex, T3 Code, Orca…"

/** App or your own agent, each led by its icon. */
export const PLACES: { id: Answers; name: string; icon: ReactNode; hint?: string }[] = [
  { id: "app", name: "In the App", icon: <AppWindowIcon className="size-[13px]" /> },
  {
    id: "terminal",
    name: "In my own agent",
    icon: <SquareTerminalIcon className="size-[13px]" />,
    hint: OWN_AGENT_HINT,
  },
]

export type SavedPlace = Pick<Config, "answers" | "approvals" | "answerPlaceChosen">

/** Show effective defaults even before a preference was explicitly saved. */
export function placeOf(config: SavedPlace): {
  answers: Answers
  approvals: Answers
} {
  return { answers: config.answers, approvals: config.approvals ?? config.answers }
}

/** Keep the other row at its shown value so editing one row never moves both. */
export function placePatch(
  config: SavedPlace,
  row: "answers" | "approvals",
  next: Answers,
): Record<string, Answers> {
  const other = row === "answers" ? "approvals" : "answers"
  const kept = placeOf(config)[other]
  return { [row]: next, [other]: kept }
}

const ADVISORIES_SAY: Record<Advisories, string> = {
  online: "Changed lockfile package names and versions are checked against osv.dev.",
  local:
    "Checked on this computer; no package names are sent. Scans update the copy from Google's servers.",
}

export type LocalAdvisoryStatus = "ready" | "missing"

function SecurityDataGroup({
  config,
  localStatus = "ready",
  onChange,
  onRetryLocalAdvisories,
}: {
  config: Config
  localStatus?: LocalAdvisoryStatus
  onChange: (patch: unknown) => void
  onRetryLocalAdvisories?: () => Promise<void>
}) {
  const [retrying, setRetrying] = useState(false)
  const [retryError, setRetryError] = useState<string | null>(null)
  const advisories = config.securityScans.advisories
  const localMissing = advisories === "local" && localStatus === "missing"

  const retryDownload = async () => {
    if (!onRetryLocalAdvisories || retrying) return
    setRetrying(true)
    setRetryError(null)
    try {
      await onRetryLocalAdvisories()
    } catch (cause) {
      setRetryError(
        cause instanceof Error ? cause.message : "Could not fetch local copy. Try again.",
      )
    } finally {
      setRetrying(false)
    }
  }

  return (
    <SettingsGroup title="Security data" testId="security-data-group">
      <SettingRow
        icon={<DatabaseIcon className="size-[15px]" />}
        label="Dependency advisories"
        hint={ADVISORIES_SAY[advisories]}
        testId="dependency-advisories"
        below={
          localMissing ? (
            <div
              className="q-advisory-recovery"
              role="alert"
              data-testid="advisories-local-missing"
            >
              <TriangleAlertIcon className="size-3.5 shrink-0" aria-hidden="true" />
              <span>
                Local advisory database is missing. Scans stay offline until you download it or
                switch to osv.dev.
                {retryError ? ` ${retryError}` : ""}
              </span>
              <span className="q-advisory-recovery-actions">
                {onRetryLocalAdvisories ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={retrying}
                    onClick={() => void retryDownload()}
                  >
                    {retrying ? "Downloading…" : "Download local copy"}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => onChange({ securityScans: { advisories: "online" } })}
                >
                  Use osv.dev
                </Button>
              </span>
            </div>
          ) : undefined
        }
      >
        <Choice
          label="Dependency advisories"
          testId="dependency-advisories-choice"
          value={advisories}
          options={[
            { id: "online", name: "osv.dev", icon: <CloudIcon className="size-[13px]" /> },
            { id: "local", name: "Local copy", icon: <HardDriveIcon className="size-[13px]" /> },
          ]}
          onChange={(next) => onChange({ securityScans: { advisories: next } })}
        />
      </SettingRow>
      <SettingsMore summary="What each scan covers">
        <p className="q-sg-foot">
          Secrets (Betterleaks), vulnerable packages (OSV-Scanner on lockfiles), GitHub workflows
          (zizmor), and code checks (OpenGrep) run at 0 model tokens. With osv.dev, only package
          names and versions leave this computer. The local copy is about 250 MB, and a scan updates
          it.
        </p>
      </SettingsMore>
    </SettingsGroup>
  )
}

export function InteractionTab({
  config,
  onChange,
  api,
  factoryApi,
  defaultFactory,
  onDefaultFactory,
  localAdvisoryStatus = "ready",
  onRetryLocalAdvisories,
}: {
  config: Config
  /** Saves a patch; a refused save answers with its reason, which New tasks shows beside its row. */
  onChange: SaveSetting
  /** The App's API: Your instructions reads and saves through it, New tasks lists the repositories. */
  api?: Api
  factoryApi?: Pick<FactoryBrowserApi, "list">
  /** Kept for callers; New tasks lists every registered repository itself. */
  projectId?: string
  defaultFactory?: string
  onDefaultFactory?: (factoryId: string) => void
  localAdvisoryStatus?: LocalAdvisoryStatus
  onRetryLocalAdvisories?: () => Promise<void>
}) {
  const { answers, approvals } = placeOf(config)

  return (
    <div className="q-sgs" data-testid="general-settings">
      <NewTasksGroup
        config={config}
        onChange={onChange}
        api={api}
        factoryApi={factoryApi}
        defaultFactory={defaultFactory}
        onDefaultFactory={onDefaultFactory}
      />

      <SettingsGroup title="Your agent" testId="in-your-agent">
        <SettingRow
          icon={<MessageSquarePlusIcon className="size-[15px]" />}
          label="Offer QualityLayer"
          hint="Your agent asks once when you ask it to plan without naming QualityLayer."
          stay
        >
          <Switch
            checked={config.offerWorkflow}
            aria-label="Offer QualityLayer"
            onCheckedChange={(offerWorkflow) => onChange({ offerWorkflow })}
          />
        </SettingRow>
        {api !== undefined ? <InstructionsRow api={api} /> : null}
        <SettingRow
          icon={<MessageCircleQuestionMarkIcon className="size-[15px]" />}
          label="Answer questions in"
          hint="For tasks started in your own agent. You can always answer in the App."
        >
          <Choice
            label="Answer questions in"
            value={answers}
            options={PLACES}
            onChange={(next) => onChange(placePatch(config, "answers", next))}
          />
        </SettingRow>
        <SettingRow
          icon={<BadgeCheckIcon className="size-[15px]" />}
          label="Approve in"
          hint="You can approve in either place. The first approval counts."
        >
          <Choice
            label="Approve in"
            value={approvals}
            options={PLACES}
            onChange={(next) => onChange(placePatch(config, "approvals", next))}
          />
        </SettingRow>
        <SettingRow
          icon={<PanelRightIcon className="size-[15px]" />}
          label="Panel in Herdr"
          hint="Adds the QualityLayer side panel and toggle button to Herdr Desktop."
          testId="herdr-panel"
          stay
        >
          <Switch
            checked={config.herdr !== "off"}
            aria-label="Panel in Herdr"
            onCheckedChange={(on) => onChange({ herdr: on ? "on" : "off" })}
          />
        </SettingRow>
      </SettingsGroup>

      <SecurityDataGroup
        config={config}
        localStatus={localAdvisoryStatus}
        onChange={onChange}
        onRetryLocalAdvisories={onRetryLocalAdvisories}
      />
    </div>
  )
}
