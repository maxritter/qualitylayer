// The right-hand Config panel of the Studio. Runs and Refine live once, in the page header (P1-23);
// here they appear only in context: recent runs of the selected stage and "Refine this stage…".
// Hosts Preview stage, building blocks and custom components (with challenge-backed consent),
// memory policy, roles on this computer, and Copy/Eject, which open a confirmation first.
import {
  BlocksIcon,
  BotIcon,
  BrainIcon,
  CircleOffIcon,
  CopyIcon,
  EyeIcon,
  FileTextIcon,
  GitBranchIcon,
  HistoryIcon,
  InfoIcon,
  LayersIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  UsersIcon,
  XIcon,
} from "lucide-react"
import type { ReactElement, ReactNode } from "react"
import { useContext, useState } from "react"
import type {
  ComponentBrowserApi,
  ComponentCapability,
  ComponentConsentChallenge,
  ComponentDescriptor,
  ComponentGrant,
  ComponentScope,
  FactoryRunRow,
  FactorySpec,
  FactoryStageDef,
  FactoryTeammateReadiness,
  MemoryStagePolicy,
} from "../../factory-contracts.ts"
import { Button } from "../components/ui/button.tsx"
import { Disclosure } from "../kit/Fold.tsx"
import { FactoryPageSections } from "./FactoryPageSections.tsx"
import { FactoryParamsControls } from "./FactoryParamsControls.tsx"
import { FactoryRoles, RoleAgent } from "./FactoryRoles.tsx"
import {
  describeMemoryPolicy,
  gitStateLabel,
  plural,
  stageTelemetrySummary,
} from "./factory-helpers.ts"
import {
  blockIcon,
  catalogKindIcon,
  iconByName,
  surfaceIcon,
  surfaceTone,
} from "./factory-icons.ts"
import { FactoryPagesContext } from "./factory-pages.ts"
import { blockName, runsWithoutAgent, stageLine, stageRunner } from "./factory-words.ts"

export type FactoryInspectorProps = {
  scope: ComponentScope
  spec: FactorySpec
  readiness: FactoryTeammateReadiness
  runs: readonly FactoryRunRow[]
  components: readonly ComponentDescriptor[]
  grants: readonly ComponentGrant[]
  grantsEpoch: number
  componentsApi: ComponentBrowserApi
  selectedStageId: string | null
  onSelectStage: (stageId: string | null) => void
  onPreviewStage: (stage: FactoryStageDef) => void
  /** Opens Runs, filtered to a stage when one is given. */
  onOpenAllRuns: (stageId?: string) => void
  onOpenDefinitionFile: (relPath: string) => void
  onNewComponent: () => void
  /** Opens the agent beside the drawing, on the selected stage. */
  onAsk: () => void
  /** Standard's Config (personal or repository defaults) replaces the generic parameters. */
  standardConfig?: ReactNode
  /** What a preview factory has not proven yet, in one sentence. */
  preview?: string
  /** An agent's draft is drawn: its values are changed by asking, not here. */
  locked?: boolean
  onParamChange: (id: string, value: string | boolean | number) => void
  paramValues: Readonly<Record<string, string | boolean | number>>
  onMemoryPolicyChange?: (stageId: string, policy: MemoryStagePolicy) => void
  hasUnsavedDraft?: boolean
  onSaveDraft?: () => Promise<void>
  onEjectOrCopy: (mode: "copy" | "eject") => Promise<void>
  onGrantsUpdated: (nextEpoch: number, grant?: ComponentGrant) => void
}

/** What a building block still needs from the person; one that ships with QualityLayer needs nothing. */
const TRUST_WORDS: Partial<Record<ComponentDescriptor["trust"], string>> = {
  allowed: "Allowed here",
  "needs-consent": "Asks first",
  drifted: "Changed since you allowed it",
  unresolved: "Not found",
}

const MEMORY_CHOICES = [
  ["auto", "Auto", SparklesIcon],
  ["read-only", "Read-only", EyeIcon],
  ["off", "Off", CircleOffIcon],
] as const

type Block = { id: string; ref: string; name: string }

/** A stage's building block; the factory's own label names it where it has one. */
const block = (ref: string, id = ref, label?: string): Block => ({
  id,
  ref,
  name: label ?? blockName(ref),
})

