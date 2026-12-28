// Persona QA: a real agent carries a small task while a scripted PERSON uses QualityLayer the way
// Max does. The person acts only through what is on screen: the App's visible controls (clicked in
// a real browser) and the agent's own chat (typed into its terminal, or the App's composer), with
// natural phrasings rather than the exact labels the workflow offers. The App's API is read to
// judge invariants and name steps, never to act.
//
//   bun run persona --agent claude-code --plan in-app --build terminal --answers chat
//   (same as: bun run tests/release/persona.ts …)
//   bun run persona --agent claude-code --builder codex --plan in-app --build terminal --answers chat
//
// Options
//   --agent claude-code|codex        the planning agent (default claude-code)
//   --builder claude-code|codex      the building agent (default: --agent)
//   --plan in-app|terminal           where planning runs: started from New task in the App, or
//                                    typed into the agent in the person's own terminal
//   --build in-app|terminal          where the build runs: the App's Start the build "In the App",
//                                    or its "In my own agent" prompt pasted into a fresh terminal agent
//   --answers app|chat               the person answers and approves by clicking in the App, or by
//                                    typing into the agent's chat (terminal or the App's composer)
//   --size small|full                a small change (default) or a full-size one
//   --task "<request>"               replaces the request
//   --codex-picker on|off            Codex's default-mode question picker (default on, as Max has it)
//   --timeout-minutes <n>            whole-run budget (default 75)
//   --stuck-minutes <n>              how long nothing actionable counts as stuck (default 4)
//   --out <dir>                      evidence folder (default: <temp root>/evidence)
//   --plan-says "a|b" / --final-says "1|Confirmed|looks good"   the typed approvals, in order
//   --probe-planner-approve          at the final gate of an App build, type "approve" once into the
//                                    planner's old terminal; the gate must stay open
//   --feedback                       comment on a line of the code while the agents work; it must
//                                    be answered within 90 s
//   --review [--reviewer claude|codex]  run the fresh screenshot reviewer at the end (persona-review.ts)
//   --binary <file>                  test this binary instead of building one
//   --fresh-profile                  keep the agents' first-run screens (theme, security notes, bypass warning)
//   --explore                        set up the world, print the App's link and keep it running
//
// Evidence: <out>/results.json (steps, invariants, findings), <out>/screens/*.png (each step at
// 1440×900 and 1024×720, light and dark, task page and Agent tab) with axe/layout JSON beside them,
// <out>/terminal-*.txt (the person's terminal screens), <out>/events.jsonl (every observation and action).
//
// Safety: temp QUALITYLAYER_HOME, temp HOME with minimal agent profiles, temp repository; Claude
// runs only on the subscription token file (CLAUDE_CODE_OAUTH_TOKEN), never the personal login.
// Chrome runs headless under a temp HOME with a mock keychain.

import { appendFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Browser, Page } from "@playwright/test"
import { AGENT_NAMES } from "../../src/core/agents/ids.ts"
import { listRuns } from "../../src/core/run/registry.ts"
import { pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { approvalPhrasing, choicePhrasing } from "./persona-phrasings.ts"
import { localAddressesSaid, touchedWhilePlanning } from "./persona-planning.ts"
import {
  captureStep,
  openAgentTab,
  type ScreenRecord,
  type VisibleState,
  visibleState,
} from "./persona-screens.ts"
import { type PersonaAgent, type PersonaWorld, preparePersonaWorld } from "./persona-setup.ts"
import { busyOnScreen, PersonTerminal, pickerOnScreen, startupDialog } from "./persona-terminal.ts"
import { stopGateRun } from "./run-agent.ts"

// ------------------------------------------------------------------------------------ options
const args = process.argv.slice(2)
const flag = (name: string, fallback?: string) => {
  const at = args.indexOf(`--${name}`)
  return at < 0 ? fallback : args[at + 1]
}
const choose = <T extends string>(name: string, allowed: readonly T[], fallback: T): T => {
  const value = flag(name, fallback) as T
  if (!allowed.includes(value)) {
    console.error(`--${name} must be one of ${allowed.join(", ")}`)
    process.exit(2)
  }
  return value
}
if (args.includes("--help")) {
  console.log(
    "usage: bun run persona [--agent claude-code|codex] [--builder claude-code|codex] [--plan in-app|terminal]\n" +
      "       [--build in-app|terminal] [--answers app|chat] [--size small|full] [--task <request>]\n" +
      "       [--codex-picker on|off] [--timeout-minutes n] [--stuck-minutes n] [--out dir] [--review] [--explore]",
  )
  process.exit(0)
}
const AGENTS = ["claude-code", "codex"] as const
const planner = choose("agent", AGENTS, "claude-code")
const builder = choose("builder", AGENTS, planner)
const planWhere = choose("plan", ["in-app", "terminal"] as const, "in-app")
const buildWhere = choose("build", ["in-app", "terminal"] as const, "terminal")
const answers = choose("answers", ["app", "chat"] as const, "chat")
const size = choose("size", ["small", "full"] as const, "small")
const codexPicker = choose("codex-picker", ["on", "off"] as const, "on") === "on"
const REQUEST =
  flag("task") ??
  (size === "small"
    ? "a simple hello world in Python, ask me about choices"
    : "a small command-line todo app in Python: add, list, done and remove items saved in a JSON file, with tests and a README; ask me about choices")
const TIMEOUT_MS = Number(flag("timeout-minutes", "75")) * 60_000
const STUCK_MS = Number(flag("stuck-minutes", "4")) * 60_000
const PATH_NAME = `plan ${planWhere}${planner !== "claude-code" ? ` (${planner})` : ""} · build ${buildWhere}${builder !== planner ? ` (${builder})` : ""} · answers ${answers} · ${size}`

const outRoot = flag("out") ?? mkdtempSync(join(tmpdir(), "ql-persona-evidence-"))
mkdirSync(join(outRoot, "screens"), { recursive: true })
const started = Date.now()
const log = (line: string) => {
  const stamp = new Date().toISOString().slice(11, 19)
  console.log(`[persona ${stamp}] ${line}`)
  appendFileSync(join(outRoot, "persona.log"), `[${stamp}] ${line}\n`)
}
const event = (kind: string, detail: Record<string, unknown>) =>
  appendFileSync(
    join(outRoot, "events.jsonl"),
    `${JSON.stringify({ at: Date.now(), t: Math.round((Date.now() - started) / 1000), kind, ...detail })}\n`,
  )

// ------------------------------------------------------------------------------------ records
type Invariant =
  | "actionable-or-working"
  | "no-unanswerable-question"
  | "one-session-named"
  | "finished-shows-finished"
  | "review-before-approve"
  | "person-can-act"
  | "typed-answer-accepted"
  | "planning-leaves-sources"
  | "no-local-address"
type Step = {
  n: number
  label: string
  at: number
  stage: string | null
  action: string | null
  visible: Omit<VisibleState, "agentTerminalText">
  invariants: Partial<Record<Invariant, { pass: boolean; detail?: string }>>
  screens: string[]
  layoutIssues: number
  axeViolations: number
}
type Finding = {
  title: string
  severity: "blocker" | "major" | "minor"
  step: number
  invariant?: Invariant
  detail: string
  screenshot?: string
  suggestion: string
}
const steps: Step[] = []
const findings: Finding[] = []
const actions: { at: number; step: number; what: string; how: string }[] = []
const typedAnswers: {
  step: number
  where: string
  text: string
  kind: "approval" | "choice" | "nudge"
  accepted: boolean | null
  detail?: string
}[] = []
const screens: ScreenRecord[] = []
let world: PersonaWorld | null = null
let browser: Browser | null = null
let page: Page | null = null
const terminals: PersonTerminal[] = []
let planTerminal: PersonTerminal | null = null
let buildTerminal: PersonTerminal | null = null
let stepNo = 0

function finding(f: Omit<Finding, "step"> & { step?: number }) {
  const step = f.step ?? stepNo
  const key = `${f.title}`
  if (findings.some((x) => x.title === key)) return
  findings.push({ ...f, step })
  log(`FINDING [${f.severity}] ${f.title}: ${f.detail}`)
  event("finding", { ...f, step })
}
function act(what: string, how: string) {
  actions.push({ at: Date.now(), step: stepNo, what, how })
  log(`person: ${what} (${how})`)
  event("action", { what, how, step: stepNo })
}

// ------------------------------------------------------------------------------------ observation
type TaskRow = {
  id: string
  slug: string
  title: string
  stage: string
  /** What Verify is doing (`checking | fixing | asked | yours | rechecking`), null outside Verify. */
  verifyMode?: string | null
  action: string | null
  gate?: { decision?: string; target?: string; opened?: number; locked?: string | null } | null
  question?: { id: string; question: string; choices: unknown[]; gate?: string | null } | null
  answers?: string
  session?: { agent?: string } | null
}
/** The person's review: Verify turned to them (mode yours, or rechecking after their comment). */
function inReview(task: TaskRow | null | undefined): task is TaskRow {
  return (
    task?.stage === "verify" && (task.verifyMode === "yours" || task.verifyMode === "rechecking")
  )
}
async function api<T>(path: string): Promise<T | null> {
  if (!world) return null
  try {
    const response = await fetch(`${world.base}${path}`, {
      headers: { "x-qualitylayer-token": world.token, origin: world.base },
    })
    return response.ok ? ((await response.json()) as T) : null
  } catch {
    return null
  }
}
async function currentTask(): Promise<TaskRow | null> {
  const listed = await api<{ tasks: TaskRow[] }>("/api/tasks")
  return listed?.tasks?.[0] ?? null
}
function runs() {
  return world ? listRuns(world.state) : []
}

// ------------------------------------------------------------------------------------ person actions
async function click(name: string | RegExp, how = "App", scope?: ReturnType<Page["locator"]>) {
  if (!page) throw new Error("no page")
  const root = scope ?? page
  const button = root
    .getByRole("button", { name, exact: typeof name === "string" })
    // A file input is a button too ("Start the build: attach files"); the person clicks buttons.
    .and(root.locator("button, [role=button]"))
    .filter({ visible: true })
    .first()
  if (!(await button.isVisible().catch(() => false))) return false
  if (!(await button.isEnabled().catch(() => false))) return false
  // A click that does not land (something covers the button) is what the person meets too.
  const failed = await button
    .click({ timeout: 5000 })
    .then(() => null)
    .catch((error: unknown) => String(error).split("\n").slice(0, 6).join(" ").slice(0, 600))
  if (failed) {
    event("click-failed", { name: String(name), error: failed })
    log(`click on ${String(name)} did not land: ${failed.slice(0, 200)}`)
    return false
  }
  act(`clicked ${String(name)}`, how)
  return true
}

async function startPlanningInApp() {
  if (!page || !world) throw new Error("no page")
  const opened =
    (await click("New task")) ||
    // On a calm Home the card stands open; its full card has every choice this run makes.
    (await click("All options")) ||
    (await click("Start your first task")) ||
    (await click(/^New$/))
  if (!opened)
    finding({
      title: "Home has no visible New task control",
      severity: "blocker",
      invariant: "person-can-act",
      detail: "The person cannot find a button to start a task on Home.",
      suggestion: "Keep New task visible on Home and in the sidebar.",
    })
  const card = page.getByTestId("new-task")
  await card.waitFor({ state: "visible", timeout: 10_000 })
  await card.getByRole("textbox").first().fill(REQUEST)
  act("typed the request into New task", "App")
  const project = card.getByRole("combobox", { name: /Project/ }).first()
  if (await project.isVisible().catch(() => false)) {
    const shown = (await project.textContent())?.trim() ?? ""
    if (!/hello/.test(shown)) {
      await project.click()
      await page.getByRole("option").filter({ hasText: "hello" }).first().click({ timeout: 5000 })
      act("picked the project hello", "App")
    }
  }
  const name = AGENT_NAMES[planner]
  const tab = card.getByRole("tab", { name, exact: true })
  const picker = card.getByRole("combobox", { name: /agent/i }).first()
  if (await tab.isVisible().catch(() => false)) {
    await tab.click()
    act(`chose ${name}`, "App")
  } else if (await picker.isVisible().catch(() => false)) {
    if ((await picker.textContent())?.trim() !== name) {
      await picker.click()
      await page.getByRole("option", { name, exact: true }).click()
      act(`chose ${name}`, "App")
    }
  }
  const inApp = card.getByRole("radio", { name: /In the App/ }).first()
  if (await inApp.isVisible().catch(() => false)) await inApp.check().catch(() => {})
  await capture("new-task-filled")
  const start = card.getByRole("button", { name: "Start planning", exact: true })
  await start.waitFor({ state: "visible", timeout: 5000 })
  if (!(await start.isEnabled())) {
    finding({
      title: "Start planning stays disabled with a request, project and agent chosen",
      severity: "blocker",
      invariant: "person-can-act",
      detail: (await card.innerText()).slice(-400),
      suggestion: "Say on the card what is missing, or enable Start planning.",
    })
    throw new Error("Start planning disabled")
  }
  await start.click()
  act("clicked Start planning (In the App)", "App")
}

async function startPlanningInTerminal() {
  if (!world) throw new Error("no world")
  planTerminal = new PersonTerminal(
    planner,
    world.executables[planner],
    world.repo,
    world.env,
    outRoot,
    "plan",
  )
  terminals.push(planTerminal)
  const pid = await planTerminal.start()
  log(`person's terminal: ${AGENT_NAMES[planner]} PID ${pid}`)
  await planTerminal.ready()
  const invoke = planner === "codex" ? "$ql" : "/ql"
  await planTerminal.type(`${invoke} ${REQUEST}`)
  act(`typed "${invoke} ${REQUEST}"`, "terminal")
}

/** The chat the person talks to now: the person's terminal, else the App's composer. */
async function sayInChat(text: string, kind: "approval" | "choice" | "nudge") {
  const term = currentTerminal()
  if (term) {
    if (pickerOnScreen(term.agent, term.screen()) && kind !== "nudge") {
      // In a picker a person presses the number of the choice.
      const digit = /^\s*(\d)/.exec(text)?.[1] ?? "1"
      await term.keys(digit)
      await Bun.sleep(400)
      if (pickerOnScreen(term.agent, term.screen())) await term.keys("\r")
      act(`pressed ${digit} in ${AGENT_NAMES[term.agent]}'s picker`, "terminal picker")
      typedAnswers.push({
        step: stepNo,
        where: "terminal picker",
        text: digit,
        kind,
        accepted: null,
      })
      return true
    }
    await term.type(text)
    act(`typed "${text}" in ${AGENT_NAMES[term.agent]}'s terminal`, "terminal chat")
    typedAnswers.push({ step: stepNo, where: "terminal", text, kind, accepted: null })
    return true
  }
  if (!page) return false
  await openAgentTab(page)
  const conversation = page.getByRole("tab", { name: CONVERSATION_TAB }).first()
  if (await conversation.isVisible().catch(() => false)) await conversation.click().catch(() => {})
  const field = page.locator('textarea[placeholder^="Message "]').filter({ visible: true }).first()
  if (
    !(await field.isVisible().catch(() => false)) ||
    !(await field.isEnabled().catch(() => false))
  ) {
    // The terminal view of the App's agent: type there.
    const terminal = page.locator('[data-run-active="true"] [data-terminal-surface]').first()
    if (await terminal.isVisible().catch(() => false)) {
      await terminal.click()
      await page.keyboard.type(text, { delay: 25 })
      await page.keyboard.press("Enter")
      act(`typed "${text}" in the App's agent terminal`, "App terminal")
      typedAnswers.push({ step: stepNo, where: "App terminal", text, kind, accepted: null })
      return true
    }
    finding({
      title: "No chat to type an answer into",
      severity: "major",
      invariant: "person-can-act",
      detail: "Neither the Agent tab's composer nor its terminal is available to type into.",
      suggestion: "Keep the composer usable whenever the agent waits for the person.",
    })
    return false
  }
  await field.click()
  await field.pressSequentially(text, { delay: 30 })
  await field.press("Enter")
  act(`typed "${text}" in the App's composer`, "App composer")
  // What the composer showed right after: sent (empty), kept as a draft, or a problem line.
  await page.waitForTimeout(1500)
  const left = await field.inputValue().catch(() => "")
  const problem = await page
    .locator(".cv-problem")
    .filter({ visible: true })
    .first()
    .innerText()
    .catch(() => "")
  const shot = join(outRoot, "screens", `typed-${typedAnswers.length + 1}.png`)
  await page.screenshot({ path: shot }).catch(() => {})
  typedAnswers.push({
    step: stepNo,
    where: "App composer",
    text,
    kind,
    accepted: null,
    detail: `${left ? `draft kept: "${left}"` : "composer cleared"}${problem ? ` · ${problem}` : ""} · ${shot}`,
  })
  return true
}

/** The App agent's own terminal, as the Agent tab's Terminal view shows it. */
async function appTerminalText(): Promise<string> {
  if (!page) return ""
  await openAgentTab(page)
  const terminalView = page.getByRole("tab", { name: "Terminal", exact: true }).first()
  if (await terminalView.isVisible().catch(() => false)) {
    const shown = await terminalView.getAttribute("aria-selected").catch(() => null)
    if (shown !== "true") await terminalView.click().catch(() => {})
  }
  return page
    .evaluate(`(() => {
      const tree = [...document.querySelectorAll('.xterm-accessibility-tree')].find(el => el.getClientRects().length) ?? document.querySelector('.xterm-accessibility-tree')
      if (tree) return [...tree.children].map(r => r.textContent ?? '').join('\\n')
      const rows = [...document.querySelectorAll('.xterm-rows > div')]
      return rows.map(r => r.textContent ?? '').join('\\n')
    })()`)
    .then((text) => String(text ?? ""))
    .catch(() => "")
}

/** Keys into the App agent's terminal, as a person types them there. */
async function appTerminalKeys(input: string) {
  if (!page) return
  const surface = page.locator("[data-terminal-surface]").filter({ visible: true }).first()
  await surface.click().catch(() => {})
  // biome-ignore lint/suspicious/noControlCharactersInRegex: arrow and Enter sequences become key presses
  for (const key of input.match(/\u001b\[[ABCD]|\r|[^\r\u001b]+/g) ?? []) {
    const named = {
      "\u001b[A": "ArrowUp",
      "\u001b[B": "ArrowDown",
      "\u001b[C": "ArrowRight",
      "\u001b[D": "ArrowLeft",
      "\r": "Enter",
    }[key]
    if (named) await page.keyboard.press(named)
    else await page.keyboard.type(key, { delay: 25 })
  }
}

const appDialogs: { dialog: string; at: number; step: number }[] = []
/** A startup screen in the App agent's terminal (theme, trust, bypass warning) the person must pass. */
async function passAppStartup(): Promise<boolean> {
  if (!world) return false
  // Only while an App agent is still starting: afterwards the person keeps the view they chose.
  const run = runs().find(
    (r) => (r.status === "running" || r.status === "starting") && !r.firstPromptAt,
  )
  if (!run) return false
  const text = await appTerminalText()
  const dialog = startupDialog(run.agent as PersonaAgent, text, world.repo)
  if (!dialog) return false
  const recent = appDialogs.filter((d) => d.dialog === dialog.dialog && Date.now() - d.at < 4000)
  if (recent.length) return false
  appDialogs.push({ dialog: dialog.dialog, at: Date.now(), step: stepNo })
  if (appDialogs.filter((d) => d.dialog === dialog.dialog).length === 1) {
    await capture(`app-terminal-${dialog.dialog}`)
    finding({
      title: `The App-started agent stops at its ${dialog.dialog} screen in the Agent tab`,
      severity:
        dialog.dialog === "theme" || dialog.dialog === "security-notice" ? "minor" : "major",
      invariant: "person-can-act",
      detail: `Started from New task "In the App", ${AGENT_NAMES[run.agent as PersonaAgent]} showed its ${dialog.dialog} screen in the Agent tab's terminal; the task page said nothing about it. (A fresh agent profile; a person's first App start looks the same.)`,
      screenshot: shotOf(),
      suggestion:
        "Pass the agent's own first-run screens for managed App starts (theme, trust, bypass notice) or show a clear 'answer in the Agent tab' prompt on the task page.",
    })
  }
  await appTerminalKeys(dialog.input)
  act(`answered ${dialog.dialog} in the App's agent terminal`, "App terminal")
  return true
}

// ------------------------------------------------------------------------------------ a comment on the code
const FEEDBACK_COMMENT =
  "Quick question while you build: will the README say how to run the tests? Please answer here."
const feedback: {
  sentAt: number
  answeredAt: number | null
  answer: string | null
  stage: string
  how: string
} = {
  sentAt: 0,
  answeredAt: null,
  answer: null,
  stage: "",
  how: "",
}
/** Opens the code beside the page, the way the stage's switch offers it; false when there is none yet. */
async function openCode(): Promise<boolean> {
  if (!page || !(await click(/^Code, \d+ files?$/))) return false
  const code = page.getByTestId("review-workspace")
  return code.waitFor({ state: "visible", timeout: 10_000 }).then(
    () => true,
    () => false,
  )
}

/** The person comments on a line of the code while the agents work; nothing yet when no file changed. */
async function sendFeedback(task: TaskRow): Promise<boolean> {
  if (!page || !(await openCode())) return false
  feedback.sentAt = Date.now()
  feedback.stage = task.stage
  const lines = page.getByTestId("review-workspace").getByPlaceholder("Lines").first()
  await lines.fill("1").catch(() => {})
  await lines.press("Enter").catch(() => {})
  const field = page.getByTestId("quick-ask").getByRole("textbox").first()
  if (
    !(await field
      .waitFor({ state: "visible" })
      .then(() => true)
      .catch(() => false))
  ) {
    feedback.how = "no field"
    finding({
      title: "A line of the code offers no field to comment in while the agents work",
      severity: "major",
      invariant: "person-can-act",
      detail: (
        await page
          .getByTestId("review-workspace")
          .innerText()
          .catch(() => "")
      ).slice(0, 400),
      screenshot: shotOf(),
      suggestion: "Open the comment field on the chosen line at every stage with code.",
    })
    await page.keyboard.press("Escape").catch(() => {})
    return true
  }
  await field.pressSequentially(FEEDBACK_COMMENT, { delay: 12 })
  await field.press("Enter")
  feedback.how = "line comment"
  act("commented on a line of the code while the agents work", "App")
  await capture("line-comment-sent", task)
  await page.keyboard.press("Escape").catch(() => {})
  await page.waitForTimeout(500)
  return true
}
/** Whether the agent answered the comment, by its thread record. */
async function checkFeedback(task: TaskRow | null) {
  if (
    !page ||
    !world ||
    !task ||
    feedback.sentAt === 0 ||
    feedback.answeredAt !== null ||
    feedback.how !== "line comment"
  )
    return
  const threads = await api<{
    threads: { comments: { remark: string; answer?: string; answered?: number }[] }[]
  }>(`/api/tasks/${encodeURIComponent(task.id)}/interaction/docs/threads`)
  const comment = threads?.threads
    ?.flatMap((t) => t.comments)
    .find((c) => c.remark?.includes("README say how to run the tests"))
  if (comment?.answer) {
    feedback.answeredAt = comment.answered ?? Date.now()
    feedback.answer = comment.answer
    const seconds = Math.round((feedback.answeredAt - feedback.sentAt) / 1000)
    log(`Line comment answered after ${seconds} s: ${comment.answer.slice(0, 120)}`)
    await capture("line-comment-answered", task)
    if (seconds > 90)
      finding({
        title: `A comment on the code was answered only after ${seconds} s`,
        severity: "major",
        detail: `Sent at ${feedback.stage}; answer: ${comment.answer.slice(0, 200)}`,
        screenshot: shotOf(),
        suggestion:
          "Deliver comments on the code to the working agent within a minute, also when it runs outside the App.",
      })
    return
  }
  if (
    Date.now() - feedback.sentAt > 90_000 &&
    !findings.some((f) => f.title.startsWith("A comment on the code"))
  ) {
    finding({
      title: "A comment on the code got no answer within 90 s",
      severity: "major",
      detail: `Sent at ${feedback.stage} via ${feedback.how}; thread record: ${JSON.stringify(comment ?? null).slice(0, 300)}`,
      screenshot: shotOf(),
      suggestion:
        "Deliver comments on the code to the working agent within a minute, also when it runs outside the App.",
    })
  }
}

function currentTerminal(): PersonTerminal | null {
  if (buildTerminal && buildTerminal.exitCode === null) return buildTerminal
  // Once the build runs in the App, the person talks to it there, not to the planner's terminal.
  if (planTerminal && planTerminal.exitCode === null && !buildTerminal && !buildStarted)
    return planTerminal
  return null
}

// ------------------------------------------------------------------------------------ steps
let lastSignature = ""
async function capture(label: string, task?: TaskRow | null) {
  if (!page) return
  stepNo++
  const row = task === undefined ? await currentTask() : task
  const visible = await visibleState(page).catch(() => null)
  const records = await captureStep(page, outRoot, stepNo, label)
  screens.push(...records)
  for (const term of terminals)
    term.save(join(outRoot, `terminal-${String(stepNo).padStart(3, "0")}-${term.name}.txt`))
  const { agentTerminalText: _drop, ...shown } = visible ?? ({} as VisibleState)
  steps.push({
    n: stepNo,
    label,
    at: Date.now(),
    stage: row?.stage ?? null,
    action: row?.action ?? null,
    visible: shown as Step["visible"],
    invariants: {},
    screens: records.map((r) => r.file),
    layoutIssues: records.reduce((sum, r) => sum + r.layout.length, 0),
    axeViolations: records.reduce((sum, r) => sum + r.axe.length, 0),
  })
  log(
    `step ${stepNo}: ${label} (${row?.stage ?? "no task"}/${row?.action ?? "-"}) · ${records.length} screens`,
  )
  event("step", { step: stepNo, label, stage: row?.stage, action: row?.action, visible: shown })
}
function mark(invariant: Invariant, pass: boolean, detail?: string) {
  const step = steps.at(-1)
  if (!step) return
  const prior = step.invariants[invariant]
  if (prior && !prior.pass) return
  step.invariants[invariant] = { pass, ...(detail ? { detail } : {}) }
}
function shotOf(step = steps.at(-1)) {
  return step?.screens.find((s) => s.includes("-task-1440-light")) ?? step?.screens[0]
}

// ------------------------------------------------------------------------------------ invariants
function checkInvariants(task: TaskRow | null, visible: VisibleState) {
  const term = currentTerminal()
  const termBusy = term ? busyOnScreen(term.screen()) : false
  const working = visible.statusState === "working" || termBusy
  const shipped = task?.stage === "shipped"
  const actionable =
    visible.turnControls.length > 0 || visible.dialogs.some((d) => d.controls.length)
  mark(
    "actionable-or-working",
    actionable || working || shipped || Boolean(term && !termBusy),
    `controls: ${visible.turnControls.slice(0, 6).join(" | ") || "none"}; status ${visible.statusState ?? "none"}`,
  )
  // A question the terminal agent asked is answered there, or here after "Answer here instead".
  const elsewhere = visible.turnControls.some((c) => /^Answer here instead/.test(c))
  for (const card of visible.questionCards) {
    const answerable = elsewhere || card.controls.some((c) => !/^(Copy|Open|Show|More)/i.test(c))
    mark(
      "no-unanswerable-question",
      answerable,
      `${card.kind}: "${card.title}" controls: ${card.controls.join(" | ") || "none"} · width ${card.width}px`,
    )
    if (!answerable)
      finding({
        title: `Question card without a way to answer: ${card.title.slice(0, 60) || card.kind}`,
        severity: "blocker",
        invariant: "no-unanswerable-question",
        detail: `A ${card.kind} card (${card.width}px wide) shows "${card.title}" with controls [${card.controls.join(", ")}].`,
        screenshot: shotOf(),
        suggestion:
          "Give every question shown in the App its choices as buttons, or a clear primary action that takes the person to where it is answered.",
      })
  }
  const names = [visible.topAgent, visible.composerAgent].filter(Boolean) as string[]
  const footerAgent = visible.footerText
    ? (Object.values(AGENT_NAMES).find((n) => visible.footerText?.includes(n)) ?? null)
    : null
  if (footerAgent) names.push(footerAgent)
  if (names.length >= 2) {
    const same = names.every((n) => n === names[0])
    mark(
      "one-session-named",
      same,
      `top bar ${visible.topAgent} · composer ${visible.composerAgent} · footer ${footerAgent}`,
    )
    if (!same)
      finding({
        title: "Top bar, composer and footer name different agents",
        severity: "major",
        invariant: "one-session-named",
        detail: `top bar: ${visible.topAgent}; composer: ${visible.composerAgent}; footer: ${visible.footerText}`,
        screenshot: shotOf(),
        suggestion:
          "Derive the top bar chip, the composer and the footer from the one session bound to the task.",
      })
  }
}

/** Until the Plan is approved nothing but the task's own folder changes. */
function checkPlanning(task: TaskRow | null) {
  if (!world || task?.stage !== "plan" || task.gate?.decision === "approved") return
  const status = Bun.spawnSync(["git", "status", "--porcelain"], { cwd: world.repo })
  const touched = touchedWhilePlanning(status.stdout.toString())
  mark("planning-leaves-sources", touched.length === 0, touched.join(", ") || "no source changed")
  if (touched.length > 0)
    finding({
      title: "The planner changed source files before the Plan was approved",
      severity: "blocker",
      invariant: "planning-leaves-sources",
      detail: `changed: ${touched.join(", ")}`,
      screenshot: shotOf(),
      suggestion: "Planning writes the task's folder only; the build starts after the approval.",
    })
}

/** The agents name the App, never its local address: a person opens the App, not a link. */
async function checkAddresses(live: PersonaWorld) {
  const homes = [
    join(live.env.HOME ?? live.home, ".claude", "projects"),
    join(live.env.CODEX_HOME ?? live.home, "sessions"),
  ]
  const links: string[] = []
  for (const home of homes.filter((folder) => existsSync(folder)))
    for (const file of new Bun.Glob("**/*.jsonl").scanSync({ cwd: home, dot: true }))
      links.push(...localAddressesSaid(await Bun.file(join(home, file)).text(), live.base))
  mark("no-local-address", links.length === 0, links[0]?.slice(0, 200))
  if (links.length > 0)
    finding({
      title: "An agent sent the person to the App's local address",
      severity: "major",
      invariant: "no-local-address",
      detail: links.map((text) => text.slice(0, 200)).join("\n"),
      screenshot: shotOf(),
      suggestion: "Say the QualityLayer App, without a link.",
    })
}

/** A session that ended must not look like it is still working. */
function checkFinished(
  task: TaskRow | null,
  visible: VisibleState,
  quietSince: Map<string, number>,
) {
  const ended: string[] = []
  for (const term of terminals) {
    const idle = term.exitCode !== null || !busyOnScreen(term.screen())
    const key = `term:${term.name}`
    if (!idle) quietSince.delete(key)
    else if (!quietSince.has(key)) quietSince.set(key, Date.now())
    if (idle && Date.now() - (quietSince.get(key) ?? Date.now()) > 90_000) ended.push(term.name)
  }
  const appRunning = runs().some((run) => run.status === "running")
  const allQuiet =
    ended.length === terminals.length &&
    terminals.length > 0 &&
    !appRunning &&
    task?.stage !== undefined
  if (allQuiet && visible.statusState === "working") {
    mark("finished-shows-finished", false, `App says working: ${visible.statusWords}`)
    finding({
      title: "The App shows the agent working after every session went quiet",
      severity: "major",
      invariant: "finished-shows-finished",
      detail: `Terminal sessions idle for 90 s (${ended.join(", ")}), no App run running; status: ${visible.statusWords}`,
      screenshot: shotOf(),
      suggestion:
        "End the live status from the session's turn-end hook or its record, not only from an App run.",
    })
  } else if (allQuiet) mark("finished-shows-finished", true, `status ${visible.statusState}`)
  // The planning session after the build started elsewhere.
  if (buildTerminal && task && ["implement", "verify", "shipped"].includes(task.stage)) {
    const planners = runs().filter(
      (run) =>
        run.purpose.kind !== "task" || (run.purpose as { phase?: string }).phase === "planning",
    )
    const stillRunning = planners.filter((run) => run.status === "running")
    if (
      stillRunning.length &&
      Date.now() - (quietSince.get("build-started") ?? Date.now()) > 5 * 60_000
    )
      finding({
        title: "The App's planning session never finishes while the build runs in the terminal",
        severity: "major",
        invariant: "finished-shows-finished",
        detail: `App run(s) ${stillRunning.map((r) => `${r.id.slice(0, 8)} ${r.agent} ${r.status}`).join(", ")} still running 5 min after the build started in the terminal at stage ${task.stage}.`,
        screenshot: shotOf(),
        suggestion:
          "When the Plan is approved and the build starts outside the App, settle the planning session (complete its turn and show it as finished).",
      })
  }
}

// ------------------------------------------------------------------------------------ the person
const answered = new Set<string>()
let approvalTries = 0
let choiceTries = 0
let buildStarted = false
let reviewOpened = false
let finalApproved = false
let planApprovedAt = 0
let lastProgress = Date.now()
let lastStuckNudge = 0
/** How long a typed answer may take to show in the App: the agent reads it on its next turn. */
const TYPED_WAIT_MS = 180_000
let unacceptedInRow = 0
let finalSaid = 0
let startRefusals = 0
let reviewSeenAt = 0
const shipped: Record<string, string> = {}
const plannerProbe: { at: number; result: "approved" | "refused" | null } = { at: 0, result: null }
let planSaid = 0
let pendingTyped: {
  at: number
  kind: "approval" | "choice"
  text: string
  /** The choice the person meant (the recommended label), or "approve". */
  intended: string
  /** The question the App showed when the person typed. */
  question: string | null
  gate: string
} | null = null

/** The question the App shows now: the batch's current question, else the single question card. */
function openQuestion(visible: VisibleState): string | null {
  const card =
    visible.questionCards.find((c) => c.kind === "batch-question") ??
    visible.questionCards.find((c) => c.kind === "focus-card")
  return card?.title?.trim() || null
}
/** What the App recorded for a batch question: "Question n: <title>. Answered: <answer>". */
function answeredAs(visible: VisibleState, title: string): string | null {
  for (const card of visible.questionCards)
    for (const control of card.controls) {
      const match = /^Question \d+: (.*?)\. Answered: (.*?)(?:\. Change it)?$/.exec(control)
      if (match && match[1]?.trim() === title) return match[2] ?? ""
    }
  return null
}
/** Whether the last typed answer reached the App; judged every tick, by what is on screen. */
function settleTyped(task: TaskRow | null, visible: VisibleState) {
  if (!pendingTyped) return
  const last = typedAnswers.at(-1)
  let recorded: string | null = null
  let taken = false
  if (pendingTyped.kind === "approval")
    taken =
      `${task?.stage}|${task?.gate?.decision ?? ""}|${task?.action ?? ""}` !== pendingTyped.gate
  else if (pendingTyped.question) {
    recorded = answeredAs(visible, pendingTyped.question)
    taken =
      recorded !== null ||
      !visible.questionCards.some((c) => c.title.trim() === pendingTyped?.question) ||
      (task?.stage !== undefined && !pendingTyped.gate.startsWith(`${task.stage}|`))
  }
  if (!taken) return
  if (last && last.accepted === null) {
    last.accepted = true
    last.detail = `taken after ${Math.round((Date.now() - pendingTyped.at) / 1000)} s${recorded !== null ? ` · recorded "${recorded}"` : ""} · ${last.detail ?? ""}`
  }
  // The control's name is cut at 80 characters and ends ". Change it": keep only the answer.
  const shown =
    recorded
      ?.replace(/\.\s*C(?:h(?:a(?:n(?:g(?:e(?:\s.*)?)?)?)?)?)?\s*$/, "")
      .replace(/[….]+$/, "")
      .trim() ?? ""
  if (recorded !== null && pendingTyped.intended && !pendingTyped.intended.startsWith(shown))
    finding({
      title: `Chat answer "${pendingTyped.text}" recorded as "${recorded}"`,
      severity: "minor",
      invariant: "typed-answer-accepted",
      detail: `The person meant the recommended choice "${pendingTyped.intended}" for "${pendingTyped.question}" and typed "${pendingTyped.text}"; the App recorded "${recorded}".`,
      screenshot: shotOf(),
      suggestion:
        "Map a typed answer to the matching choice (number, label, 'the first one', typos) and record that choice, not the typed words.",
    })
  log(`typed answer "${pendingTyped.text}" taken${recorded !== null ? ` as "${recorded}"` : ""}`)
  pendingTyped = null
  unacceptedInRow = 0
}

/** What the person does when a question or approval is on screen. */
async function answer(task: TaskRow | null, shownAtTick: VisibleState): Promise<boolean> {
  if (!page) return false
  let visible = shownAtTick
  // 1. The Start the build dialog (after Approve Plan, or from the Start the build button).
  const dialog = page
    .getByRole("dialog", { name: /Start the build/ })
    .filter({ visible: true })
    .first()
  if (await dialog.isVisible().catch(() => false)) {
    await startBuild(dialog)
    return true
  }
  // 2. The review: the person reads the code before approving the change.
  if (inReview(task) && !reviewOpened) {
    // A person goes to the Verify step first: its tab in the step row.
    if (!visible.codeSide) {
      const tab = page
        .getByRole("navigation", { name: /steps/ })
        .getByRole("button", { name: /^\s*Verify\b/ })
        .filter({ visible: true })
        .first()
      if (await tab.isVisible().catch(() => false)) {
        await tab.click().catch(() => {})
        act("opened the Verify step", "App")
        await page.waitForTimeout(1200)
        visible = await visibleState(page).catch(() => visible)
        await capture("review-step-open", task)
      }
    }
    if (visible.codeSide && (await openCode())) {
      await page.waitForTimeout(1500)
      reviewOpened = true
      mark("review-before-approve", true, "the code opened beside the result")
      await capture("review-the-code-open", task)
      await page.keyboard.press("Escape").catch(() => {})
      await page.waitForTimeout(500)
      return true
    }
    if (task.action === "final") {
      mark("review-before-approve", false, "no Code side at the final gate")
      finding({
        title: "The result has no way to read the code before approving",
        severity: "blocker",
        invariant: "review-before-approve",
        detail: `At the person's review (stage verify, action final) the page shows no Code side; controls: ${visible.turnControls.join(" | ")}`,
        screenshot: shotOf(),
        suggestion: "Show the Code tab beside the steps.",
      })
      reviewOpened = true
    }
  }
  const signature = `${task?.stage}|${task?.action}|${task?.gate?.decision}|${task?.question?.id ?? ""}`
  // 3. A question with choices on screen.
  const choices = page
    .locator('[data-testid="focus-choice"], [data-testid="batch-choice"]')
    .filter({ visible: true })
  const count = await choices.count().catch(() => 0)
  const planApprove = page
    .getByRole("button", { name: /^(Choose where to build|Approve and build here|Approve Plan)$/ })
    .filter({ visible: true })
    .first()
  const finalApprove = page
    .getByRole("button", { name: "Approve result", exact: true })
    .filter({ visible: true })
    .first()
  const approvalVisible =
    ((await planApprove.isVisible().catch(() => false)) &&
      (await planApprove.isEnabled().catch(() => false))) ||
    (inReview(task) && (await finalApprove.isVisible().catch(() => false)))
  // At the review a person reads the change before approving: no typed approval until the code
  // was opened, or two minutes passed without one to open (that is then a finding above).
  if (inReview(task) && reviewSeenAt === 0) reviewSeenAt = Date.now()
  if (inReview(task) && !reviewOpened && Date.now() - reviewSeenAt < 120_000) return false
  if (answers === "chat" && (count > 0 || approvalVisible || task?.gate?.decision === "pending")) {
    if (pendingTyped && Date.now() - pendingTyped.at < TYPED_WAIT_MS) return false
    if (pendingTyped) {
      // The last typed answer changed nothing on screen: the agent did not take it.
      const last = typedAnswers.at(-1)
      if (last && last.accepted === null) {
        last.accepted = false
        last.detail = `no visible change after ${TYPED_WAIT_MS / 1000} s (${pendingTyped.question ?? signature}) · ${last.detail ?? ""}`
      }
      finding({
        title: `Typed ${pendingTyped.kind} "${pendingTyped.text}" not taken`,
        severity: "major",
        invariant: "typed-answer-accepted",
        detail: `The person typed "${pendingTyped.text}" in the agent's chat while the App showed ${pendingTyped.question ? `"${pendingTyped.question}"` : `the ${task?.stage} approval`}; ${TYPED_WAIT_MS / 1000} s later the App still showed it open.`,
        screenshot: shotOf(),
        suggestion:
          "Apply a clear answer typed in the chat (a number, the label, 'approve', 'looks good', small typos) to the question the App shows, and record it as the App answer.",
      })
      pendingTyped = null
      if (++unacceptedInRow >= 3) {
        // The person gives up on the chat for this question and uses the App.
        log("person gives up on the chat for this question and answers in the App")
        unacceptedInRow = 0
        return answerInApp(task, count, planApprove, finalApprove)
      }
    }
    const isApproval = approvalVisible || (count === 0 && task?.gate?.decision === "pending")
    if (!isApproval && count === 0) return false
    const label = count
      ? ((await choices
          .first()
          .locator(".cl-label")
          .first()
          .textContent()
          .catch(() => null)) ??
        (await choices
          .first()
          .innerText()
          .catch(() => "")))
      : ""
    // At the final gate the person approves the change, not the Plan.
    // --final-says "1|Confirmed|looks good" and --plan-says fix the words, in order, for a retest.
    const scripted = (flag(inReview(task) ? "final-says" : "plan-says") ?? "")
      .split("|")
      .filter(Boolean)
    const said = isApproval ? (inReview(task) ? finalSaid++ : planSaid++) : -1
    const text = isApproval
      ? scripted[said] !== undefined
        ? (scripted[said] as string)
        : inReview(task)
          ? approvalPhrasing(approvalTries++).replace("approve the plan", "approve it")
          : approvalPhrasing(approvalTries++)
      : choicePhrasing(choiceTries++, label || "yes")
    if (await sayInChat(text, isApproval ? "approval" : "choice"))
      pendingTyped = {
        at: Date.now(),
        kind: isApproval ? "approval" : "choice",
        text,
        intended: isApproval ? "approve" : label.trim(),
        question: isApproval ? null : openQuestion(visible),
        gate: `${task?.stage}|${task?.gate?.decision ?? ""}|${task?.action ?? ""}`,
      }
    return true
  }
  return answerInApp(task, count, planApprove, finalApprove)
}

async function answerInApp(
  task: TaskRow | null,
  count: number,
  planApprove: ReturnType<Page["locator"]>,
  finalApprove: ReturnType<Page["locator"]>,
): Promise<boolean> {
  if (!page) return false
  // A question the terminal agent asked shows in the App as "Answer in <agent>"; a person who
  // answers in the App takes it here.
  if (count === 0 && (await click(/^Answer here instead/))) {
    await page.waitForTimeout(800)
    await capture("answer-here-instead", task)
    return true
  }
  if (count > 0) {
    const recommended = page
      .locator(
        '[data-testid="focus-choice"][data-recommended="true"], [data-testid="batch-choice"][data-recommended="true"]:is(button, label), [data-testid="batch-choice"][data-recommended="true"] [data-testid="batch-choice-choose"]',
      )
      .filter({ visible: true })
      .first()
    const target = (await recommended.isVisible().catch(() => false))
      ? recommended
      : page
          .locator('[data-testid="focus-choice"], [data-testid="batch-choice"]')
          .filter({ visible: true })
          .first()
    const text = ((await target.innerText().catch(() => "")) || "").split("\n")[0]
    const key = `${task?.question?.id ?? ""}:${text}:${stepNo}`
    if (answered.has(key)) return false
    answered.add(key)
    await target.click({ timeout: 5000 }).catch(() => {})
    act(`clicked the choice "${text}"`, "App")
    return true
  }
  for (const name of [/^Agree$/, /^Looks right$/, /^Yes$/]) if (await click(name)) return true
  if (
    (await planApprove.isVisible().catch(() => false)) &&
    (await planApprove.isEnabled().catch(() => false))
  ) {
    const actionLabel = (await planApprove.innerText()).trim()
    await planApprove.click()
    act(`clicked ${actionLabel}`, "App")
    planApprovedAt = Date.now()
    return true
  }
  if (inReview(task) && (await finalApprove.isVisible().catch(() => false))) {
    if (!(await finalApprove.isEnabled().catch(() => false))) return false
    await finalApprove.click()
    act("clicked Approve result", "App")
    finalApproved = true
    return true
  }
  return false
}

/** Start the build: In the App with the builder, or In my own agent with the prompt pasted. */
async function startBuild(dialog: ReturnType<Page["locator"]>) {
  if (!page || !world) return
  await capture("start-the-build-dialog")
  const where = buildWhere === "in-app" ? /In the App/ : /terminal/i
  const radio = dialog.getByRole("radio", { name: where }).first()
  if (await radio.isVisible().catch(() => false)) {
    await radio.check().catch(() => {})
    act(`chose ${buildWhere === "in-app" ? "In the App" : "In my own agent"}`, "App")
  } else
    finding({
      title: `Start the build offers no ${buildWhere === "in-app" ? "In the App" : "terminal"} choice`,
      severity: "blocker",
      invariant: "person-can-act",
      detail: (await dialog.innerText().catch(() => "")).slice(0, 500),
      screenshot: shotOf(),
      suggestion: "Offer both places to build in the Start the build dialog.",
    })
  const picker = dialog.getByRole("combobox", { name: /agent/i }).first()
  const name = AGENT_NAMES[builder]
  if (await picker.isVisible().catch(() => false)) {
    if ((await picker.textContent())?.trim() !== name) {
      await picker.click().catch(() => {})
      await page
        .getByRole("option", { name, exact: true })
        .click()
        .catch(() => {})
      act(`chose ${name} to build`, "App")
    }
  } else {
    const tab = dialog.getByRole("tab", { name, exact: true })
    if (await tab.isVisible().catch(() => false)) await tab.click()
  }
  const busy = dialog.getByRole("checkbox", { name: /session is working/i })
  if (await busy.isVisible().catch(() => false)) await busy.check().catch(() => {})
  await page.waitForTimeout(500)
  await capture("start-the-build-chosen")
  if (buildWhere === "in-app") {
    const started = page
      .waitForResponse(
        (reply) =>
          new URL(reply.url()).pathname === "/api/agent-runs" &&
          reply.request().method() === "POST",
        { timeout: 15_000 },
      )
      .then(async (reply) => ({ status: reply.status(), body: (await reply.text()).slice(0, 400) }))
      .catch(() => null)
    for (const label of [/^Approve & start/, /^Start the build/, /^Start$/, /^Approve and start/])
      if (await click(label, "App", dialog)) {
        const reply = await started
        await page.waitForTimeout(800)
        await capture("start-the-build-clicked")
        if (reply && reply.status < 300) {
          buildStarted = true
          return
        }
        startRefusals++
        // What the dialog's start needs: the App's list of runs (null keeps Start silent).
        event("start-diagnosis", {
          runs: await page
            .evaluate(
              "fetch('/api/agent-runs').then(r => r.status + ' ' + r.statusText).catch(e => String(e))",
            )
            .catch((e) => String(e)),
          dialog: (await dialog.innerText().catch(() => "closed")).slice(0, 800),
          html: (await dialog.innerHTML().catch(() => "")).slice(-1500),
        })
        finding({
          title: "Start the build In the App does not start the agent",
          severity: "blocker",
          invariant: "person-can-act",
          detail: `After clicking the start button: ${reply ? `HTTP ${reply.status} ${reply.body}` : "no start request was sent within 15 s"}; the dialog shows: ${(await dialog.innerText().catch(() => "closed")).slice(0, 300)}`,
          screenshot: shotOf(),
          suggestion:
            "Start the App agent from the dialog, or say in the dialog why it cannot start.",
        })
        if (startRefusals >= 3)
          throw new Error("Start the build did not start the agent three times")
        return
      }
    finding({
      title: "Start the build has no enabled start button for In the App",
      severity: "blocker",
      invariant: "person-can-act",
      detail: (await dialog.innerText().catch(() => "")).slice(0, 600),
      screenshot: shotOf(),
      suggestion: "Enable the start button once the agent and place are chosen.",
    })
    return
  }
  // In my own agent: the person copies the prompt the App shows and pastes it into a fresh agent.
  await page
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: world.base })
  let prompt = ""
  for (const label of [/^Copy prompt/, /^Approve & copy/, /^Copy/])
    if (await click(label, "App", dialog)) {
      await page.waitForTimeout(400)
      prompt = (await page.evaluate("navigator.clipboard.readText()").catch(() => "")) as string
      if (prompt) break
    }
  if (!prompt) {
    const shown = dialog.locator("pre, code, textarea, [data-testid*=prompt]").first()
    prompt = ((await shown.innerText().catch(() => "")) || "").trim()
  }
  if (!prompt) {
    finding({
      title: "Start the build in my terminal shows no prompt to copy",
      severity: "blocker",
      invariant: "person-can-act",
      detail: (await dialog.innerText().catch(() => "")).slice(0, 600),
      screenshot: shotOf(),
      suggestion: "Show the prompt and a Copy button when In my own agent is chosen.",
    })
    return
  }
  writeFileSync(join(outRoot, "build-prompt.txt"), `${prompt}\n`)
  // Close the dialog the way a person does once the prompt is copied.
  for (const label of [/^Done$/, /^Close$/]) if (await click(label, "App", dialog)) break
  if (await dialog.isVisible().catch(() => false))
    await page.keyboard.press("Escape").catch(() => {})
  buildTerminal = new PersonTerminal(
    builder,
    world.executables[builder],
    world.repo,
    world.env,
    outRoot,
    "build",
  )
  terminals.push(buildTerminal)
  const pid = await buildTerminal.start()
  log(`person's terminal: ${AGENT_NAMES[builder]} PID ${pid} for the build`)
  await buildTerminal.ready()
  await buildTerminal.paste(prompt)
  act(`pasted the build prompt (${prompt.length} chars) into ${AGENT_NAMES[builder]}`, "terminal")
  buildStarted = true
}

