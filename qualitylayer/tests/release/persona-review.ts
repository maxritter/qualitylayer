// A fresh reviewer for a persona run's screens: a headless Claude Code with only the Read tool
// looks at each step's screenshots beside the matching model pages and flags anything that
// looks broken, unclear or impossible to act on. It never sees the run's own verdicts.
//
//   bun run tests/release/persona-review.ts --evidence <persona out dir> [--model-base http://127.0.0.1:8795]
//                                           [--reviewer claude|codex]
//
// The model pages are captured from the model server (served from the main checkout) into
// <evidence>/model/. Claude runs on the subscription token file under a temp config directory.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "../helpers/chromium.ts"
import { WORKFLOW_TEST_MODELS } from "./native-profile.ts"
import { claudeTokenFile, nativeExecutables } from "./persona-setup.ts"

const args = process.argv.slice(2)
const flag = (name: string, fallback?: string) => {
  const at = args.indexOf(`--${name}`)
  return at < 0 ? fallback : args[at + 1]
}
const evidence = flag("evidence")
if (!evidence || !existsSync(join(evidence, "results.json"))) {
  console.error("usage: persona-review.ts --evidence <persona out dir with results.json>")
  process.exit(2)
}
const modelBase = flag("model-base", "http://127.0.0.1:8795") as string

/** The model pages a step of the persona path is drawn on: the stages in the Workflow model, the App around them in the App Model. */
export const MODEL_PAGES = [
  "app-model/new-task",
  "app-model/question-choices",
  "app-model/agent-build-outside",
  "app-model/agent-conversation",
  "app-model/agent-conversation-approval",
  "app-model/agent-conversation-working",
  "app-model/terminal-attention",
  "app-model/conversation-footer",
  "app-model/conversation-footer-codex",
  "app-model/agent-workspace",
  "app-model/agent-tab-modes",
  "workflow/plan",
  "workflow/implement",
  "workflow/verify",
  "workflow/code",
  "workflow/after-approval",
]

