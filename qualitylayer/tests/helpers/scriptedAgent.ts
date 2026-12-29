// The scripted agent: the test double for a real coding agent in every e2e suite. It takes a task the
// way the one text says: `task start`, the agreement written, `gate open plan`, the person's approval,
// the build with its proof, `done` until nothing is missing (with the reviewer it is handed played by
// a fresh helper), the person's approval, and `ship`.

import { appendFile, mkdir } from "node:fs/promises"
import { isAbsolute, join, relative, resolve, sep } from "node:path"
import { NAMES } from "../../src/core/docs/names.ts"
import { approveInCockpit } from "./cockpit.ts"
import { replaceBody, TASK_PLAN } from "./taskDocs.ts"
import type { RunResult, TmpRepo } from "./tmpRepo.ts"

export type AgentStep = { command: string[]; result: RunResult }

/** Output handoffs must stay within the fixture that owns this scripted run. */
export function fixtureOutputPath(
  repo: Pick<TmpRepo, "root">,
  value: unknown,
  label: string,
): string {
  if (typeof value !== "string" || !isAbsolute(value))
    throw new Error(`Missing absolute fixture ${label}`)
  const path = resolve(value)
  const within = relative(resolve(repo.root), path)
  if (within === ".." || within.startsWith(`..${sep}`) || isAbsolute(within))
    throw new Error(`Fixture ${label} escapes its owned root`)
  return path
}

/**
 * The places a walk passes, in order: the text arrived (`plan`), the agreement is written
 * (`plan-written`), it is approved and nothing is built (`implement`), a reviewer was handed out
 * (`verify`), the person's review is open (`final`), the change is approved (`shipped`).
 */
export type Label = "plan" | "plan-written" | "implement" | "verify" | "final" | "shipped"

export type AgentTrace = {
  steps: AgentStep[]
  taskSlug: string
  final: RunResult
  /** The places passed, without repeats of the same one in a row. */
  phases: Label[]
}

/** `leave`: the agent walks away from the open gate, as after a wait timeout. */
export type GateAnswer = "approve" | { changes: string } | "external" | "leave"

/** Walk away from the Plan gate: a task waiting for its review. */
export const leaveAtPlan = (target: string): GateAnswer =>
  target === NAMES.plan ? "leave" : "approve"

export type ScriptedAgentOptions = {
  /**
   * The answer surface; the App unless a scenario picks the terminal, or `saved` to start with no
   * flag and follow what Settings saved.
   */
  answers?: "app" | "terminal" | "saved"
  type?: "feature" | "bugfix"
  /** Decide a gate (`01-plan.md` or `final`): called with the target and how often it was opened before. Default: approve. */
  gate?: (target: string, nth: number) => GateAnswer
  /** For `external` gates: someone else (the App) decides while `wait` blocks. */
  onExternalGate?: (target: string) => Promise<void>
  /** Goes on into the build once the Plan is approved. */
  build?: boolean
  /** Every change is read by a reviewer, who answers in this order; a pass once the list is used up. */
  verify?: boolean[]
  /** Stop once this place is reached, before acting on it. */
  stopAt?: Label
  /** Called at each place, before the walk acts on it, with the trace so far. */
  onLabel?: (label: Label, trace: AgentTrace) => Promise<void>
  /** The agreement the agent writes instead of the fixture's. */
  plan?: string
  /** The `task override` words the person said with the request, such as `+security`. */
  overrides?: string[]
  /** What the agent edits when the person asks for changes at the end; by default it only answers. */
  onChanges?: (root: string, slug: string) => Promise<void>
  /** More arguments for the task's start, such as `--terminal`. */
  startArgs?: string[]
  /** Extra environment for every command, such as the agent's own session id. */
  env?: Record<string, string>
}

export function taskFolder(root: string, slug: string): string {
  return join(root, "docs", "plans", slug)
}

/** A task's Plan file, its identity file. */
export function planPath(root: string, slug: string): string {
  return join(taskFolder(root, slug), NAMES.plan)
}

/** Flat frontmatter of a document, values as raw strings. */
export function frontmatterOf(markdown: string): Record<string, string> {
  const fields: Record<string, string> = {}
  const lines = markdown.split("\n")
  if (lines[0] !== "---") return fields
  for (const line of lines.slice(1)) {
    if (line === "---") break
    const match = line.match(/^([A-Za-z0-9_-]+): ?(.*)$/)
    if (match?.[1] !== undefined) fields[match[1]] = match[2] ?? ""
  }
  return fields
}

/** Write the agreement, keeping the frontmatter the CLI wrote (the task's identity). */
export async function writePlanBody(root: string, slug: string, plan = TASK_PLAN): Promise<void> {
  const path = planPath(root, slug)
  await Bun.write(path, replaceBody(await Bun.file(path).text(), plan))
}

/** The files the scripted build makes, as a shell would: no edit tool ever names them. */
export const BUILT = "src/version.ts"
export const BUILT_TEST = "tests/version.test.ts"

