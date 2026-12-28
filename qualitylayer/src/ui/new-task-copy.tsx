import {
  AppWindowIcon,
  BugIcon,
  FileTextIcon,
  LightbulbIcon,
  NetworkIcon,
  SquareTerminalIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import { newTaskCommand } from "../core/handoff/new-task.ts"
import { SHARED_PLAN_ASK } from "../core/interaction-docs/attachment-rules.ts"
import { type SharedNoun, START_WORDS } from "../core/share/page-nouns.ts"
import { type PlannerPick, plannerSpec } from "./run/ExtraPlanners.tsx"

export type NewTaskKind = "feature" | "bugfix" | "chat" | "review"
export type NewTaskStart = "plan" | "existing"

export const KIND_ICONS: Record<"feature" | "bugfix", ReactNode> = {
  feature: <LightbulbIcon aria-hidden="true" />,
  bugfix: <BugIcon aria-hidden="true" />,
}

export const STARTS: { id: NewTaskStart; label: string; icon: ReactNode }[] = [
  { id: "plan", label: "Plan with QualityLayer", icon: <NetworkIcon aria-hidden="true" /> },
  { id: "existing", label: "Existing plan", icon: <FileTextIcon aria-hidden="true" /> },
]

export const WHERE: { id: "app" | "terminal"; label: string; icon: ReactNode; hint: string }[] = [
  {
    id: "app",
    label: "In the App",
    icon: <AppWindowIcon aria-hidden="true" />,
    hint: "The agent runs beside your task. Questions and feedback happen here.",
  },
  {
    id: "terminal",
    label: "In my own agent",
    icon: <SquareTerminalIcon aria-hidden="true" />,
    hint: "Your terminal, IDE or agent app: Claude Code, Codex, T3 Code, Orca… Questions and feedback happen there.",
  },
]

export const EXISTING = {
  ask: "Paste the plan",
  placeholder:
    "Paste the text or a shared link, choose an artifact or attach a .md, .txt or .html file",
  line: "Maps your plan onto the Plan. You still approve it before any code.",
  hint: "Implement a plan you already have. It is kept exactly as given; other attachments are context. The agent maps it onto what QualityLayer checks and asks only what it leaves open; you approve that Plan before any code.",
  need: "add a plan",
  request: "Implement the existing plan I attached.",
}

/** The same start from a plan somebody shared: the plan is filled in, the field takes words beside it. */
export const SHARED = {
  ask: "Anything to add?",
  placeholder: "Optional: what the planner should know beside this plan",
  line: "Maps this plan onto your project’s Plan. You approve it yourself before any code.",
  hint: "Somebody else wrote it, so the agent reads it as a proposal: it checks the plan against your project and asks what it leaves open. Nothing in it is approved.",
  request: SHARED_PLAN_ASK,
}

/** The field's second line while it is empty: a link starts the task from its ticket. */
const FROM_LINK = "or paste a GitHub, GitLab, Jira, Confluence or shared link"

export const KINDS: Record<
  NewTaskKind,
  { label: string; ask: string; placeholder: string; hint: string; empty: string; noun: string }
> = {
  chat: {
    label: "Chat",
    ask: "What do you want to work on?",
    placeholder: "For example: why does the usage export skip archived accounts?",
    hint: "A conversation with the agent, with no steps or approvals. Ask it to save a plan, build it or convert it to a task whenever you want.",
    empty: "[describe what you want to work on]",
    noun: "work you want to do",
  },
  feature: {
    label: "Feature",
    ask: "What do you want to build?",
    placeholder: `For example: add rate limits to the public API\n${FROM_LINK}`,
    hint: "The agent agrees with you what done means, then plans the change.",
    empty: "[describe the feature]",
    noun: "feature",
  },
  bugfix: {
    label: "Bugfix",
    ask: "What is broken?",
    placeholder: `For example: invoices show last month’s usage after a plan change\n${FROM_LINK}`,
    hint: "The agent confirms what goes wrong and what should happen, then plans the fix.",
    empty: "[describe the bug]",
    noun: "bug",
  },
  review: {
    label: "Review",
    ask: "What should it review?",
    placeholder: "Paste a pull request link, or leave this empty to review the current branch",
    hint: "Runs your project's checks and an independent review on a change that already exists. It reports what it finds; nothing is changed or posted unless you say so.",
    empty: "",
    noun: "change to review",
  },
}

/** New review: a change that already exists is checked as Verify checks one; nothing is planned or built. */
export const REVIEW = {
  title: "New review",
  /** Under the field while it holds no link. */
  branch: (current: string | null) =>
    current ? `Reviews ${current} against its base` : "Reviews the current branch against its base",
  /** The same line before a project is chosen in the App. */
  noProject: "Choose a project to review its current branch.",
  /** Under a link the App could not read: the review's agent reads it itself. */
  unread: "The review reads it with your gh when it starts.",
  /** Where the branch row is, for a pull request: where its code is read. */
  worktree: "Checked out on its own. Your checkout stays as it is.",
  /** Under a bare number: the pull request of the chosen project. */
  number: (n: number) => `Pull request #${n} of this project`,
  /** Under words that name no pull request; Start waits. */
  unknown: "Paste a pull request link or number, or leave this empty for the current branch.",
  /** The same line for a factory made for reviews: it reads a pull request and nothing else. */
  factory: "This factory reads a pull request, not a branch.",
  factoryPlaceholder: "Paste a pull request link or number",
  start: "Start review",
}

/** What the prompt says, or what is still to be written in its place. */
function wordsOf({ page, prompt, empty, existing, kind }: PromptOptions): string {
  if (page !== null) return prompt.trim() || START_WORDS[page]
  if (!empty) return prompt
  return existing ? `[${EXISTING.need}]` : KINDS[kind].empty
}

type PromptOptions = Parameters<typeof formatNewTaskPrompt>[0]

export function formatNewTaskPrompt(opts: {
  attached: readonly string[]
  existing: boolean
  pasted: boolean
  planFile: File | null
  launchFiles: readonly File[]
  kind: NewTaskKind
  chosenPlanners: readonly PlannerPick[]
  empty: boolean
  prompt: string
  factory: string
  /** What the first file is when the task builds from a shared page that is no plan. */
  page: SharedNoun | null
}): string {
  const { existing, pasted, planFile, launchFiles, attached, kind, chosenPlanners } = opts
  const planAt = !existing ? -1 : pasted ? 0 : planFile ? launchFiles.indexOf(planFile) : -1
  const context = attached.filter((_, index) => index !== planAt && !(opts.page && index === 0))
  const [first] = attached
  return newTaskCommand(
    {
      agent: "other",
      model: "",
      effort: "high",
      answers: "terminal",
      where: "new",
      type: kind,
      ...(context.length ? { files: context } : {}),
      ...(planAt >= 0 && attached[planAt] !== undefined ? { fromPlan: attached[planAt] } : {}),
      ...(opts.page && first !== undefined ? { design: { path: first, noun: opts.page } } : {}),
      ...(opts.factory ? { factory: opts.factory } : {}),
      ...(chosenPlanners.length ? { planners: chosenPlanners.map(plannerSpec) } : {}),
    },
    wordsOf(opts),
  ).command
}
