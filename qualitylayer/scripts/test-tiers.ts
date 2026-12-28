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
  "tests/e2e/calm-step-transitions.test.ts":
    "browser: four real compiled App cases across both themes and desktop/narrow widths exercise working-state lifecycle, retained boards, current stop controls, and picture/task/evidence switches",
  "tests/e2e/cross-repo-attribution.test.ts":
    "browser: compiled CLI and App follow native sessions across checkouts through Verify, including cost, files, and live status; runs alone to exercise the actual hook capture budget",
  "tests/e2e/export-complete-document.test.ts":
    "browser: complete App export and copy journey through PDF, HTML and Markdown renderers plus decoded clipboard output; document completeness and figure readability require the real renderer",
  "tests/private/e2e/paid-journey.test.ts":
    "browser: one buyer from the trial to the refund through the compiled App, the website's pages and the prepared backend package, with install.sh run again at each change of the licence",
  "tests/e2e/outside-plan-comments.test.ts":
    "browser: the compiled App and the outside agent's own CLI calls around one open Plan: remarks on the text and on the drawn page, words typed and left at once, and a build started in the App whose session waits at its first question",
  "tests/e2e/pilot-memory-import-ui.test.ts":
    "browser: real compiled App imports private fixture knowledge across both themes and desktop/narrow widths, validates source-change recovery and readonly bytes, then stops and retries actual indexed writes and closes an active batch; small96+32-record fixtures retain the interruption boundaries",
  "tests/core/publish-commit.test.ts":
    "flow: real Git commits and pushes to a bare remote, with failing and rewriting hooks, signing and rollbacks; each case needs a repository of its own",
  "tests/core/ship-uncommitted.test.ts":
    "flow: real Git merge, squash, rebase and reset of a change approved before it was committed; each case needs a repository of its own",
  "tests/core/closing-record-git.test.ts":
    "flow: real Git tracked/untracked closing records, private-index hooks and parent retries, plus full approved Gate formatter-basis/risk checks and fresh-clone reads; each full-Gate case is bounded to 20 seconds",
  "tests/e2e/task-delete-runs.test.ts":
    "flow: real owned PTY and child cleanup through archived-task HTTP deletion across task, allocated-planner and plain-terminal associations; unrelated/outside process preservation and an actual subsequent new-branch start",
  "tests/e2e/onboarding-current-browser.test.ts":
    "browser: follows the actual onboarding tour across real App pages and dialogs in both themes and viewport sizes, checking visible guidance, usable controls and restoration of the original context",
  "tests/e2e/chat-workflow-regression.test.ts":
    "flow: two real CLI journeys retain Feature and Bugfix Plan/Review gates, with independent command witnesses that Chat documents cannot grant approval-baseline authority",
  "tests/e2e/footer-conversation-browser.test.ts":
    "browser: actual Conversation footer and read-only child navigation preserving draft/scroll, plus all eight native-agent tool/composer rows at 320/360/440px in both themes; one reused page keeps the responsive matrix bounded",
  "tests/e2e/forwarded-startup.test.ts":
    "browser: real first App render through a separately forwarded port with cold gzip/identity responses and a bounded 256 KiB/s network profile",
  "tests/e2e/launch-attachments-browser.test.ts":
    "browser: file picker bytes, image/text previews, PDF fallback and refusal/retry across four real launch consumers, both themes and native sidebar/desktop widths",
  "tests/e2e/terminal-journey.test.ts":
    "flow: four isolated native session formats traverse the three steps and shipping through the compiled CLI, with real Git, an App answer race and desktop attempt witnesses",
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
  "tests/core/lasting-fold.test.ts":
    "flow: Drafting on a lasting artifact, keeping an artifact, folding a draft in at Review, and the artifact's",
  "tests/e2e/agent-attach.test.ts": "flow: agent attach",
  "tests/e2e/agent-host.test.ts":
    "measures: idle agent host, bounded PTY replay and process-tree cleanup; runs alone",
  "tests/e2e/agent-runs-api.test.ts": "flow: agent runs api",
  "tests/e2e/agent-runs-binding.test.ts": "flow: agent runs binding",
  "tests/e2e/build-checks-a.test.ts": "flow: The second session",
  "tests/e2e/build-checks-c.test.ts": "flow: The second session",
  "tests/e2e/build-checks-d.test.ts": "flow: The second session",
  "tests/e2e/build-checks-e.test.ts": "flow: The second session",
  "tests/e2e/build-checks-f.test.ts": "flow: The second session",
  "tests/e2e/build-checks-g.test.ts": "flow: The second session",
  "tests/e2e/build-quality-accept.test.ts": "flow: The second session",
  "tests/e2e/build-security-recheck.test.ts":
    "flow: Verify's quality pass on a change that crosses a trust boundary",
  "tests/e2e/build.test.ts": "flow: The second session",
  "tests/e2e/chrome-driver.test.ts": "browser: chrome driver",
  "tests/e2e/cockpit-final.test.ts": "flow: The second half of a task, followed from the App alone",
  "tests/e2e/cockpit-gate.test.ts": "flow: The App round trip through the real binary",
  "tests/e2e/cockpit-large-task.test.ts": "measures: measures opening and re-reading a large task",
  "tests/e2e/cross-review.test.ts": "flow: The other agent's independent review, end to end",
  "tests/e2e/defaults-layout.test.ts":
    "browser: Settings › Workflow's one column and New task in a real browser (Implement Defaults 3a-3i)",
  "tests/e2e/artifact-page.test.ts":
    "browser: A page-layout Plan opens its artifact in the full viewer, through the built binary's App",
  "tests/e2e/artifact-product-roundtrip.test.ts":
    "flow: Chrome follows a MakeKit claim through Board and approval, then checks the exact Plan image and Verify correction with the source offline",
  "tests/e2e/artifact-toolbar-fit.test.ts": "browser: artifact toolbar fit",
  "tests/e2e/artifact-workspace-ui.test.ts": "browser: artifact workspace ui",
  "tests/e2e/holds.test.ts":
    "flow: The App round trip for the two moments a build stops and asks, through the real binary",
  "tests/e2e/home-navigation.test.ts": "browser: home navigation",
  "tests/e2e/implement-by-words.test.ts": 'flow: "Implement this using QualityLayer" names no task',
  "tests/e2e/interaction-craft-fit.test.ts": "browser: interaction craft fit",
  "tests/e2e/interaction-docs-browser.test.ts": "browser: interaction docs browser",
  "tests/e2e/interaction-shell-batch.test.ts": "browser: interaction shell batch",
  "tests/e2e/interaction-shell-cost-events.test.ts": "browser: interaction shell cost events",
  "tests/e2e/interaction-shell-death.test.ts": "browser: interaction shell death",
  "tests/e2e/interaction-shell-flow.test.ts": "browser: interaction shell flow",
  "tests/e2e/interaction-shell-panels.test.ts": "browser: interaction shell panels",
  "tests/e2e/interaction-steps-browser.test.ts":
    "browser: The Copy and Review-note cases race headless Chrome's clipboard and event timing on CI's Linux runne",
  "tests/e2e/interaction-turn-flow.test.ts": "browser: interaction turn flow",
  "tests/e2e/launchd-path.test.ts": "install/release: Bug 2 of beta.13",
  "tests/e2e/library-connected-browser.test.ts": "browser: library connected browser",
  "tests/e2e/share-account-browser.test.ts":
    "browser: a ShipStatic key, a link with an end of its own, and its deletion that takes a while",
  "tests/e2e/share-open-browser.test.ts":
    "browser: a page shared, read by a stranger, opened in another project and sent back",
  "tests/e2e/stop-decision-browser.test.ts": "browser: a page redrawn while the person reads it",
  "tests/e2e/task-build-session.test.ts": "flow: The build session cuts the cards and builds",
  "tests/e2e/plan-draft.test.ts":
    "flow: The Plan's review starts with the first full draft and the person is told once its findings are",
  "tests/e2e/planning.test.ts":
    "flow: End to end against the built binary in a temp repository and temp HOME",
  "tests/e2e/pull-request-life.test.ts":
    "flow: The pull request's life after the approval, through the built binary and the App's server, with a",
  "tests/e2e/pull-request-held-cli.test.ts":
    "flow: A held review thread from someone without write access, through the built binary and the App's server, to its hand-over",
  "tests/e2e/pull-request-triage-cli.test.ts":
    "flow: The commands the review triage and its fix round use, on a shipped task whose pull request is",
  "tests/e2e/resource-budget.test.ts":
    "measures: measures a minute of the idle App server: CPU, memory, git spawns, home growth",
  "tests/e2e/responsiveness-matrix.test.ts":
    "measures: measures how fast what a person does in the App reaches a busy agent",
  "tests/e2e/verify-stuckness.test.ts":
    "flow: Review and Approve through the real binary when a check is red on the base and after an exit lifts",
  "tests/e2e/right-sidebar-layout.test.ts":
    "browser: The right sidebar and the header in a real browser",
  "tests/e2e/serve-stream-close.test.ts":
    "measures: closed event streams, idle socket timeout and SIGTERM process exit against unchanged wall-clock limits, alone after other suite files",
  "tests/e2e/three-records.test.ts": "flow: The records of a seven task through the built binary",
  "tests/e2e/review-sent-back.test.ts":
    "flow: the final review sent back and rechecked through the built binary and the App",
  "tests/e2e/three-to-shipped.test.ts":
    "flow: full feature and bugfix walks through the built binary from task start to shipped",
  "tests/e2e/stale-server.test.ts":
    "install/release: A new App must never attach to a server of another build, and an install or an update must leave non",
  "tests/e2e/verify-amend.test.ts": "flow: verify amend",
  "tests/e2e/verify-environment.test.ts": "flow: verify environment",
  "tests/e2e/verify-live.test.ts": "flow: Verify's list through the real binary",
  "tests/e2e/verify-reading.test.ts": "flow: verify review reading",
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
