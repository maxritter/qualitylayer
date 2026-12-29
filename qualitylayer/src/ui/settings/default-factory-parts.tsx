// The parts New tasks, Repository overrides and Add override share: saving with a refusal, the
// factory options as a picker shows them, a value put back when its save is refused, and the
// catalog the three read.

import { FolderGit2Icon, MonitorIcon, PackageIcon, TriangleAlertIcon } from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import type { FactoryDiscoveryEntry } from "../../factory-contracts.ts"
import type { Project } from "../api.ts"
import type { PickOption } from "../ModelPick.tsx"
import { type DefaultOption, sharedNames } from "./default-factory-options.ts"

/** Saves a settings patch; a refusal answers with its reason (a string) or throws. */
export type SaveSetting = (patch: unknown) => unknown

/** The reason a save was refused, or null when it was kept. */
export async function persist(save: SaveSetting, patch: unknown): Promise<string | null> {
  try {
    const answer = await save(patch)
    return typeof answer === "string" && answer !== "" ? answer : null
  } catch (cause) {
    return cause instanceof Error && cause.message !== "" ? cause.message : "Not saved. Try again."
  }
}

export type FactoryCatalog = {
  /** The registered repositories; null while they are read. */
  projects: Project[] | null
  /** The task factories no repository holds, Standard first. */
  builtins: FactoryDiscoveryEntry[]
  /** One repository's choices for a saved value: built-ins, then its own once its list was read. */
  optionsFor: (projectId: string, saved: string | undefined) => DefaultOption[]
  /** Reads a repository's own factories once: a pinned row or the dialog's chosen repository. */
  read: (projectId: string) => void
  problem: string | null
  reload: () => void
}

const ICON = "size-3.5"
const ORIGIN_ICON: Record<DefaultOption["origin"], ReactNode> = {
  builtin: <PackageIcon className={ICON} />,
  personal: <MonitorIcon className={ICON} />,
  repo: <FolderGit2Icon className={ICON} />,
  missing: <TriangleAlertIcon className={ICON} />,
}
const ORIGIN_WORD: Record<DefaultOption["origin"], string> = {
  builtin: "Built-in",
  personal: "This computer",
  repo: "This repository's",
  missing: "Not available",
}

/**
 * The options as a picker shows them, each led by where it comes from. The computer's default is
 * marked by id; options that share a name say where they come from under it.
 */
export function pickOptions(options: readonly DefaultOption[], defaultId?: string): PickOption[] {
  const shared = sharedNames(options)
  return options.map((option) => ({
    id: option.id,
    name: option.name,
    icon: ORIGIN_ICON[option.origin],
    ...(option.origin === "missing"
      ? { note: "Not available" }
      : option.id === defaultId
        ? { note: "Current default" }
        : {}),
    ...(shared.has(option.name) && option.origin !== "missing"
      ? { hint: ORIGIN_WORD[option.origin] }
      : {}),
  }))
}

/** A value shown at once, put back when its save is refused. Answers the refusal, null when kept. */
export function useSavedChoice<T>(saved: T) {
  const [shown, setShown] = useState(saved)
  const [error, setError] = useState<string | null>(null)
  const seq = useRef(0)
  useEffect(() => setShown(saved), [saved])
  const choose = async (next: T, write: () => Promise<string | null>) => {
    const at = ++seq.current
    const before = shown
    setShown(next)
    setError(null)
    const refused = await write()
    if (refused === null || seq.current !== at) return refused
    setShown(before)
    setError(refused)
    return refused
  }
  return { shown, error, setError, choose }
}

export function RowProblem({ text, testId }: { text: string; testId: string }) {
  return (
    <span className="q-dft-err" role="alert" data-testid={testId}>
      <TriangleAlertIcon className="q-dft-err-ic size-3.5 shrink-0" aria-hidden="true" />
      {text}
    </span>
  )
}
