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
import { isPlan, type SharedPage } from "./open-shared/shared-page.ts"
import type { ProjectTarget } from "./ProjectPicker.tsx"
import { INITIAL_BRANCH_STATE, type LaunchBranchState } from "./run/LaunchBranch.tsx"

/** What the card starts from: the unfinished draft, or the page Open shared handed over. */
function firstWork(
  held: NewTaskDraft | null,
  given: SharedPage | null | undefined,
): { kind: "feature" | "bugfix"; shared: SharedPage | null; start: NewTaskStart } {
  return {
    kind: (held?.kind ?? given?.preview.type) === "bugfix" ? "bugfix" : "feature",
    shared: held?.shared ?? given ?? null,
    start: held?.start ?? (given && isPlan(given.preview) ? "existing" : "plan"),
  }
}

function firstWhere(
  { initialAgent, inApp, initialFactory }: NewTaskProps,
  held: NewTaskDraft | null,
  remembered: PlanningLaunch | undefined,
): "app" | "terminal" {
  if (initialAgent === "other") return "terminal"
  return inApp || initialFactory ? "app" : (held?.where ?? remembered?.runWhere ?? "app")
}

function firstAgent({ initialAgent }: NewTaskProps, held: NewTaskDraft | null) {
  return initialAgent && initialAgent !== "other" ? initialAgent : (held?.agent ?? null)
}

type Work = ReturnType<typeof firstWork>

/** What the card makes, and what that starts from. */
function useWork(props: NewTaskProps, chatCard: boolean, held: NewTaskDraft | null) {
  const [first] = useState<Work>(() => firstWork(held, props.initialShared))
  const [taskKind, setKind] = useState(first.kind)
  const [shared, setShared] = useState(first.shared)
  const [startMode, setStartMode] = useState(first.start)
  // A Chat and a Review card are their own kind: no Feature or Bugfix row, no kept draft.
  const ownKind = props.initialKind === "review" ? "review" : "chat"
  const kind: NewTaskKind = chatCard ? ownKind : taskKind
  return { taskKind, setKind, kind, shared, setShared, startMode, setStartMode }
}

export function useNewTaskFields(
  props: NewTaskProps,
  chatCard: boolean,
  held: NewTaskDraft | null,
  remembered: PlanningLaunch | undefined,
) {
  const [prompt, onPrompt] = useRequestText(
    chatCard ? (props.initialKind === "review" ? "review" : "chat") : null,
    props.prompt,
    props.onPrompt,
  )
  const work = useWork(props, chatCard, held)
  const { kind, startMode, shared } = work
  const [chosenWhere, setChosenWhere] = useState(() => firstWhere(props, held, remembered))
  const [files, setFiles] = useState<File[]>(held?.files ?? [])
  const [waiting, setWaiting] = useState<File[]>(held?.waiting ?? [])
  const [fileRevision, setFileRevision] = useState(0)
  const [asked, setAsked] = useState<DefaultsAgent | null>(() => firstAgent(props, held))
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
        ...(waiting.length > 0 ? { waiting } : {}),
        ...(shared ? { shared } : {}),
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
    waiting,
    shared,
    asked,
    picks,
    branchState,
    factoryId,
    factoryParams,
  ])
  return {
    prompt,
    onPrompt,
    ...work,
    chosenWhere,
    setChosenWhere,
    files,
    setFiles,
    waiting,
    setWaiting,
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