/** For `onLabel`: at this place the person has the built files committed. */
export const commitAt = (place: Label, repo: TmpRepo) => async (label: Label) => {
  if (label !== place) return
  await repo.git(["add", "--", BUILT, BUILT_TEST])
  await repo.git(["commit", "--quiet", "-m", "print the version"])
}

/** Points the agreement holds, by number. */
const pointsOf = (plan: string): string[] =>
  [...(/## Done means\n([\s\S]*?)(?=\n## |$)/.exec(plan)?.[1] ?? "").matchAll(/^(\d+)\. /gm)].map(
    (match) => match[1] as string,
  )

const LEFT: RunResult = { code: 0, stdout: "", stderr: "", json: { ok: false, left: true } }

/** One scripted session: the commands it ran and where its walk stands. */
class Session {
  readonly steps: AgentStep[] = []
  readonly phases: Label[] = []
  readonly gates = new Map<string, number>()
  slug = ""
  reviews = 0

  constructor(
    readonly repo: TmpRepo,
    readonly options: ScriptedAgentOptions,
  ) {}

  get root(): string {
    return this.repo.repo
  }

  async run(args: string[]): Promise<RunResult> {
    const { env } = this.options
    const result = await this.repo.run(args, { cwd: this.root, ...(env ? { env } : {}) })
    this.steps.push({ command: args, result })
    if (typeof result.json.task === "string") this.slug = result.json.task
    return result
  }

  trace(final: RunResult): AgentTrace {
    return { steps: this.steps, taskSlug: this.slug, final, phases: this.phases }
  }

  /** Whether the walk ends at this place. */
  async at(label: Label, reply: RunResult): Promise<boolean> {
    if (this.phases.at(-1) !== label) this.phases.push(label)
    await this.options.onLabel?.(label, this.trace(reply))
    return this.options.stopAt === label
  }

  /** The person's decision on an open gate; `next` says what the agent hears of it. */
  async answered(target: string): Promise<RunResult> {
    const nth = this.gates.get(target) ?? 0
    this.gates.set(target, nth + 1)
    const answer = this.options.gate?.(target, nth) ?? "approve"
    if (answer === "leave") return LEFT
    if (answer === "external") {
      const waiting = this.decision()
      void waiting.catch(() => {})
      await this.options.onExternalGate?.(target)
      return waiting
    }
    // The person's Approve is the App's button; an agent's own command cannot press it.
    if (answer === "approve") {
      const { status, json } = await approveInCockpit(this.repo, { slug: this.slug || undefined })
      if (status !== 200)
        throw new Error(`Scripted approval refused (${status}): ${JSON.stringify(json)}`)
    } else await this.run(["gate", "decide", "changes", answer.changes])
    return this.decision()
  }

  /** `gate wait` until the person decided: a comment alone only wakes the agent. */
  private async decision(): Promise<RunResult> {
    const until = Date.now() + 60_000
    for (;;) {
      const heard = await this.run(["gate", "wait", "--wait-seconds", "30"])
      const decided = heard.json.ok !== true || /approved|changes/.test(String(heard.json.decision))
      if (decided || Date.now() > until) return heard
    }
  }

  /** The person's comments, each taken and answered. */
  async answerComments(answer: string): Promise<void> {
    await this.run(["comments", "take"])
    const listed = await this.run(["comments", "list"])
    const ids = ((listed.json.comments as { id?: string }[] | undefined) ?? [])
      .map((comment) => comment.id)
      .filter((id): id is string => typeof id === "string")
    if (ids.length > 0) await this.run(["comments", "resolve", ...ids, "--answer", answer])
  }

  /** Builds the change, once, and shows every point of the agreement with a command. */
  async build(): Promise<void> {
    const file = join(this.root, BUILT)
    if (!(await Bun.file(file).exists())) {
      await mkdir(join(this.root, "tests"), { recursive: true })
      await Bun.write(file, 'export const version = "1.0.0"\n')
      await Bun.write(
        join(this.root, BUILT_TEST),
        'import { test } from "bun:test"\n\ntest("built", () => {})\n',
      )
    }
    for (const n of pointsOf(await Bun.file(planPath(this.root, this.slug)).text())) {
      const shown = await this.run([
        "evidence",
        "add",
        "--point",
        n,
        "--",
        "bun",
        "test",
        BUILT_TEST,
      ])
      if (shown.json.passed !== true) throw new Error(`Scripted proof was refused: ${shown.stdout}`)
    }
  }

  /** A fresh helper reads one brief and hands in its answer, as the brief says. */
  private async reviewer(briefFile: string, pass: boolean): Promise<void> {
    const brief = await Bun.file(fixtureOutputPath(this.repo, briefFile, "brief")).text()
    const id = / verdict (\S+) --task /.exec(brief)?.[1]
    if (id === undefined) throw new Error(`The brief names no review: ${brief.slice(0, 300)}`)
    const points = pointsOf(await Bun.file(planPath(this.root, this.slug)).text())
    const answer = join(this.repo.root, `answer-${id}.txt`)
    await Bun.write(
      answer,
      [
        ...points.map((n) => `${n} pass: seen on the built files`),
        pass ? "bugs: none" : `bug ${BUILT}:1 the version is typed in`,
      ].join("\n"),
    )
    const kept = await this.run(["verdict", id, "--task", this.slug, "--file", answer])
    if (kept.json.recorded !== true) throw new Error(`Scripted answer refused: ${kept.stdout}`)
  }

  /** Every reviewer the reply hands out or still waits for. */
  async reviewed({ json }: RunResult): Promise<void> {
    const pass = this.options.verify?.[this.reviews] ?? true
    this.reviews++
    const started = ((json.start as { brief_file: string }[]) ?? []).map((each) => each.brief_file)
    const working = ((json.atWork as string[]) ?? []).map((line) => line.replace(/^.*?: /, ""))
    for (const brief of [...started, ...working]) await this.reviewer(brief, pass)
  }
}

/** The reviewer this walk is about, unless the test wrote its own settings. */
async function settle(repo: TmpRepo, options: ScriptedAgentOptions): Promise<void> {
  if (options.verify === undefined) return
  const path = join(repo.home, ".qualitylayer", "config.json")
  const file = Bun.file(path)
  const now = (await file.exists()) ? ((await file.json()) as Record<string, unknown>) : {}
  if (now.independentReview !== undefined) return
  await mkdir(join(repo.home, ".qualitylayer"), { recursive: true })
  await Bun.write(
    path,
    JSON.stringify({ ...now, independentReview: { enabled: true, mode: "always" } }),
  )
}

async function start(session: Session, request: string): Promise<RunResult> {
  const { type, answers, startArgs = [], overrides } = session.options
  const place = answers === "saved" ? [] : [answers === "terminal" ? "--terminal" : "--app"]
  const title = request.split(/\s+/).slice(0, 6).join(" ")
  const kind = type === "bugfix" ? ["--type", "bug"] : []
  const reply = await session.run([
    ...["task", "start", request, "--title", title],
    ...[...kind, ...place, ...startArgs],
  ])
  if (reply.json.ok === true && overrides) await session.run(["task", "override", ...overrides])
  return reply
}

/** The agreement written and approved; the reply that ended the walk, or null when the build is next. */
async function plan(session: Session, reply: RunResult): Promise<RunResult | null> {
  if (await session.at("plan", reply)) return reply
  const path = planPath(session.root, session.slug)
  if (pointsOf(await Bun.file(path).text()).length === 0)
    await writePlanBody(session.root, session.slug, session.options.plan)
  if (await session.at("plan-written", reply)) return reply
  for (;;) {
    const opened = await session.run(["gate", "open", "plan"])
    if (opened.json.ok !== true) return opened
    const heard = await session.answered(NAMES.plan)
    if (heard.json.ok !== true) return heard
    if (heard.json.decision === "approved") {
      const stop = await session.at("implement", heard)
      return stop || session.options.build !== true ? heard : null
    }
    await appendFile(path, "\n<!-- revised after review -->\n")
    await session.answerComments("revised the Plan as asked")
  }
}

/** `done` until the person approved the finished change; the reply that ended the walk. */
async function finish(session: Session): Promise<RunResult> {
  let fixes = 0
  for (let i = 0; i < 20; i++) {
    const reply = await session.run(["done"])
    const { kind } = reply.json
    if (kind === "review") {
      if (await session.at("verify", reply)) return reply
      await session.reviewed(reply)
    } else if (kind === "missing" && fixes < (session.options.verify ?? []).length) {
      await appendFile(join(session.root, BUILT), `// fixed ${++fixes}\n`)
      await session.build()
    } else if (kind === "ready") {
      if (await session.at("final", reply)) return reply
      const heard = await session.answered("final")
      if (heard.json.ok !== true) return heard
      if (heard.json.decision === "approved") return shipped(session)
      await session.options.onChanges?.(session.root, session.slug)
      await session.answerComments("applied as asked")
    } else return reply
  }
  throw new Error("The scripted walk went round in circles")
}

async function shipped(session: Session): Promise<RunResult> {
  const reply = await session.run(["ship", "--task", session.slug])
  await session.at("shipped", reply)
  return reply
}

/** `request` is empty for a new session that picks the open task up again. */
export async function runAgent(
  repo: TmpRepo,
  request: string,
  options: ScriptedAgentOptions = {},
): Promise<AgentTrace> {
  await settle(repo, options)
  const session = new Session(repo, options)
  const reply = request === "" ? await session.run(["next"]) : await start(session, request)
  if (reply.json.ok !== true || session.slug === "") return session.trace(reply)
  const step = request === "" ? String(reply.json.step) : "plan"
  if (step === "shipped") return session.trace(await shipped(session))
  if (step === "plan") {
    const ended = await plan(session, reply)
    if (ended !== null) return session.trace(ended)
  } else if (step === "implement" && options.stopAt === "implement") {
    await session.at("implement", reply)
    return session.trace(reply)
  }
  if (step !== "verify") await session.build()
  return session.trace(await finish(session))
}
