import type { TaskDetail } from "./api.ts"
import { agoPhrase } from "./hooks.ts"
import {
  type AgentInfo,
  agentInfo,
  agentWaiting,
  autonomous,
  checkoutName,
  decidedGate,
  pendingGate,
  personVerify,
  QUIET_AFTER_MS,
  resumeCommand,
} from "./model-core.ts"
import type { NextStep } from "./model-step.ts"
import { activeRunningStep } from "./model-step-active.ts"
import { pendingGateStep } from "./model-step-gates.ts"
import { finalApproved, landedWords, landingOf, shippedWord, standingWords } from "./shell/lines.ts"

function decidedGateStep(opts: {
  task: TaskDetail
  agent: AgentInfo
  live: boolean
  heartbeat: number
  now: number
  where: string
  base: NextStep
}): NextStep | null {
  const { task, agent, live, heartbeat, now, where, base } = opts
  const decided = decidedGate(task)
  if (decided === null) return null
  const approved = decided.decision === "approved"
  if (finalApproved(task))
    return { ...base, tone: "done", title: "Approved", text: "Nothing to do in the chat." }
  if (live) {
    return {
      ...base,
      tone: "done",
      title: approved ? "Approved" : "Changes sent",
      text: `${agent.name} picks it up now. Nothing to do in the chat.`,
    }
  }
  return {
    ...base,
    tone: "you",
    title: `${approved ? "Approved" : "Changes sent"}. Now tell ${agent.name} to continue`,
    text: `${agent.name} stopped waiting ${agoPhrase(heartbeat, now)}. Paste this into your agent where it ran${where !== "" ? `, in ${where}` : ""}.`,
    command: resumeCommand(task),
  }
}

function landingWords(task: TaskDetail): string {
  const landing = task.landing
  if (landing?.state === "landed" && landing.how !== "legacy")
    return landing.how === "person" ? "Marked as merged." : `${landedWords(landing)}.`
  const live = landingOf(task)
  if (live === null) return ""
  const words = standingWords(live)
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}; the chat stays open.`
}

function shippedStep(task: TaskDetail, base: NextStep): NextStep {
  const facts = task.shipped
  const pr = facts?.pr ?? task.pr ?? null
  const failed = facts?.prError ?? undefined
  const at =
    facts?.approvedAt != null
      ? new Date(facts.approvedAt).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        })
      : null
  const prPart =
    pr !== null
      ? `Pull request ${pr.number !== null ? `#${pr.number} ` : ""}is open on GitHub.`
      : failed !== undefined
        ? `The pull request could not be opened: ${failed}`
        : facts?.choice === "pull-request"
          ? "The pull request is being opened."
          : landingWords(task)
  return {
    ...base,
    tone: "done",
    title: shippedWord(task),
    text: [at !== null ? `Approved at ${at}.` : "Approved.", prPart]
      .filter((part) => part !== "")
      .join(" "),
    secondary: task.archived ? null : { kind: "archive", label: "Archive" },
  }
}

function earlyNonGateStep(
  task: TaskDetail,
  agent: AgentInfo,
  heartbeat: number,
  now: number,
  base: NextStep,
): NextStep | null {
  if (task.handedBack !== undefined) {
    return {
      ...base,
      tone: "done",
      title: "Handed back",
      text: "A ready prompt instead of a task; nothing else happens unless you ask.",
    }
  }
  const asking = (task.items ?? []).find((item) => item.kind === "question")
  if (
    !autonomous(task) &&
    asking !== undefined &&
    decidedGate(task) === null &&
    pendingGate(task) === null
  ) {
    return {
      ...base,
      tone: "you",
      title: "Waits for your answer",
      text: `${agent.name} asks one question at a time and waits for your answer.`,
    }
  }
  const asked = task.changesRequested
  if (
    asked?.notes.some((n) => n.state !== "checked") === true &&
    personVerify(task) &&
    task.session !== null &&
    now - heartbeat <= QUIET_AFTER_MS
  ) {
    const going = asked.notes.filter((n) => n.state !== "done" && n.state !== "checked").length
    const progress =
      asked.notes.length === 1
        ? "Your note is in progress."
        : `${going} of your notes ${going === 1 ? "is" : "are"} in progress.`
    const then = `Then only what ${going === 1 ? "it touches" : "they touch"} is checked again, and your review comes back to you.`
    return {
      ...base,
      tone: "agent",
      title: "The agent is making your changes",
      text:
        going > 0
          ? `${progress} ${then}`
          : "Your notes are done. Only what they touch is checked again, and your review comes back to you.",
    }
  }
  return null
}

function inactiveOrTerminalStep(opts: {
  task: TaskDetail
  agent: AgentInfo
  heartbeat: number
  now: number
  where: string
  base: NextStep
}): NextStep | null {
  const { task, agent, heartbeat, now, where, base } = opts
  if (task.action === "implement") {
    return { ...base, tone: "you", title: "Start the build", text: "", starting: true }
  }
  if (task.stage === "shipped") return shippedStep(task, base)
  if (task.stage === "abandoned") {
    return {
      ...base,
      tone: "quiet",
      title: "Abandoned",
      text: "The documents stay in the repository and in search.",
    }
  }
  if (task.session === null) {
    return {
      ...base,
      tone: "quiet",
      title: "No agent session yet",
      text: `Start or continue it in your agent with: ${resumeCommand(task)}.`,
    }
  }
  return now - heartbeat > QUIET_AFTER_MS
    ? {
        ...base,
        tone: "you",
        title: `No word from ${agent.name} for ${Math.max(1, Math.round((now - heartbeat) / 60_000))} min`,
        text: "Its session may have closed.",
        resume: { command: resumeCommand(task), where },
      }
    : null
}

export function baseStep(
  task: TaskDetail,
  view: string,
  drafts: number,
  now: number,
  changesAsked = 0,
): NextStep {
  const agent = agentInfo(task.session?.agent)
  const live = agentWaiting(task, now)
  const heartbeat = task.session?.heartbeat ?? 0
  const where = checkoutName(task)
  const base: NextStep = {
    tone: "agent",
    title: "",
    text: "",
    primary: null,
    secondary: null,
    command: null,
    progress: null,
  }
  return (
    earlyNonGateStep(task, agent, heartbeat, now, base) ??
    decidedGateStep({ task, agent, live, heartbeat, now, where, base }) ??
    pendingGateStep({
      task,
      view,
      drafts,
      now,
      changesAsked,
      agent,
      live,
      heartbeat,
      base,
    }) ??
    inactiveOrTerminalStep({ task, agent, heartbeat, now, where, base }) ??
    activeRunningStep(task, agent, now, base)
  )
}
