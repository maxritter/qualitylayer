// The marks Factories gives surfaces, triggers and kinds; a name in a file reads the one icon map.
import {
  BlocksIcon,
  CalendarClockIcon,
  ClipboardCheckIcon,
  CodeXmlIcon,
  FileCode2Icon,
  FileJsonIcon,
  FileTextIcon,
  GitPullRequestIcon,
  HammerIcon,
  LayersIcon,
  ListChecksIcon,
  ListTreeIcon,
  type LucideIcon,
  PlayIcon,
  ScanEyeIcon,
  ShieldCheckIcon,
  SparklesIcon,
  SquarePenIcon,
  TerminalIcon,
  WorkflowIcon,
} from "lucide-react"
import { ownValue } from "../../core/own-value.ts"
import type { CatalogKind, StageSurface } from "../../factory-contracts.ts"
import { resolvePrimitiveIcon } from "../components-protocol/primitives/icons.tsx"

export function iconByName(
  name: string | undefined,
  fallback: LucideIcon = BlocksIcon,
): LucideIcon {
  return resolvePrimitiveIcon(name) ?? fallback
}

const SURFACE_ICONS: Readonly<Record<StageSurface, LucideIcon>> = {
  plan: ListChecksIcon,
  build: HammerIcon,
  checks: ShieldCheckIcon,
  reviews: ScanEyeIcon,
  verify: ClipboardCheckIcon,
  stage: WorkflowIcon,
}

export function surfaceIcon(surface: StageSurface): LucideIcon {
  return SURFACE_ICONS[surface]
}

export function surfaceTone(surface: StageSurface): "plan" | "build" | "check" | "stage" {
  switch (surface) {
    case "plan":
      return "plan"
    case "build":
      return "build"
    case "checks":
    case "reviews":
    case "verify":
      return "check"
    case "stage":
      return "stage"
  }
}

/** The first line with a word in the trigger's name marks it. */
const TRIGGER_ICONS: ReadonlyArray<readonly [readonly string[], LucideIcon]> = [
  [["cron", "schedule"], CalendarClockIcon],
  [["github", "bitbucket", "pr"], GitPullRequestIcon],
  [["jira", "issue"], ListTreeIcon],
  [["cli", "terminal"], TerminalIcon],
  [["app", "manual", "task"], SquarePenIcon],
]

export function triggerIcon(providerOrLabel: string): LucideIcon {
  const lower = providerOrLabel.toLowerCase()
  const known = TRIGGER_ICONS.find(([words]) => words.some((word) => lower.includes(word)))
  return known?.[1] ?? PlayIcon
}

const CATALOG_ICONS: Readonly<Record<CatalogKind, LucideIcon>> = {
  "plan-block": ListChecksIcon,
  "build-block": HammerIcon,
  check: ShieldCheckIcon,
  review: ScanEyeIcon,
  "verify-block": ClipboardCheckIcon,
  stage: WorkflowIcon,
  skill: SparklesIcon,
  blueprint: LayersIcon,
}

export function catalogKindIcon(kind: CatalogKind): LucideIcon {
  return CATALOG_ICONS[kind]
}

const BLOCK_ICONS: Readonly<Record<string, LucideIcon>> = {
  check: ShieldCheckIcon,
  review: ScanEyeIcon,
  plan: ListChecksIcon,
  build: HammerIcon,
  verify: ClipboardCheckIcon,
}

/** A building block's mark by the family its ref names (`ql/check/…`). */
export const blockIcon = (ref: string): LucideIcon =>
  ownValue(BLOCK_ICONS, ref.split("/")[1]) ?? BlocksIcon

export function definitionFileIcon(relPath: string): LucideIcon {
  const lower = relPath.toLowerCase()
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return FileCode2Icon
  if (lower.endsWith(".json")) return FileJsonIcon
  if (lower.endsWith(".html")) return CodeXmlIcon
  if (lower.endsWith(".sh")) return TerminalIcon
  return FileTextIcon
}