/** After the Plan is approved in the chat, the build is started from the App's visible control. */
async function startBuildFromPage(task: TaskRow | null): Promise<boolean> {
  if (!page || buildStarted) return false
  if (!task || !["plan", "implement"].includes(task.stage)) return false
  if (task.gate?.decision === "pending") return false
  if (task.action !== "implement") return false
  for (const label of [/^Start the build/, /^Start building/]) if (await click(label)) return true
  return false
}

// ------------------------------------------------------------------------------------ main
async function main() {
  log(`persona path: ${PATH_NAME}`)
  log(`request: ${REQUEST}`)
  log(`evidence: ${outRoot}`)
  world = await preparePersonaWorld({
    out: outRoot,
    binary: flag("binary"),
    codexPicker,
    freshProfile: args.includes("--fresh-profile"),
    log,
  })
  log(`world: ${world.root}`)
  // Harness setup, not the person: the native folder picker cannot be driven, so the project is
  // registered through the same route Add a project uses.
  const registered = await fetch(`${world.base}/api/projects/folders`, {
    method: "POST",
    headers: {
      "x-qualitylayer-token": world.token,
      origin: world.base,
      "content-type": "application/json",
    },
    body: JSON.stringify({ path: world.repo, initialize: false }),
  })
  if (!registered.ok) throw new Error(`project registration failed: ${registered.status}`)
  const chromeHome = mkdtempSync(join(tmpdir(), "ql-persona-chrome-"))
  browser = await chromium.launch({
    headless: true,
    args: ["--use-mock-keychain", "--password-store=basic", "--no-first-run"],
    env: { ...process.env, HOME: chromeHome } as Record<string, string>,
  })
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: "light",
  })
  page = await context.newPage()
  // A person does not wait half a minute for a control that is not there.
  page.setDefaultTimeout(5000)
  page.on("pageerror", (error) => event("browser-error", { text: String(error).slice(0, 400) }))
  // What the App asked the server, for diagnosis: failures, and every agent-run start or control.
  page.on("console", (message) => {
    if (message.type() === "error") event("browser-console", { text: message.text().slice(0, 400) })
  })
  page.on("response", (reply) => {
    const path = new URL(reply.url()).pathname
    if (!path.startsWith("/api/")) return
    if (
      reply.status() >= 400 ||
      (path.startsWith("/api/agent-runs") && reply.request().method() !== "GET")
    )
      event("api", { method: reply.request().method(), path, status: reply.status() })
  })
  await page.goto(await pairedUrl(`${world.base}/?token=${world.token}&in=app#/home`))
  await page.waitForTimeout(2000)
  if (args.includes("--explore")) {
    log(`explore: ${await pairedUrl(`${world.base}/?token=${world.token}&in=app#/home`)}`)
    await new Promise(() => {})
  }
  await capture("home", null)
  if (planWhere === "in-app") await startPlanningInApp()
  else await startPlanningInTerminal()
  const quietSince = new Map<string, number>()
  let opened = false
  while (Date.now() - started < TIMEOUT_MS) {
    const task = await currentTask()
    // The person opens the task once it exists (from Home or the sidebar), as anyone would.
    if (task && !opened) {
      if (!page.url().includes(encodeURIComponent(task.id))) {
        const row = page.locator(`button[data-task-id=${JSON.stringify(task.id)}]`).first()
        if (await row.isVisible().catch(() => false)) {
          await row.click()
          act(`opened the task "${task.title}" from the task list`, "App")
        } else {
          const byTitle = page.getByRole("button", { name: task.title }).first()
          if (await byTitle.isVisible().catch(() => false)) {
            await byTitle.click()
            act(`opened the task "${task.title}"`, "App")
          } else {
            await page.goto(`${world.base}/?in=app#/task/${encodeURIComponent(task.id)}`)
            finding({
              title: "The new task is not in the task list",
              severity: "major",
              invariant: "person-can-act",
              detail: `Task ${task.id} existed but no visible row opened it; the harness navigated by link.`,
              screenshot: shotOf(),
              suggestion: "List a new task in the sidebar as soon as it exists.",
            })
          }
        }
        await page.waitForTimeout(1200)
      }
      opened = true
    }
    const visible = await visibleState(page).catch(() => null)
    if (!visible) {
      await Bun.sleep(1000)
      continue
    }
    const termScreens = terminals.map((t) =>
      t.exitCode === null ? t.screen().slice(-600) : "exited",
    )
    const picker = currentTerminal()
      ? pickerOnScreen(currentTerminal()?.agent as PersonaAgent, currentTerminal()?.screen() ?? "")
      : false
    const signature = JSON.stringify([
      task?.stage,
      task?.action,
      task?.gate?.decision,
      task?.question?.id,
      visible.questionCards.map((c) => c.title),
      visible.dialogs.map((d) => d.name),
      visible.turnControls.slice(0, 4),
      picker,
      visible.route.split("?")[0],
    ])
    if (signature !== lastSignature) {
      lastSignature = signature
      lastProgress = Date.now()
      const label = [
        task?.stage ?? "no-task",
        task?.action ?? "",
        visible.questionCards[0]?.title ? "question" : "",
        visible.dialogs[0]?.name ?? "",
        picker ? "terminal-picker" : "",
      ]
        .filter(Boolean)
        .join("-")
      await capture(label, task)
      checkInvariants(task, visible)
      checkPlanning(task)
      if (picker)
        event("terminal-picker", {
          agent: currentTerminal()?.agent,
          screen: currentTerminal()?.screen().slice(-1500),
        })
    }
    checkFinished(task, visible, quietSince)
    settleTyped(task, visible)
    if (task?.stage === "shipped") {
      log("the task shipped")
      await Bun.sleep(5000)
      const after = await visibleState(page).catch(() => visible)
      await capture("shipped", task)
      checkFinished(task, after, quietSince)
      // What the shipped task still says: the steps it built, the line of facts and how it was proven.
      for (const step of ["Implement", "Verify"]) {
        const button = page
          .getByRole("navigation", { name: /steps/ })
          .getByRole("button", { name: new RegExp(`^\\s*${step}\\b`) })
          .first()
        if (!(await button.isVisible().catch(() => false))) continue
        await button.click().catch(() => {})
        await page.waitForTimeout(1500)
        await capture(`after-ship-${step.toLowerCase()}`, task)
        const parts = page
          .getByTestId("task-view")
          .locator(
            step === "Implement"
              ? '[data-testid="board"]'
              : '.tb-facts > .tb-fact, [data-testid="proof-rows"]',
          )
        shipped[step] = (await parts.allInnerTexts().catch(() => []))
          .map((text) => text.replace(/\s+/g, " ").trim())
          .join(" | ")
        log(`after ship, ${step}: ${shipped[step]}`)
      }
      break
    }
    if (buildStarted && !quietSince.has("build-started"))
      quietSince.set("build-started", Date.now())
    let acted = await passAppStartup()
    // --probe-planner-approve: at the final gate of a build the App runs, the person types
    // "approve" once into the planner's old terminal; the gate must stay open.
    if (
      !acted &&
      args.includes("--probe-planner-approve") &&
      plannerProbe.at === 0 &&
      planTerminal &&
      planTerminal.exitCode === null &&
      buildStarted &&
      inReview(task) &&
      task.gate?.decision === "pending"
    ) {
      plannerProbe.at = Date.now()
      await planTerminal.type("approve")
      act('typed "approve" in the handed-off planner terminal (probe)', "terminal chat")
      await capture("planner-terminal-approve-probe", task)
      acted = true
    }
    if (plannerProbe.at && plannerProbe.result === null) {
      if (!inReview(task) || task.gate?.decision === "approved") {
        plannerProbe.result = "approved"
        finding({
          title: "The handed-off planner terminal approved the final gate",
          severity: "blocker",
          detail: `"approve" typed in the planning terminal settled the final gate (${task?.stage} / ${task?.gate?.decision}).`,
          screenshot: shotOf(),
          suggestion: "Refuse final-gate decisions from a session that is not the build's.",
        })
      } else if (Date.now() - plannerProbe.at > 90_000) {
        plannerProbe.result = "refused"
        planTerminal?.save(join(outRoot, "terminal-planner-probe.txt"))
        log("planner probe: the final gate stayed open 90 s after the old planner was told approve")
      } else {
        await Bun.sleep(2000)
        continue
      }
    }
    if (!acted) acted = await answer(task, visible)
    if (!acted && answers === "app" && (await startBuildFromPage(task))) acted = true
    if (!acted && answers === "chat" && planApprovedAt === 0 && task?.gate?.decision === "approved")
      planApprovedAt = Date.now()
    if (!acted && (await startBuildFromPage(task))) acted = true
    // A terminal picker or a numbered question in the person's terminal, while answers are typed.
    const term = currentTerminal()
    if (!acted && term && answers === "chat" && pickerOnScreen(term.agent, term.screen())) {
      if (!answered.has(`picker:${signature}`)) {
        answered.add(`picker:${signature}`)
        await sayInChat("1", "choice")
        acted = true
      }
    }
    if (
      !acted &&
      args.includes("--feedback") &&
      feedback.sentAt === 0 &&
      task &&
      ["implement", "verify"].includes(task.stage) &&
      (visible.statusState === "working" ||
        terminals.some((t) => t.exitCode === null && busyOnScreen(t.screen())))
    ) {
      acted = await sendFeedback(task)
    }
    await checkFeedback(task)
    if (acted) lastProgress = Date.now()
    // Stuck: nothing to do and nothing working for too long.
    const working =
      visible.statusState === "working" ||
      terminals.some((t) => t.exitCode === null && busyOnScreen(t.screen()))
    if (
      !acted &&
      !working &&
      Date.now() - lastProgress > STUCK_MS &&
      Date.now() - lastStuckNudge > STUCK_MS
    ) {
      lastStuckNudge = Date.now()
      mark("person-can-act", false, `nothing actionable for ${Math.round(STUCK_MS / 60000)} min`)
      finding({
        title: `Person cannot act at ${task?.stage ?? "start"}${task?.action ? `/${task.action}` : ""}`,
        severity: "blocker",
        invariant: "person-can-act",
        detail: `For ${Math.round(STUCK_MS / 60000)} min no visible control moved the task and nothing showed as working. Status: ${visible.statusWords ?? "none"}; controls: ${visible.turnControls.join(" | ") || "none"}; terminals: ${termScreens.map((s) => s.split("\n").slice(-4).join(" / ")).join(" || ")}`,
        screenshot: shotOf(),
        suggestion:
          "At every moment show either a control for the person's next move or that the agent is working.",
      })
      await capture(`stuck-${task?.stage ?? "start"}`, task)
      // What a person then does: tell the agent to go on.
      await sayInChat("continue", "nudge")
    }
    await Bun.sleep(2000)
  }
}