async function captureModel(): Promise<string[]> {
  const dir = join(evidence as string, "model")
  mkdirSync(dir, { recursive: true })
  const home = mkdtempSync(join(tmpdir(), "ql-persona-review-chrome-"))
  const browser = await chromium.launch({
    headless: true,
    args: ["--use-mock-keychain", "--password-store=basic", "--no-first-run"],
    env: { ...process.env, HOME: home } as Record<string, string>,
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const files: string[] = []
  for (const name of MODEL_PAGES) {
    const file = join(dir, `${name.replace("/", "-")}.png`)
    try {
      const response = await page.goto(`${modelBase}/${name}.html`, { timeout: 45_000 })
      if (!response?.ok()) continue
      await page.waitForTimeout(1500)
      await page.screenshot({ path: file, fullPage: true })
      files.push(file)
    } catch {
      /* The model server may not serve every page. */
    }
  }
  await browser.close()
  return files
}

type Step = { n: number; label: string; stage: string | null; screens: string[] }
const results = JSON.parse(readFileSync(join(evidence, "results.json"), "utf8")) as {
  path: string
  steps: Step[]
}
const model = await captureModel()
const lines = results.steps.map((step) => {
  const pick = step.screens.filter(
    (s) => /-1440-light\.png$/.test(s) || /-agent-1024-dark\.png$/.test(s),
  )
  return `Step ${step.n} · ${step.label} (stage ${step.stage ?? "none"}):\n${pick.map((s) => `  - ${s}`).join("\n")}`
})
const brief = `You review screenshots of the QualityLayer App taken while a person used it end to end (${results.path}).
QualityLayer is a planning/build harness: the person answers the agent's questions, reads the page the agent drew and approves the Plan, starts a build, watches one short list of steps with the code beside it, reads the page with the result and approves the change.

Read every screenshot listed below with the Read tool. For each step also read the model pages that show the same moment; they are the intended design:
${model.map((m) => `  - ${m}`).join("\n")}

Steps and their screenshots (task page and the agent beside it at 1440×900 light; the agent at 1024×720 dark):
${lines.join("\n")}

For every step, flag what a person would find broken, unclear or impossible to act on: no visible next move, a question without buttons, wrong or contradictory status (working when finished, two different agents named), clipped or overlapping text, text touching a box edge, unreadable contrast, empty panels, raw errors, or a large difference from the model page for the same moment. Do not flag matters of taste.

Answer with JSON only, no prose: {"steps":[{"step":<n>,"ok":<bool>,"issues":[{"screen":"<file>","what":"<one sentence>","kind":"broken|unclear|unactionable|drift","severity":"blocker|major|minor"}]}],"overall":"<two sentences>"}`
writeFileSync(join(evidence, "review-brief.txt"), brief)
const config = mkdtempSync(join(tmpdir(), "ql-persona-reviewer-"))
// --reviewer codex: a read-only Codex in its own minimal CODEX_HOME (login and model only) looks
// at the images with its image tool. --reviewer claude (default) uses the subscription token.
const reviewer = flag("reviewer", "claude")
if (reviewer === "codex") {
  const codexHome = join(config, ".codex")
  mkdirSync(codexHome, { recursive: true })
  const login = join(process.env.CODEX_HOME ?? join(process.env.HOME ?? "", ".codex"), "auth.json")
  writeFileSync(join(codexHome, "auth.json"), readFileSync(login), { mode: 0o600 })
  writeFileSync(
    join(codexHome, "config.toml"),
    `model = ${JSON.stringify(WORKFLOW_TEST_MODELS.codex)}\nmodel_reasoning_effort = "high"\nservice_tier = "fast"\ncli_auth_credentials_store = "file"\n`,
    { mode: 0o600 },
  )
  const last = join(evidence, "review-last.txt")
  const run = Bun.spawn(
    [
      nativeExecutables().codex,
      "--no-daemon",
      "exec",
      "--skip-git-repo-check",
      "-s",
      "read-only",
      "-C",
      evidence,
      "-o",
      last,
      `${brief}\n\nOpen every listed PNG with your image viewing tool before judging it.`,
    ],
    {
      cwd: evidence,
      env: { PATH: "/usr/bin:/bin", HOME: config, CODEX_HOME: codexHome },
      stdout: Bun.file(join(evidence, "review-raw.txt")),
      stderr: "pipe",
    },
  )
  const [failure, status] = await Promise.all([new Response(run.stderr).text(), run.exited])
  if (status !== 0) {
    console.error(`reviewer exited ${status}: ${failure.slice(-400)}`)
    process.exit(1)
  }
  const said = readFileSync(last, "utf8")
  writeFileSync(
    join(evidence, "review.json"),
    `${said.slice(said.indexOf("{"), said.lastIndexOf("}") + 1)}\n`,
  )
  console.log(`review written: ${join(evidence, "review.json")}`)
  process.exit(0)
}
writeFileSync(join(config, "settings.json"), JSON.stringify({ permissions: { allow: ["Read"] } }))
const claude = nativeExecutables()["claude-code"]
const child = Bun.spawn(
  [
    claude,
    "-p",
    brief,
    "--model",
    WORKFLOW_TEST_MODELS["claude-code"],
    "--allowedTools",
    "Read",
    "--disallowedTools",
    "Bash,Edit,Write,WebFetch,WebSearch,Agent,Task",
    "--add-dir",
    evidence,
    "--output-format",
    "json",
    "--setting-sources",
    "user",
  ],
  {
    cwd: evidence,
    env: {
      PATH: "/usr/bin:/bin",
      HOME: config,
      CLAUDE_CONFIG_DIR: config,
      CLAUDE_CODE_OAUTH_TOKEN: readFileSync(claudeTokenFile(), "utf8").trim(),
    },
    stdout: "pipe",
    stderr: "pipe",
  },
)
const [out, err, code] = await Promise.all([
  new Response(child.stdout).text(),
  new Response(child.stderr).text(),
  child.exited,
])
writeFileSync(join(evidence, "review-raw.json"), out)
if (code !== 0) {
  console.error(`reviewer exited ${code}: ${err.slice(0, 400)}`)
  process.exit(1)
}
const text = (JSON.parse(out) as { result?: string }).result ?? ""
const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)
writeFileSync(join(evidence, "review.json"), `${json}\n`)
console.log(`review written: ${join(evidence, "review.json")}`)