export function FactoryInspector({
  scope,
  spec,
  readiness,
  runs,
  components,
  grantsEpoch,
  componentsApi,
  selectedStageId,
  onSelectStage,
  onPreviewStage,
  onOpenAllRuns,
  onOpenDefinitionFile,
  onNewComponent,
  onAsk,
  onParamChange,
  paramValues,
  onMemoryPolicyChange,
  hasUnsavedDraft = false,
  onSaveDraft,
  onEjectOrCopy,
  onGrantsUpdated,
  standardConfig,
  preview,
  locked = false,
}: FactoryInspectorProps): ReactElement {
  const pages = useContext(FactoryPagesContext)
  const [savingDraft, setSavingDraft] = useState(false)
  const [customizeMemory, setCustomizeMemory] = useState(false)
  const [busyConsentId, setBusyConsentId] = useState<string | null>(null)
  const [pendingChallenge, setPendingChallenge] = useState<
    (ComponentConsentChallenge & { componentId: string }) | null
  >(null)
  const [consentError, setConsentError] = useState<string | null>(null)
  const [ejecting, setEjecting] = useState(false)

  const stage = selectedStageId ? (spec.blueprint.stages[selectedStageId] ?? null) : null
  const compByRef = new Map<string, ComponentDescriptor>(components.map((c) => [c.ref, c]))

  async function startConsent(comp: ComponentDescriptor) {
    setBusyConsentId(comp.ref)
    setConsentError(null)
    try {
      const caps: ComponentCapability[] =
        comp.capabilities.length > 0 ? [...comp.capabilities] : ["prompt"]
      const challenge = await componentsApi.prepareConsent(scope, {
        kind: "component",
        id: comp.ref,
        digest: comp.digest,
        capabilities: caps,
        expectedEpoch: grantsEpoch,
      })
      setPendingChallenge({ ...challenge, componentId: comp.ref })
    } catch (err) {
      setConsentError(err instanceof Error ? err.message : "Could not prepare confirmation.")
    } finally {
      setBusyConsentId(null)
    }
  }

  async function confirmPendingConsent() {
    if (!pendingChallenge) return
    setBusyConsentId(pendingChallenge.componentId)
    setConsentError(null)
    try {
      const res = await componentsApi.confirmConsent(scope, {
        challenge: pendingChallenge.challenge,
        digest: pendingChallenge.digest,
        expectedEpoch: grantsEpoch,
      })
      setPendingChallenge(null)
      onGrantsUpdated(res.epoch, res.grant)
    } catch (err) {
      setConsentError(err instanceof Error ? err.message : "Confirmation failed.")
    } finally {
      setBusyConsentId(null)
    }
  }

  function renderBlockList(title: string, blocks: readonly Block[], shownConsent: Set<string>) {
    if (blocks.length === 0) return null
    return (
      <div className="fac-blk-group" key={title}>
        <span className="fac-blk-title">{title}</span>
        <ul className="fac-blk-list">
          {blocks.map(({ id, ref, name }) => {
            const desc = compByRef.get(ref)
            const Icon = desc ? catalogKindIcon(desc.kind) : blockIcon(ref)
            const needsHumanConsent =
              desc && (desc.trust === "needs-consent" || desc.trust === "drifted")
            const showConsent = Boolean(needsHumanConsent && !shownConsent.has(ref))
            if (showConsent) shownConsent.add(ref)
            const isPendingHere = pendingChallenge?.componentId === ref

            return (
              <li key={id} className="fac-blk-row">
                <div className="fac-blk-main">
                  <Icon size={13} aria-hidden="true" />
                  <span title={ref}>{name}</span>
                  {desc && TRUST_WORDS[desc.trust] ? (
                    <span className="fac-kind fac-blk-trust">{TRUST_WORDS[desc.trust]}</span>
                  ) : null}
                </div>

                {showConsent && desc ? (
                  isPendingHere && pendingChallenge ? (
                    <div className="fac-consent-row" data-testid={`consent-confirm-${ref}`}>
                      <span>{pendingChallenge.summary}</span>
                      <Button
                        size="xs"
                        variant="default"
                        disabled={busyConsentId === ref}
                        onClick={confirmPendingConsent}
                      >
                        {busyConsentId === ref ? "Confirming…" : "Confirm on this computer"}
                      </Button>
                      <Button size="xs" variant="ghost" onClick={() => setPendingChallenge(null)}>
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <div className="fac-consent-row">
                      <span>
                        Uses {desc.capabilities.join(", ") || "a prompt"}. You allow it once.
                      </span>
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={busyConsentId === ref}
                        onClick={() => startConsent(desc)}
                      >
                        <ShieldCheckIcon size={12} aria-hidden="true" />
                        <span>
                          {busyConsentId === ref ? "Preparing…" : "Allow on this computer"}
                        </span>
                      </Button>
                    </div>
                  )
                ) : null}
              </li>
            )
          })}
        </ul>
      </div>
    )
  }

  function stageRunCount(stageId: string): number {
    return runs.filter((r) => r.attempts.some((a) => a.stageId === stageId)).length
  }

  function renderStageConfig(s: FactoryStageDef) {
    const Icon = iconByName(s.icon, surfaceIcon(s.surface))
    const telemetry = stageTelemetrySummary(runs, s.id)
    const mem = describeMemoryPolicy(s.memory)
    const memObj = typeof s.memory === "object" ? s.memory : null
    const suite = s.suite ? spec.suites[s.suite] : undefined
    const checks = (suite?.steps ?? []).map((step) =>
      block(
        step.kind === "component"
          ? step.component
          : step.kind === "builtin"
            ? `ql/check/${step.use}`
            : `local/${step.id}`,
        step.id,
        step.label,
      ),
    )
    // Two reviews can ask the same kind of question; the factory's own label tells them apart.
    const reviews = (s.parallel ?? []).map((id) => {
      const review = spec.reviews[id]
      const ref = review?.component ?? (review ? `ql/review/${review.kind}` : id)
      return block(ref, id, review?.label)
    })
    const page = pages?.page(s.id) ?? null
    // A factory's own page holds its sections and their building blocks.
    const planBlocks = (page?.from === "factory" ? [] : (s.planSections ?? [])).map((edit) =>
      block(
        edit.op === "component"
          ? edit.component
          : edit.op === "add"
            ? `custom:${edit.id}`
            : edit.target,
      ),
    )
    const buildBlocks = (s.buildBlocks ?? []).map((ref) => block(ref))
    const verifyBlocks = (s.verifyBlocks ?? []).map((ref) => block(ref))
    const hasAnyBlocks =
      planBlocks.length > 0 ||
      buildBlocks.length > 0 ||
      checks.length > 0 ||
      reviews.length > 0 ||
      verifyBlocks.length > 0 ||
      Boolean(s.component)

    const shownConsent = new Set<string>()
    const binding = readiness.bindings.find((b) => b.stageId === s.id || b.workerId === s.worker)

    return (
      <>
        <div className="fac-insp-head">
          <span className="fac-bp-ic" data-tone={surfaceTone(s.surface)}>
            <Icon size={15} aria-hidden="true" />
          </span>
          <div className="fac-insp-head-txt">
            <b>{s.displayName}</b>
            <small>{stageLine(s) ?? stageRunner(s)}</small>
          </div>
          <Button
            size="icon-sm"
            variant="ghost"
            style={{ marginLeft: "auto" }}
            aria-label="Back to factory overview"
            onClick={() => onSelectStage(null)}
          >
            <XIcon size={14} aria-hidden="true" />
          </Button>
        </div>

        <div className="fac-insp-actions">
          <Button size="sm" variant="outline" onClick={() => onPreviewStage(s)}>
            <EyeIcon size={13} aria-hidden="true" />
            <span>Stage details</span>
          </Button>
          {s.promptFile ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (s.promptFile) onOpenDefinitionFile(s.promptFile)
              }}
            >
              <FileTextIcon size={13} aria-hidden="true" />
              <span>Prompt</span>
            </Button>
          ) : null}
        </div>
        <div className="fac-insp-ctx">
          <button type="button" className="fac-inline-link" onClick={() => onOpenAllRuns(s.id)}>
            <HistoryIcon size={12} aria-hidden="true" />
            {plural(stageRunCount(s.id), "run")}
            {telemetry ? ` · ${telemetry}` : ""}
          </button>
          <button type="button" className="fac-inline-link" onClick={onAsk}>
            <BotIcon size={12} aria-hidden="true" />
            Refine this stage…
          </button>
        </div>

        {consentError ? (
          <div style={{ padding: "0 14px 10px" }}>
            <div className="fac-error">{consentError}</div>
          </div>
        ) : null}

        {pages && page ? (
          <Disclosure
            className="fac-insp-disc"
            open
            head={
              <>
                <FileTextIcon size={14} aria-hidden="true" />
                <span>Page</span>
              </>
            }
          >
            <FactoryPageSections
              page={page}
              places={pages.places(s.id)}
              onEdit={(place) => pages.onEdit(s.id, place)}
              onRemove={(place) => pages.onRemove(s.id, place)}
            />
          </Disclosure>
        ) : null}

        <Disclosure
          className="fac-insp-disc"
          open
          head={
            <>
              <BlocksIcon size={14} aria-hidden="true" />
              <span>Building blocks</span>
            </>
          }
        >
          <div className="fac-insp-section-body">
            {s.component ? renderBlockList("Its page", [block(s.component)], shownConsent) : null}
            {renderBlockList("Plan sections", planBlocks, shownConsent)}
            {renderBlockList("Build blocks", buildBlocks, shownConsent)}
            {renderBlockList("Checks", checks, shownConsent)}
            {renderBlockList("Reviews", reviews, shownConsent)}
            {renderBlockList("Verify & ship", verifyBlocks, shownConsent)}
            {!hasAnyBlocks ? <p className="fac-note">Nothing added to this stage.</p> : null}
            <Button size="xs" variant="outline" onClick={onNewComponent}>
              <BlocksIcon size={12} aria-hidden="true" />
              <span>New building block…</span>
            </Button>
          </div>
        </Disclosure>

        <Disclosure
          className="fac-insp-disc"
          open
          head={
            <>
              <BrainIcon size={14} aria-hidden="true" />
              <span>Memory</span>
            </>
          }
        >
          <div className="fac-insp-section-body">
            <fieldset className="fac-seg" aria-label="Memory policy">
              {MEMORY_CHOICES.map(([option, label, MemoryIcon]) => (
                <button
                  key={option}
                  type="button"
                  className="fac-seg-btn"
                  aria-pressed={mem.mode === option}
                  disabled={spec.builtIn || !onMemoryPolicyChange}
                  onClick={() => onMemoryPolicyChange?.(s.id, option)}
                >
                  <MemoryIcon size={13} aria-hidden="true" />
                  {label}
                </button>
              ))}
            </fieldset>
            <p className="fac-note">{mem.summary}</p>
            <button
              type="button"
              className="fac-inline-link"
              style={{ width: "fit-content", fontSize: 12 }}
              onClick={() => setCustomizeMemory((prev) => !prev)}
            >
              {customizeMemory ? "Hide memory details" : "Customize"}
            </button>
            {customizeMemory ? (
              <dl className="fac-kv">
                <dt>Read</dt>
                <dd>
                  <code>{JSON.stringify(memObj ? memObj.read : mem.mode !== "off")}</code>
                </dd>
                <dt>Capture</dt>
                <dd>
                  <code>{String(memObj ? memObj.capture : mem.mode === "auto")}</code>
                </dd>
                <dt>Maintain</dt>
                <dd>
                  <code>{String(memObj ? memObj.maintain : mem.mode === "auto")}</code>
                </dd>
              </dl>
            ) : null}
          </div>
        </Disclosure>

        <Disclosure
          className="fac-insp-disc"
          open
          head={
            <>
              <BotIcon size={14} aria-hidden="true" />
              <span>Who runs it</span>
            </>
          }
        >
          <div className="fac-insp-section-body">
            <dl className="fac-kv">
              <dt>Role</dt>
              <dd>{stageRunner(s)}</dd>
              {runsWithoutAgent(s) ? null : (
                <>
                  <dt>Here</dt>
                  <dd>
                    <RoleAgent binding={binding} />
                  </dd>
                </>
              )}
            </dl>
          </div>
        </Disclosure>
      </>
    )
  }

  function renderFactoryConfig() {
    const canEject = Boolean(spec.extendsRef) && !spec.builtIn

    return (
      <>
        <Disclosure
          className="fac-insp-disc"
          open
          head={
            <>
              <InfoIcon size={14} aria-hidden="true" />
              <span>About</span>
            </>
          }
        >
          <div className="fac-insp-section-body">
            <p className="fac-note">{spec.description ?? "This factory has no description yet."}</p>
            {preview ? (
              <p className="fac-note">
                <b>Preview.</b> {preview}
              </p>
            ) : null}
            {canEject ? (
              <div className="fac-consent-row">
                <span className="fac-src-chip">
                  <LayersIcon size={12} aria-hidden="true" />
                  <span>Builds on {blockName(spec.extendsRef ?? "")}</span>
                </span>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={ejecting}
                  onClick={async () => {
                    setEjecting(true)
                    try {
                      await onEjectOrCopy("eject")
                    } finally {
                      setEjecting(false)
                    }
                  }}
                >
                  <CopyIcon size={12} aria-hidden="true" />
                  <span>Eject to full copy…</span>
                </Button>
              </div>
            ) : null}
          </div>
        </Disclosure>

        {Object.keys(spec.parameters).length > 0 ? (
          <Disclosure
            className="fac-insp-disc"
            open={spec.builtIn}
            head={
              <>
                <SlidersHorizontalIcon size={14} aria-hidden="true" />
                <span>{spec.builtIn ? "Defaults" : "Parameters"}</span>
              </>
            }
          >
            <div className="fac-insp-section-body">
              <FactoryParamsControls
                parameters={spec.parameters}
                values={paramValues}
                onChange={onParamChange}
                scope="all"
                disabled={spec.builtIn || locked}
              />
              {spec.builtIn ? (
                <p className="fac-note">New task sets these for one task. A copy keeps your own.</p>
              ) : null}
            </div>
          </Disclosure>
        ) : null}

        <Disclosure
          className="fac-insp-disc"
          open
          head={
            <>
              <UsersIcon size={14} aria-hidden="true" />
              <span>Roles on this computer</span>
            </>
          }
        >
          <div className="fac-insp-section-body">
            <FactoryRoles bindings={readiness.bindings} />
          </div>
        </Disclosure>

        {spec.builtIn ? null : (
          <Disclosure
            className="fac-insp-disc"
            open
            head={
              <>
                <GitBranchIcon size={14} aria-hidden="true" />
                <span>Where it lives</span>
              </>
            }
          >
            <div className="fac-insp-section-body">
              <dl className="fac-kv">
                <dt>Folder</dt>
                <dd className="fac-path-wrap">
                  <code>
                    {(spec.relDir ?? "").split("/").map((seg, i, arr) => (
                      <span key={`${arr.slice(0, i + 1).join("/")}`}>
                        {seg}
                        {i < arr.length - 1 ? (
                          <>
                            /<wbr />
                          </>
                        ) : null}
                      </span>
                    ))}
                  </code>
                </dd>
                <dt>Git</dt>
                <dd>{gitStateLabel(readiness.gitVisibility.overall)}</dd>
              </dl>
              {canEject ? null : (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => onOpenDefinitionFile("factory.yaml")}
                >
                  Open factory.yaml
                </Button>
              )}
            </div>
          </Disclosure>
        )}
      </>
    )
  }

  return (
    <aside className="fac-insp" aria-label="Factory inspector" data-testid="factory-inspector">
      <div className="fac-insp-body">
        {hasUnsavedDraft && onSaveDraft ? (
          <div className="fac-consent-row" style={{ margin: "10px 12px 0" }}>
            <span>Unsaved changes</span>
            <Button
              size="xs"
              variant="default"
              style={{ marginLeft: "auto" }}
              disabled={savingDraft}
              onClick={async () => {
                setSavingDraft(true)
                try {
                  await onSaveDraft()
                } finally {
                  setSavingDraft(false)
                }
              }}
            >
              {savingDraft ? "Saving…" : "Save"}
            </Button>
          </div>
        ) : null}
        {standardConfig ? (
          <>
            {standardConfig}
            {stage ? (
              <Disclosure
                className="fac-insp-disc"
                head={
                  <>
                    <BlocksIcon size={14} aria-hidden="true" />
                    <span>{stage.displayName} details</span>
                  </>
                }
              >
                {renderStageConfig(stage)}
              </Disclosure>
            ) : null}
          </>
        ) : stage ? (
          renderStageConfig(stage)
        ) : (
          renderFactoryConfig()
        )}
      </div>
    </aside>
  )
}
