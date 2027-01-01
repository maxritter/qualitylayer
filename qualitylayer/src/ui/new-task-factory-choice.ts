// The factory a New task card starts on: which one applies to this card and repository, whether it may
// start yet, and what the start sends for it.

import { useEffect } from "react"
import { reviewTarget } from "../core/review/review-only.ts"
import {
  type FactoryLaunchSelection,
  type FactorySpec,
  STANDARD_FACTORY_ID,
} from "../factory-contracts.ts"
import { factoryApi as defaultFactoryApi } from "./api-factories.ts"
import { useTaskFactory } from "./new-task-factory.ts"
import type { useNewTaskFields } from "./new-task-fields.ts"
import type { NewTaskProps } from "./new-task-model.ts"

type Fields = ReturnType<typeof useNewTaskFields>

/** A factory made for one kind of work decides it: Hotfix always starts a bug fix. */
function decidedKind(
  spec: Partial<Pick<FactorySpec, "taskTypes">> | null | undefined,
): "feature" | "bugfix" | undefined {
  return spec?.taskTypes?.length === 1 ? spec.taskTypes[0] : undefined
}

/** What a review card's text and choice mean for its factory; an ordinary card answers no to both. */
function reviewNeeds(initialKind: NewTaskProps["initialKind"], fields: Fields) {
  if (initialKind !== "review") return { namesPullRequest: false, reviewFactory: false }
  const reviewed = reviewTarget(fields.prompt)
  return {
    namesPullRequest: reviewed !== null && "pr" in reviewed,
    reviewFactory: fields.factoryId !== "",
  }
}

/** A factory or its parameters were chosen on the card, in place of the repository's default. */
const choseFactory = (fields: Fields) =>
  Boolean(fields.factoryId || Object.keys(fields.factoryParams).length)

function selectionOf(
  factory: ReturnType<typeof useTaskFactory>,
  projectId: string | null,
  parameters: Fields["factoryParams"],
): FactoryLaunchSelection | undefined {
  const { id, catalog, detail } = factory
  if (!projectId || !catalog || !detail) return undefined
  return {
    ref: { projectId, checkoutId: catalog.checkoutId, factoryId: id },
    definitionDigest: detail.treeDigest,
    overlayRevision: detail.overlayRevision ?? "",
    parameters,
  }
}

/** Without a default factory of their own, the agent that starts a task in words picks one. */
function picksItself(factory: ReturnType<typeof useTaskFactory>, fields: Fields): boolean {
  const inWords = fields.startMode === "plan" && fields.shared === null
  const usual = factory.catalog != null && factory.defaultId === STANDARD_FACTORY_ID
  return [fields.chosenWhere === "app", inWords, !choseFactory(fields), usual].every(Boolean)
}

export function useFactoryChoice({
  props,
  fields,
  chatCard,
  onDisk,
}: {
  props: NewTaskProps
  fields: Fields
  chatCard: boolean
  /** The chosen repository has a folder here, so its factories can be read. */
  onDisk: boolean
}) {
  // A Chat runs on no factory. A review is offered one once a pull request is named, and a review
  // factory already chosen waits for that pull request.
  const { namesPullRequest, reviewFactory } = reviewNeeds(props.initialKind, fields)
  const takesFactory = !chatCard || namesPullRequest || reviewFactory
  const target = takesFactory && onDisk ? fields.target : null
  const projectId = target?.project.id ?? null
  const factoryState = useTaskFactory(
    props.factoryApi ?? defaultFactoryApi,
    projectId,
    fields.factoryId,
    target?.path,
    { kind: chatCard ? "review" : "task", opened: props.initialFactory },
  )
  const { detail } = factoryState
  // The factory chosen before the project stays; only a project that does not have it lets it go.
  const { factoryId, setFactoryId, setFactoryParams } = fields
  const gone =
    factoryId !== "" &&
    factoryState.catalog != null &&
    !factoryState.entries.some((entry) => entry.id === factoryId)
  useEffect(() => {
    if (!gone) return
    setFactoryId("")
    setFactoryParams({})
  }, [gone, setFactoryId, setFactoryParams])
  // The factory the card was opened for says so itself, before a repository is chosen.
  const opened = props.initialFactory?.id === fields.factoryId ? props.initialFactory : undefined
  // Its own agent gets a chosen factory by name; without one the repository's default is the App's.
  const runsFactory = !chatCard && (fields.chosenWhere === "app" || fields.factoryId !== "")
  const explicit = takesFactory && fields.chosenWhere === "app" && choseFactory(fields)
  const needsPullRequest = explicit && reviewFactory && !namesPullRequest
  return {
    factoryState,
    leftToAgent: !chatCard && picksItself(factoryState, fields),
    factorySelection: explicit
      ? selectionOf(factoryState, projectId, fields.factoryParams)
      : undefined,
    onlyKind: runsFactory ? decidedKind(detail?.spec ?? opened) : undefined,
    reviewFactory,
    needsPullRequest,
    blocked: explicit && (!detail || needsPullRequest),
    setFactoryParam: (id: string, value: string | boolean | number) => {
      fields.setFactoryParams((prev) => ({ ...prev, [id]: value }))
    },
  }
}
