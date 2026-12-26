// What the New task card holds while it is filled in: the words, files, agent, repository, branch and
// factory chosen so far, kept as the unfinished draft.

import { useEffect, useState } from "react"
import type { DefaultsAgent, PlanningDefaults, PlanningLaunch } from "../core/config-values.ts"
import type { NewTaskKind, NewTaskStart } from "./new-task-copy.tsx"
import type { NewTaskProps } from "./new-task-model.ts"
import {
  firstTarget,
  type NewTaskDraft,
  unfinishedNewTaskDraft,
  useRequestText,
} from "./new-task-state.ts"
import type { ProjectTarget } from "./ProjectPicker.tsx"
import { INITIAL_BRANCH_STATE, type LaunchBranchState } from "./run/LaunchBranch.tsx"

export function useNewTaskFields(
  props: NewTaskProps,
  chatCard: boolean,
  held: NewTaskDraft | null,
  remembered: PlanningLaunch | undefined,
) {
  const [prompt, onPrompt] = useRequestText(chatCard, props.prompt, props.onPrompt)
  const [taskKind, setKind] = useState<"feature" | "bugfix">(
    held?.kind === "bugfix" ? "bugfix" : "feature",
  )
  // A Chat and a Review card are their own kind: no Feature or Bugfix row, no kept draft.
  const kind: NewTaskKind = chatCard
    ? props.initialKind === "review"
      ? "review"
      : "chat"
    : taskKind
  const [startMode, setStartMode] = useState<NewTaskStart>(held?.start ?? "plan")
  const [chosenWhere, setChosenWhere] = useState<"app" | "terminal">(
    props.initialAgent === "other"
      ? "terminal"
      : props.inApp || props.initialFactory
        ? "app"
        : (held?.where ?? remembered?.runWhere ?? "app"),
  )
  const [files, setFiles] = useState<File[]>(held?.files ?? [])
  const [fileRevision, setFileRevision] = useState(0)
  const [asked, setAsked] = useState<DefaultsAgent | null>(
    props.initialAgent && props.initialAgent !== "other"
      ? props.initialAgent
      : (held?.agent ?? null),
  )
  const [picks, setPicks] = useState<Partial<Record<DefaultsAgent, Partial<PlanningDefaults>>>>(
    held?.picks ?? {},
  )
  const [target, setTarget] = useState<ProjectTarget | null>(() =>
    firstTarget(props.projects, props.project, props.selectedTarget),
  )
  const [branchState, setBranchState] = useState<LaunchBranchState>(
    held?.branch ?? { ...INITIAL_BRANCH_STATE, works: remembered?.works ?? "checkout" },
  )
  const [factoryId, setFactoryId] = useState<string>(
    props.initialFactory?.id ?? held?.factoryId ?? "",
  )
  const [factoryParams, setFactoryParams] = useState<Record<string, string | boolean | number>>(
    // Kept overrides belong to the factory they were made for.
    (props.initialFactory?.id ?? held?.factoryId) === held?.factoryId
      ? (held?.factoryParams ?? {})
      : {},
  )
  useEffect(() => {
    if (chatCard) return
    props.onDraft?.(
      unfinishedNewTaskDraft(prompt, {
        request: prompt,
        where: chosenWhere,
        kind,
        start: startMode,
        files,
        agent: asked,
        picks,
        branch: branchState,
        ...(factoryId ? { factoryId } : {}),
        ...(Object.keys(factoryParams).length > 0 ? { factoryParams } : {}),
      }),
    )
  }, [
    chatCard,
    props.onDraft,
    prompt,
    chosenWhere,
    kind,
    startMode,
    files,
    asked,
    picks,
    branchState,
    factoryId,
    factoryParams,
  ])
  return {
    prompt,
    onPrompt,
    taskKind,
    setKind,
    kind,
    startMode,
    setStartMode,
    chosenWhere,
    setChosenWhere,
    files,
    setFiles,
    fileRevision,
    setFileRevision,
    asked,
    setAsked,
    picks,
    setPicks,
    target,
    setTarget,
    branchState,
    setBranchState,
    factoryId,
    setFactoryId,
    factoryParams,
    setFactoryParams,
  }
}
