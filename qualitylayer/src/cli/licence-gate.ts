// Which commands need a licence: one decision for every command, and a command without one is
// refused. Running work needs a licence. Reading, repairing, exporting, writing factories and
// components, and everything about the licence itself never do. The App always starts: its server
// answers 402 for new work, so the page can say why and where to go.

import { admit } from "../core/licensing-client/admission.ts"
import type { Ctx, Result } from "../ctx.ts"

/** `work` needs a licence; `open` never does; a function looks at what the command was asked to do. */
type Decision = "work" | "open" | ((rest: string[]) => boolean)

/** Work, except for these subcommands, which only read. */
const workUnless =
  (...reads: string[]): Decision =>
  ([sub]) =>
    !reads.includes(sub ?? "")
/** Whether one of `works` is the subcommand. Behind options (`--priority high start`) any mention counts. */
const names = (rest: string[], works: string[]): boolean =>
  (rest[0]?.startsWith("-") ? rest : rest.slice(0, 1)).some((arg) => works.includes(arg))
/** Open, except for these subcommands, which start agents or decide for the person. */
const openUnless =
  (...works: string[]): Decision =>
  (rest) =>
    names(rest, works)

const ARTIFACT_READS = new Set([
  "list",
  "inspect",
  "open",
  "pull",
  "export",
  "share",
  "history",
  "context",
])

/** The `artifact` subcommands that read or work depending on what follows them. */
const ARTIFACT_BY_WORDS = new Map<string, (rest: string[]) => boolean>([
  ["comments", ([target]) => target !== "list"],
  ["library", ([target]) => target !== "inspect"],
  ["canvas", (rest) => rest.some((arg) => /^--(operation|use-in-plan)/.test(arg))],
  ["tokens", (rest) => rest.includes("--refresh")],
])

function artifactWorks([sub = "", ...rest]: string[]): boolean {
  const byWords = ARTIFACT_BY_WORDS.get(sub)
  return byWords ? byWords(rest) : !ARTIFACT_READS.has(sub)
}

export const DECISIONS: Record<string, Decision> = {
  // The workflow: its steps, their records and what the person decides in them.
  next: "work",
  brief: "work",
  build: workUnless("schedules", "unschedule"),
  ship: workUnless("status"),
  gate: "work",
  task: "work",
  chat: "work",
  show: "work",
  check: "work",
  evidence: "work",
  verdict: "work",
  verify: workUnless("export", "share"),
  attest: "work",
  branch: "work",
  plan: workUnless("export", "share"),
  comments: workUnless("list"),
  instructions: (rest) => rest.length > 0 && rest[0] !== "list",
  limit: workUnless("list"),
  need: workUnless("list"),
  pr: workUnless("read"),
  review: workUnless("threads", "candidates", "findings"),
  artifact: artifactWorks,
  "open-shared": "work",
  // The key, the list and the deletion of links: people can always take back what they shared.
  share: "open",
  // Ideas, product pages and designs are read and collected freely; starting agents on them is work.
  inbox: openUnless("comment", "resolve", "approve", "changes"),
  board: openUnless("ask", "start", "resume", "retry"),
  design: openUnless("init", "apply"),
  product: ([sub, ...rest]) => sub === "ask" || (sub === "story" && names(rest, ["start"])),
  // Writing a factory or a component is open; running one is not.
  factory: openUnless("complete", "retry"),
  component: "open",
  // What a running agent leaves behind stays possible when its licence ends in the middle of work.
  question: "open",
  progress: "open",
  helper: "open",
  heavy: "open",
  // Reading and local tools.
  read: "open",
  find: "open",
  card: "open",
  tasks: "open",
  status: "open",
  validate: "open",
  memory: "open",
  quality: "open",
  usage: "open",
  // Settings, this computer and other computers, the App and the installation.
  settings: "open",
  automations: "open",
  agents: "open",
  machines: "open",
  projects: "open",
  notifications: "open",
  serve: "open",
  app: "open",
  "agent-host": "open",
  "agent-runs": "open",
  sessions: openUnless("resume", "set", "send"),
  doctor: "open",
  retention: "open",
  reset: "open",
  feedback: "open",
  licence: "open",
  license: "open",
  install: "open",
  update: "open",
  uninstall: "open",
  // Answered before the command table (main-dispatch.ts). A hook never refuses and never asks the
  // network.
  hook: "open",
  guide: "open",
  statusline: "open",
  "native-helper": "open",
}

export function needsLicence(command: string, rest: string[]): boolean {
  const decision = Object.hasOwn(DECISIONS, command) ? DECISIONS[command] : "work"
  return typeof decision === "function" ? decision(rest) : decision !== "open"
}

/** The refusal for a command that needs a licence this machine does not have; null lets it run. */
export async function checkCommandAccess(
  ctx: Ctx,
  command: string,
  rest: string[],
): Promise<Extract<Result<unknown>, { ok: false }> | null> {
  if (!needsLicence(command, rest)) return null
  const admitted = await admit(ctx)
  return admitted.ok ? null : admitted
}
