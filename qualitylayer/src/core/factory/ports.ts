// Frozen Wave 2A engine & component ports implemented by WS1 and consumed by WS2/CLI/UI.
import type { Ctx } from "../../ctx.ts"
import type {
  ComponentCheckRecord,
  ComponentDataSource,
  ComponentDescriptor,
  ComponentDraftPayload,
  ComponentKind,
  ComponentRef,
  ComponentRenderSpec,
  ComponentResultFormat,
  ComponentScope,
  FactoryDiagnostic,
  FactoryDiscoveryEntry,
  FactoryDraftPayload,
  FactoryLaunchSelection,
  FactoryRef,
  FactorySpec,
  FactoryStructuralInsight,
  FactoryTeammateReadiness,
  FindingSeverity,
  MigrationResult,
  PlanSectionEdit,
  ResolvedFactoryRun,
  ResolvedPlanLayout,
  ReviewFindingClass,
} from "../../factory-contracts.ts"

export type FactoryEnginePort = {
  discoverFactories(
    ctx: Ctx,
    checkoutRoot: string,
    repoId: string,
  ): Promise<{ checkoutId: string; entries: FactoryDiscoveryEntry[] }>
  loadFactory(
    ctx: Ctx,
    ref: FactoryRef,
  ): Promise<{
    spec: FactorySpec
    treeDigest: string
    rawFiles: Record<string, { content: string; sha256: string }>
  }>
  validateFactoryDraft(
    ctx: Ctx,
    draft: FactoryDraftPayload,
  ): Promise<{ valid: boolean; diagnostics: FactoryDiagnostic[]; spec?: FactorySpec }>
  resolveReadiness(ctx: Ctx, selection: FactoryLaunchSelection): Promise<FactoryTeammateReadiness>
  resolvePlanLayout(input: {
    taskType: "feature" | "bugfix"
    edits: readonly PlanSectionEdit[]
    verifyProvesAcceptance: boolean
  }): ResolvedPlanLayout
  pinFactoryClosure(
    ctx: Ctx,
    selection: FactoryLaunchSelection,
    trigger: ResolvedFactoryRun["trigger"],
  ): Promise<ResolvedFactoryRun>
  migrateLegacyConfig(input: {
    rawBytes: Uint8Array | null
    home: string
    now: number
  }): Promise<MigrationResult>
  scaffoldFactory(
    ctx: Ctx,
    input: {
      ref: FactoryRef
      mode: "overlay" | "custom" | "eject"
      template?: "standard" | "delivery" | "hotfix" | "watcher"
    },
  ): Promise<FactoryDraftPayload>
  detectInsights(runs: readonly ResolvedFactoryRun[]): FactoryStructuralInsight[]
}

export type ComponentEnginePort = {
  listComponents(
    ctx: Ctx,
    checkoutRoot: string,
    scope: ComponentScope,
  ): Promise<ComponentDescriptor[]>
  loadComponent(
    ctx: Ctx,
    scope: ComponentScope,
    ref: ComponentRef,
  ): Promise<{
    descriptor: ComponentDescriptor
    treeDigest: string
    rawFiles: Record<string, { content: string; sha256: string }>
  }>
  validateComponentDraft(
    ctx: Ctx,
    draft: ComponentDraftPayload,
  ): Promise<{ valid: boolean; diagnostics: FactoryDiagnostic[]; descriptor?: ComponentDescriptor }>
  scaffoldComponent(
    ctx: Ctx,
    input: {
      scope: ComponentScope
      kind: ComponentKind
      name: string
      tier?: 1 | 2
      from?: ComponentRef
    },
  ): Promise<ComponentDraftPayload>
  useComponent(
    ctx: Ctx,
    input: {
      ref: FactoryRef
      component: ComponentRef
      as?: string
      anchor?: { side: "after" | "before"; target: string }
      with?: Readonly<Record<string, string | boolean | number>>
    },
  ): Promise<FactoryDraftPayload>
  readCheckOutput(input: {
    stepId: string
    component: ComponentRef | null
    componentDigest: string | null
    point: ComponentCheckRecord["point"]
    format: ComponentResultFormat
    output: string
    exitCode: number | null
    timedOut: boolean
    outputExceeded: boolean
    elapsedMs: number
    root: string
    defaultClassification: ReviewFindingClass
    failOn: FindingSeverity
    candidateDigest: string
  }): ComponentCheckRecord
  resolveSectionData(input: {
    render: ComponentRenderSpec
    source: ComponentDataSource
    markdown: string
    file: string | null
  }): { data: unknown | null; fallbackMarkdown: string; diagnostics: FactoryDiagnostic[] }
}