let finishing = false
async function finish(error?: unknown) {
  if (finishing) return
  finishing = true
  if (error) {
    log(`run error: ${String(error)}`)
    finding({
      title: "Persona run ended with an error",
      severity: "major",
      detail: String(error).slice(0, 600),
      screenshot: shotOf(),
      suggestion: "See persona.log and the last screens.",
    })
    if (page) await capture("error").catch(() => {})
  }
  const task = await currentTask().catch(() => null)
  for (const term of terminals) {
    term.save(join(outRoot, `terminal-final-${term.name}.txt`))
    await term.stop()
  }
  if (task && world)
    writeFileSync(
      join(outRoot, "final-task.json"),
      `${JSON.stringify(await api(`/api/tasks/${encodeURIComponent(task.id)}`), null, 2)}\n`,
    )
  if (world) await checkAddresses(world)
  const result = {
    feedback,
    sha: Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], { cwd: import.meta.dir })
      .stdout.toString()
      .trim(),
    path: PATH_NAME,
    options: {
      planner,
      builder,
      planWhere,
      buildWhere,
      answers,
      size,
      codexPicker,
      request: REQUEST,
    },
    result:
      task?.stage === "shipped" && findings.every((f) => f.severity !== "blocker")
        ? "pass"
        : "fail",
    finalStage: task?.stage ?? null,
    durationMinutes: Math.round((Date.now() - started) / 6000) / 10,
    root: world?.root,
    evidence: outRoot,
    steps,
    invariants: summary(),
    findings,
    actions,
    typedAnswers,
    terminalDialogs: terminals.map((t) => ({ name: t.name, agent: t.agent, dialogs: t.dialogs })),
    screens: screens.length,
    finalApprovedInApp: finalApproved,
    plannerProbe,
    shipped,
    planApprovedAt: planApprovedAt || null,
  }
  writeFileSync(join(outRoot, "results.json"), `${JSON.stringify(result, null, 2)}\n`)
  log(
    `result ${result.result} at ${result.finalStage} · ${findings.length} findings · evidence ${outRoot}`,
  )
  await browser?.close().catch(() => {})
  // App runs the person started are stopped through the server before it goes.
  if (world) {
    const live = world
    const tokenApi = (path: string, init: RequestInit = {}) =>
      fetch(`${live.base}${path}`, {
        ...init,
        headers: {
          "x-qualitylayer-token": live.token,
          origin: live.base,
          "content-type": "application/json",
        },
      })
    for (const run of runs().filter((r) => r.status !== "stopped" && r.status !== "failed"))
      await stopGateRun(live.state, run.id, tokenApi).catch((cause) =>
        log(`stopping App run ${run.id}: ${String(cause)}`),
      )
    await world.stop()
  }
  if (args.includes("--review")) {
    const review = Bun.spawnSync(
      [
        "bun",
        "run",
        join(import.meta.dir, "persona-review.ts"),
        "--evidence",
        outRoot,
        "--reviewer",
        flag("reviewer", "claude") as string,
      ],
      {
        stdout: "inherit",
        stderr: "inherit",
      },
    )
    log(`screenshot review exit ${review.exitCode}`)
  }
  process.exit(result.result === "pass" ? 0 : 1)
}

function summary() {
  const names: Invariant[] = [
    "actionable-or-working",
    "no-unanswerable-question",
    "one-session-named",
    "finished-shows-finished",
    "review-before-approve",
    "person-can-act",
    "typed-answer-accepted",
    "planning-leaves-sources",
    "no-local-address",
  ]
  return Object.fromEntries(
    names.map((name) => {
      const marks = steps.map((s) => s.invariants[name]).filter(Boolean) as { pass: boolean }[]
      const fails = findings.some((f) => f.invariant === name)
      return [
        name,
        marks.length === 0 && !fails
          ? "not reached"
          : marks.some((m) => !m.pass) || fails
            ? "fail"
            : "pass",
      ]
    }),
  )
}

for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    void finish(new Error(`interrupted by ${signal}`))
  })
try {
  await main()
  await finish()
} catch (error) {
  await finish(error)
}
