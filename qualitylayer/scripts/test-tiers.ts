// Which test files run while working, and what the suite may cost.
//
// `bun run test` runs the finite smoke catalog (scripts/smoke-files.ts), the gate CI runs on every
// push. `bun run test --all` runs every file: before a release, and in CI when dispatched with
// full_regression. While working, name the files of what you changed
// (`bun run test tests/e2e/x.test.ts`).
//
// A file over SLOW_FILE_SECONDS is listed in SLOW with the reason it cannot be cheaper: it drives a
// real browser or the native App, installs or releases, or walks a whole flow across processes that
// no smaller test covers. Everything else is made cheaper (TESTING.md, "Test at the cheapest
// level"). The full suite's limit is each CI shard's wall time. Raising a budget is a decision for
// the person, not a way to make a run pass.

/** Above this a file needs its reason in SLOW. */
export const SLOW_FILE_SECONDS = 10

/** Files over SLOW_FILE_SECONDS, each with the reason it cannot be cheaper. */
export const SLOW: Record<string, string> = {
  "tests/e2e/cross-repo-attribution.test.ts":
    "browser: compiled CLI and App follow native sessions across checkouts through Verify, including cost, files, and live status; runs alone to exercise the actual hook capture budget",
  "tests/e2e/export-complete-document.test.ts":
    "browser: complete App export and copy journey through PDF, HTML and Markdown renderers plus decoded clipboard output; document completeness and figure readability require the real renderer",
  "tests/private/e2e/paid-journey.test.ts":
    "browser: one buyer from the trial to the refund through the compiled App, the website's pages and the prepared backend package, with install.sh run again at each change of the licence",
  "tests/e2e/outside-plan-comments.test.ts":
    "browser: the compiled App and the outside agent's own CLI calls around one open Plan: two remarks on the text that the agent reads at its next call",
  "tests/e2e/pilot-memory-import-ui.test.ts":
    "browser: real compiled App imports private fixture knowledge, validates source-change recovery and readonly bytes, then stops and retries actual indexed writes and closes an active batch; small96+32-record fixtures retain the interruption boundaries",
  "tests/core/publish-commit.test.ts":
    "flow: real Git commits and pushes to a bare remote, with failing and rewriting hooks, signing and rollbacks; each case needs a repository of its own",
  "tests/core/ship-uncommitted.test.ts":
    "flow: real Git merge, squash, rebase and reset of a change approved before it was committed; each case needs a repository of its own",
  "tests/core/closing-record-git.test.ts":
    "flow: real Git tracked/untracked closing records, private-index hooks and parent retries, plus full approved Gate formatter-basis/risk checks and fresh-clone reads; each full-Gate case is bounded to 20 seconds",
  "tests/e2e/terminal-journey.test.ts":
    "flow: two isolated native session formats traverse the three steps and shipping through the compiled CLI, with real Git, an App answer race and desktop attempt witnesses",
  "tests/e2e/artifact-launch-cwd.test.ts":
    "flow: real authenticated server launches and stops native PTYs for an artifact agent and a plain shell; both must use registered source artifacts and refuse a different cwd",
  "tests/core/owned-tree.test.ts":
    "flow: real Git owned-source mutations, public by-hand commit registration, bound recorded execution and owned judge settlement; shared lifecycle fixtures retain each unchanged 5s deadline",
  "tests/windows/setup-recovery.test.ts":
    "install/release: real PowerShell parses and exercises isolated Windows setup recovery",
  "tests/private/app/self-test.test.ts":
    "measures: builds the development App and measures a minute of idle",
  "tests/private/app/update.test.ts": "native App: The App updates itself and its CLI",
  "tests/cli/artifact-lasting.test.ts":
    "flow: qualitylayer artifact and lasting artifacts, through the real binary",
  "tests/cli/artifact.test.ts": "flow: qualitylayer artifact through the real binary",
  "tests/cli/hook-prompt.test.ts": "flow: qualitylayer hook prompt",
  "tests/cli/hook-stop.test.ts": "flow: hook stop",
  "tests/cli/install-roundtrip.test.ts":
    "install/release: Install and uninstall through the built binary, in a temp HOME seeded with what a real one holds",
  "tests/cli/install-sh.test.ts": "install/release: install.sh decides by one rule",
  "tests/cli/need.test.ts": "flow: qualitylayer need",
  "tests/cli/runner-failure.test.ts":
    "flow: compiled native stand-ins and isolated binary-matched profiles exercise strict-stop and lost-server cleanup through the real evaluation harness; original case deadlines remain unchanged",
  "tests/cli/next-gate.test.ts":
    "flow: Spawns the built binary against a temp HOME and temp git repository and asserts on the JSON envelope",
  "tests/cli/plan-amend.test.ts": "flow: plan amend --for names the tasks a change belongs to",
  "tests/cli/question-ask.test.ts": "flow: qualitylayer question ask from the built binary",
  "tests/cli/status.test.ts":
    "flow: task status is projected through the compiled CLI across workflow states",
  "tests/cli/recheck-approval-pick.test.ts": "flow: recheck picker approval with built binary",
  "tests/core/verify-review-agree.test.ts": "flow: real repository verify review agreement",
  "tests/core/checks.test.ts": "flow: qualitylayer check",
  "tests/core/lasting-artifacts.test.ts":
    "flow: Drafting on a lasting artifact, keeping an artifact, folding a draft in at Review, and the artifact's",
  "tests/e2e/agent-host.test.ts":
    "flow: precise process ownership, bounded PTY replay and process-tree cleanup; runs alone",
  "tests/e2e/agent-runs-api.test.ts": "flow: agent runs api",
  "tests/e2e/agent-runs-binding.test.ts": "flow: agent runs binding",
  "tests/e2e/build-security-recheck.test.ts":
    "flow: Verify's quality pass on a change that crosses a trust boundary",
  "tests/e2e/build.test.ts": "flow: The second session",
  "tests/e2e/cross-review.test.ts": "flow: The other agent's independent review, end to end",
  "tests/e2e/artifact-product-roundtrip.test.ts":
    "flow: Chrome follows a MakeKit claim through Board and approval, then checks the exact Plan image and Verify correction with the source offline",
  "tests/e2e/interaction-docs-browser.test.ts": "browser: interaction docs browser",
  "tests/e2e/interaction-shell-death.test.ts": "browser: interaction shell death",
  "tests/e2e/interaction-shell-flow.test.ts": "browser: interaction shell flow",
  "tests/e2e/library-connected-browser.test.ts": "browser: library connected browser",
  "tests/e2e/share-account-browser.test.ts":
    "browser: a ShipStatic key, a link with an end of its own, and its deletion that takes a while",
  "tests/e2e/share-open-browser.test.ts":
    "browser: a page shared, read by a stranger, opened in another project and sent back",
  "tests/e2e/plan-draft.test.ts":
    "flow: The Plan's review starts with the first full draft and the person is told once its findings are",
  "tests/e2e/planning.test.ts":
    "flow: End to end against the built binary in a temp repository and temp HOME",
  "tests/e2e/pull-request-life.test.ts":
    "flow: The pull request's life after the approval, through the built binary and the App's server, with a",
  "tests/e2e/pull-request-held-cli.test.ts":
    "flow: A held review thread from someone without write access, through the built binary and the App's server, to its hand-over",
  "tests/e2e/resource-budget.test.ts":
    "measures: measures a minute of the idle App server: CPU, memory, git spawns, home growth",
  "tests/e2e/serve-stream-close.test.ts":
    "measures: closed event streams, idle socket timeout and SIGTERM process exit against unchanged wall-clock limits, alone after other suite files",
  "tests/e2e/review-sent-back.test.ts":
    "flow: the final review sent back and rechecked through the built binary and the App",
  "tests/e2e/three-to-shipped.test.ts":
    "flow: full feature and bugfix walks through the built binary from task start to shipped",
  "tests/e2e/verify-live.test.ts": "flow: Verify's list through the real binary",
  "tests/memory-e2e/git-installer.test.ts": "install/release: git installer",
  "tests/helpers/processTree.test.ts":
    "measures: bounded native process ancestry, adopted descendants and verified termination",
  "tests/release/app-entry.test.ts":
    "browser: compiled App New task planning, visible approvals and native fresh/existing session handoff with external-agent fixtures",
  "tests/release/beta-smoke.test.ts": "install/release: beta smoke",
  "tests/private/release/protection.test.ts":
    "install/release: A release binary hands the workflow out one phase at a time and never as a whole",
  "tests/release/run-agent.test.ts": "install/release: run agent",
  "tests/private/build/standalone-binary.test.ts":
    "install/release: copies private dependencies, compiles the CLI and relocates it away from its build checkout",
  "tests/private/build/check-deploy.test.ts":
    "install/release: The deploy check's variables-only mode against a stub vercel on PATH",
  "tests/scripts/install-sh.test.ts":
    "install/release: The public install.sh, run for real against a local release fixture",
  "tests/scripts/preflight.test.ts": "install/release: preflight",
  "tests/scripts/test-runner.test.ts":
    "flow: independent processes verify selection, retry policy and owned fixture cleanup",
  "tests/server/approval-question-pr.test.ts": "flow: The final approval asked as a question card",
  "tests/server/items.test.ts":
    "flow: TaskDetail.items and TaskSummary.openItems over the files real tasks left behind",
  "tests/server/pull-request-life.test.ts":
    "flow: A shipped task's pull request through the App's server",
  "tests/server/verify-review-page.test.ts": "flow: What Review 1a-1f read from the server",
}
