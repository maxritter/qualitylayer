import { parseTicketLink } from "../core/integrations/links.ts"
import { SHARED_DESIGN_FILE } from "../core/interaction-docs/attachment-rules.ts"
import type { StartRequest } from "../core/run/contracts.ts"

type NewTask = Extract<StartRequest["purpose"], { kind: "new-task" }>

const isTicketLink = (from: unknown): boolean =>
  typeof from === "string" && parseTicketLink(from) !== null

/** The page a task builds from is one file under one name; a plan or a ticket leads another start. */
function validateDesign({ design, from, fromPlan }: NewTask, buildsNothing: boolean): void {
  if (design === undefined) return
  if (
    design !== SHARED_DESIGN_FILE ||
    buildsNothing ||
    from !== undefined ||
    fromPlan !== undefined
  )
    throw new Error("A feature or a bug fix builds from one shared page, without a plan or ticket")
}

/** "Automatic": a task that is made from words, on the default factory until its agent picks. */
function validateAutomatic(
  { allocateTask, factory }: StartRequest,
  { automatic, fromPlan, design }: NewTask,
  buildsNothing: boolean,
): void {
  if (automatic === undefined) return
  const unfit = [automatic !== true, !allocateTask, buildsNothing, factory, fromPlan, design]
  if (unfit.some(Boolean))
    throw new Error("Only a new feature or bug fix in words leaves the factory to its agent")
}

export function validateNewTask(v: StartRequest): void {
  if (v.purpose.kind !== "new-task") return
  if (
    v.purpose.title !== undefined &&
    (typeof v.purpose.title !== "string" ||
      v.purpose.title.length > 200 ||
      v.purpose.title.includes("\0"))
  )
    throw new Error("Invalid new task title")
  if (
    v.purpose.type !== undefined &&
    !["feature", "bugfix", "chat", "review"].includes(v.purpose.type)
  )
    throw new Error("The task type must be feature, bugfix, chat or review")
  const buildsNothing = v.purpose.type === "chat" || v.purpose.type === "review"
  validateDesign(v.purpose, buildsNothing)
  validateAutomatic(v, v.purpose, buildsNothing)
  const ticketCannotLead = v.purpose.fromPlan !== undefined || buildsNothing
  if (v.purpose.from !== undefined && (ticketCannotLead || !isTicketLink(v.purpose.from)))
    throw new Error("Only a feature or a bug fix starts from a ticket link")
  if (v.purpose.fromPlan === undefined) return
  const invalid = "A task from an existing plan names one attached Markdown or text file"
  if (buildsNothing) throw new Error(invalid)
  const validPlan =
    typeof v.purpose.fromPlan === "string" &&
    v.purpose.fromPlan !== "" &&
    v.purpose.fromPlan.length <= 255 &&
    !/[/\\\0]/.test(v.purpose.fromPlan)
  if (!validPlan) throw new Error(invalid)
}
