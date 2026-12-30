import { type Task, taskDocPath } from "../task/store.ts"

export function chatBrief(task: Task): Record<string, unknown> {
  return {
    task: task.slug,
    type: "chat",
    phase: "chat",
    stage: task.stage,
    stop: true,
    document: taskDocPath(task, "plan"),
    instructions:
      'Use the ql-chat skill and continue the conversation with the person. After your first reply, give this Chat a short title with `qualitylayer chat rename "<title>"`. Use QualityLayer Chat tools on request: save a plan, create artifacts, check or review. This Chat has no workflow steps or approval gates. Convert it to a task only when the person asks (Convert to task).',
  }
}
