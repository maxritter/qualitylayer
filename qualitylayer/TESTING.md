# Developing and checking the UI

Claude Code, Codex, Pi and OpenCode use the same repository commands and fixtures. Run the commands below from `qualitylayer/`. The frontend lane renders the actual App components through the existing website app-demo and its in-browser data adapter.

For ordinary work and both beta and stable releases, run `bun run test:smoke`
(or `bun run test`) plus focused checks for changed risks. The default is the
31-file catalog in `scripts/smoke-files.ts`: startup, authenticated pairing,
licensing, memory, Team keys and current-version visits, v11 migration, update
state, candidate/Memory distribution integrity, resource limits, launch forms,
the seven-step task-to-shipped journey, agent lifecycle/Plan handoff and a real
two-pass package/relocation check for staged engine and Worker assets.
Target 5–10 minutes per batch. Files still run in isolated processes against one
private binary; an explicit immutable `QUALITYLAYER_TEST_BINARY` reuses those bytes.
`test:beta` remains an alias for this shared gate.

The runner compiles a bounded private copy of the declared working source, build
scripts, configuration and lockfile. Generated UI bundles and development signing
keys stay private too. It records the source digest and binary hash. One unstable
capture may settle once; that second capture starts only within five seconds of
the first capture starting, and both attempts retain the fixed resource caps. Both attempt
diagnostics are retained. Compiler failures and tests are never retried by this
capture step. A second unstable capture stops as incomplete before any test runs.
Later edits to the original inputs are reported without erasing test failures.
This is binary-build isolation: test modules still load from live source, and
the installed `node_modules` is borrowed rather than copied or inventoried.

Source tests that import the server's UI assets use a test-only resolver backed
by that private build's receipt. It checks the captured import module, source
digest and generated asset hashes; it does not populate or link the live output
folder. Missing, changed or unsafe assets fail rather than falling back to stale
local bundles. The run record retains the generated-asset identity.

For pure source or component checks, an existing `QUALITYLAYER_TEST_BINARY`
skips compilation and is copied, with its available development key, into this
run's private folder before workers start. Pruning the original cannot remove
the running candidate. This route is labelled `provided-runtime` with live test
source; it does not claim that the binary matches the current source. An optional
`QUALITYLAYER_TEST_UI_ROOT` supplies its corresponding built bundles; without
one, browser fixtures use the existing local bundles and make no matching-UI
claim. Do not use a provided runtime as release proof for changed runtime code.
An asset-folder environment variable alone cannot redirect server source imports:
those tests need the default private build and its source-bound receipt.

Linux/macOS CI and beta/stable release approval use the same finite gate. The
source browser gate runs the whole Playwright suite in four shards. Plaintext protection, site/API checks,
Windows runtime smoke, overflow, supply-chain/security, six-target native artifact
qualification, signing and same-byte installed-App checks remain required.
Known business bugs block release; an incomplete check is never a pass.

`bun run test --all` keeps deep regression coverage available explicitly. The whole suite runs on Linux for every push to `main` and
through CI's manual `full_regression` input; macOS joins with the `macos` input, which
the nightly run on `dev` sets. Exhaustive Windows regression runs nightly and on demand;
hour-long soak jobs are on demand. Missing CI may invoke the finite smoke fallback;
it never launches the exhaustive suite automatically. Do not raise the smoke tier's 6 worker-minutes
or a CI shard's 15 minutes without the person's decision, or discard useful security/data-integrity assertions.

Install the locked dependencies once:

```sh
bun install --frozen-lockfile
cd ../docs/site
npm ci --ignore-scripts
cd ../../qualitylayer
```

For UI iteration, start `bun run dev:ui` and open the printed `/app-demo/` link with your browser tools. It binds to `127.0.0.1:49185`; use `--port <port>` or `QUALITYLAYER_UI_PORT` to select another port. Source component/style edits update through Vite. Some module export changes and fixture changes reload the page. Stop the server with Ctrl-C.

This command uses illustrative data. It does not rebuild the CLI or native App, read real tasks, activate a workflow, or exercise backend authentication and sessions.

## Repeatable frontend checks

```sh
bun run test:ui
bun run test:ui -- tests/frontend/page-edit.spec.ts
bun run test:ui --grep "Home composition"
bun run test:ui:headed
```

Playwright starts and closes its own loopback server. The suite is one project, a desktop window in light, and holds what only a real browser can prove: one test per flow, and layout, focus, drag, scroll and iframes once per component. `dark.spec.ts` draws the main pages once in dark with axe. A check that needs a smaller window sets it itself; never repeat a check per width, theme, state or agent. Nobody uses the App on a phone. Checks use fixed data time, locale and timezone. Locally a third of the cores (at most 6) run as parallel workers against that one server, each test in its own browser context; CI keeps one worker per job and splits the suite over four parallel jobs (`--shard i/4`), and `QUALITYLAYER_UI_WORKERS=<n>` sets the number. Tests use isolated browser contexts, block external requests, and assert that the demo makes no `/api/` calls. Home destination rows, Settings navigation, stored theme state, geometry, keyboard focus and axe checks use production components.

The sidebar's keyboard resize separator is a legitimate focus target. Check deliberate control sequences, such as Workflow → Tab → Licence → Enter, instead of assuming the first focus target is always a button. Fixture initialization is limited to the top-level page; sandboxed artifact frames keep their isolation.

Local macOS runs use Playwright's separate headless shell. Install it with `bun x playwright install chromium-headless-shell`. A headless instance of the person's Google Chrome can receive macOS system-browser links: an Add to Slack click then opens invisibly inside a test. The CLI browser driver and Playwright UI config choose the headless shell from the Playwright cache (`PLAYWRIGHT_BROWSERS_PATH` overrides it), leaving the visible browser available. `CHROME_PATH` overrides the CLI driver's executable; `QUALITYLAYER_UI_CHROME_PATH` overrides the UI suite's. Use full Chrome overrides only when testing that browser deliberately. CI retains its configured browser. Record the actual browser revision/platform with visual evidence.

The notification-permission journeys require an undecided permission, which the headless shell cannot provide. Install `bun x playwright install chromium` for these cases. They select Playwright's Chrome for Testing, whose macOS application identity differs from the person's Chrome, and set the fixture origin's permission to `prompt` through the browser protocol. Permission is requested in Settings → Workflow; task and Home views have no permission banner. Keep the actual permission, request-button and notification-delivery assertions; do not replace the Notification API in the page. Other local journeys continue to use the headless shell.

Failure screenshots, traces and axe attachments are under `dist/ui-test-results/run-<port>/`, one folder per run (the port is the one the run printed or `QUALITYLAYER_UI_PORT`), so two runs side by side keep their own traces. Inspect a trace with `bun x playwright show-trace <trace.zip>`. The ordinary command sets snapshot updates to `none`. This initial lane checks semantics, geometry and accessibility; it does not maintain approved pixel baselines. For a deliberate visual change, inspect screenshots against the approved model before accepting a new reference. Never update a reference just to make a failure disappear.

CI uploads fixture PNG screenshots only. Keep source-dev traces and network response bodies local: they can contain decrypted source from the encrypted repository. Do not upload trace ZIPs, source maps or the entire result directory to public CI artifacts.

The Playwright config probes a free loopback port for each run. An explicit `QUALITYLAYER_UI_PORT` must be available; an occupied override fails before tests load. Workers inherit the selected port and result folder, and Vite still refuses to reuse an occupied port.

For the recorded Happy DOM/Radix submit and Home retry stalls, yield one real 100–200 ms timer before asserting settled UI state. Keep this workaround local until a shared-helper regression proves a fix; do not add it to unrelated tests.

## Looking at the live App without touching the person's App window

On a machine with the QualityLayer App installed, a server page opened in a browser hands over to
the native App (`qualitylayer://…`), which can bring the person's App window forward and leaves the
test browser with nothing to measure. A check of the live server reads it in the browser instead:

- Use `qualitylayer app pair` (the browser path, which never starts or focuses the App) to get a
  signed-in link, and add `in=app` to the page's query (`…/?in=app#/task/<id>`). The App's own
  window carries that mark, so the page never hands over to itself (`src/ui/Handover.tsx`, `pageOf`).
- Or set `sessionStorage["ql-stay-in-browser"] = "1"` in the test tab before the page loads; it is
  what "Open it here instead" stores.
- Never open the `qualitylayer://` link, and do not run `qualitylayer app <route>` in a check: both
  use the native App.

## The agent terminal with a real native harness

The App draws in WebKit (WKWebView on macOS), not Chromium. Install Playwright's WebKit once with
`bunx playwright install webkit`; `bun run test:ui --project=desktop-webkit` (or
`QUALITYLAYER_UI_WEBKIT=1`) then runs the terminal specs in a dark desktop WebKit project. Steps that
need Chromium's protocol (IME composition, clipboard grants) run in Chromium only. CI installs
Chromium only and never sees that project.

Demo fixtures and the fake PTY agent do not show how a real agent behaves in the App's terminal:
full-screen redraws, mouse tracking, trust prompts, transcript views. `scripts/terminal-probe.ts`
does:

```sh
bun scripts/terminal-probe.ts --agent claude-code --engine webkit   # also codex, pi or opencode; or --engine chromium
bun scripts/terminal-probe.ts --peek <run id>                       # read-only look at a live run
```

The first starts the agent with its own login in a temp repository and a temp `QUALITYLAYER_HOME`,
attaches the App's terminal from a private build (or `QUALITYLAYER_TEST_BINARY`), answers the folder
trust question, types, scrolls and types again. It never presses Enter after typing, so it costs no
model turn. It prints the viewer state of each step and saves screenshots. On this kind of Mac,
`~/.local/bin/codex` may be a launcher guard: set `QUALITYLAYER_CODEX_BIN` to the standalone binary.

`--peek` attaches to a running run's host the way a watching window does. It sends no input or
control, reports the replay's kind and size against the budget, and renders the screen a window
would receive. Use it when someone reports that a session cannot be typed into: a replay the window
rejects closes its socket, and the window then only shows output. It is also how a session stuck in
the agent's own view (Claude Code's ctrl+o transcript, for example) shows up.

## What each result proves

The public App gallery is regenerated from this same source demo with `cd ../docs/site && npm run screenshots`.
Recapture only scenes affected by actual visual changes; unrelated source, test or backend
changes do not require another gallery capture. Review the lasting artifact before implementation
and inspect affected images before publication.
It writes 16 illustrative scenes in desktop/phone and light/dark variants to `docs/site/public/product/`,
refreshes the existing copies in `docs/docusaurus/static/img/app/`, and records dimensions and hashes in
`docs/site/capture-manifest.json`. Plan captures scroll to the actual account-billing wireframe, retaining approval
in the shared header. The capture uses current New App session and Feedback controls, blocks remote/API
requests and rejects personal/internal build labels. Check the mounted website tour, replay, reduced
motion and no-JavaScript fallback with `bun run test:ui -- tests/frontend/website.spec.ts`.

| Layer | Command or evidence | Coverage |
| --- | --- | --- |
| Pure/component | Focused `bun run test <file>` | Logic or rendered component behavior in an isolated fixture |
| Source frontend | `bun run test:ui` | Real components with the in-browser demo adapter; responsive behavior and automated accessibility |
| Backend/session | Existing focused CLI/server/browser suites with temporary HOME and local fixtures | Real API, task state, authentication and session behavior |
| Packaged App | Build and install one exact candidate, then inspect the actual installed App | Embedded assets, native wrapper, controls, navigation and representative end-to-end flows |
| Release | Required local/platform checks and public artifact readbacks | The released files, hashes, version, updater and deployment |

Frontend changes need the focused source browser check first. A backend change needs its relevant API/session checks. Before release, build and install the final candidate and run the actual App checks after the source checks. Record source commit and dirty state, commands/results, browser/platform, artifact hash and installed version. A green demo does not establish native, API or release proof. Keep the normal commit hooks and release checks intact.

When several sessions update the feedback inbox, insert evidence inside the exact finding's heading and before the next heading. Re-read that block before writing; another session may have added a newer finding. Keep earlier failed results and their limits, and verify that the new proof belongs to its intended finding rather than appending unheaded evidence at the end of the file.

For isolated macOS App checks, verify the actual App and serving CLI have the intended private `HOME`, `QUALITYLAYER_HOME`, agent directories and executable paths before completing Setup. The launch path can ignore selected `LSEnvironment` values. Keep the QualityLayer directory inside the private HOME; a private launcher can explicitly supply that environment before executing the unchanged App. Verify its signature and unchanged CLI hash. An ad-hoc QA bundle remains separate from the official signed artifact.

A reopened App may attach to an older private server. Check the lock's PID, native start time, executable and listener against the serving process. Stop only an identified owned stale server, then verify the replacement environment. Never relax the HOME guard to make a fixture pass.

Prove that the credential works before a paid native turn. A shell helper can work in a CLI probe while a native descendant stalls opening its credential source. Preserve that failure and diagnose its execution context. Keep existing-account credentials out of logs and reports. Private native-auth copies belong only in owner-only disposable profiles and use guarded reconciliation with the same account. A temporary owner-only RAM helper for a disposable profile must retain the account's scope, use no TCP listener or OS permission grants, and be stopped after QA. Record its lifetime and cleanup. Personal agent settings remain untouched.

For real Team-ask qualification, establish these boundaries before spending a provider turn:

- Verify plain `qualitylayer` resolution through the candidate's actual agent environment and login shell. Absolute hook paths alone do not establish that later shell commands use the same binary. Keep any qualification profile and executable inside the disposable home.
- Establish decrypted shared-document readiness, then use normal Team navigation. Start200 and a seeded session ID are separate from the actual prompt hook and exact team/task/ask binding. A shared-documents run uses the private `asks` root, not an invented per-ask working folder.
- Pause on the actual unsent draft. A separate reviewer compares it with the shared Plan and records its exact digest, kind and text before the matching visible Send action. A generated review object or a generic forbidden-word check does not establish that review.
- Preserve gate identity and revision across held, unlocked and App-approved states. If the result claims Plan-to-Outline progression, require normal owner settlement and the durable Outline stage; recorded approval alone is insufficient.

Keep provider quota and login failures distinct from product failures. Preserve the original result, stop only owned runs and reconcile private credentials. Do not replace the account or provider, or report acceptance from an incomplete attempt.

CI runs the named **Source UI browser checks** (green once every shard passed) on every `dev`/`main` push. Release approval waits for the latest GitHub Actions check with that name on the exact release SHA. A missing, unfinished or failed check blocks release after a bounded wait. The release workflow reuses that result.

Shard 1 on both native Windows architectures runs `tests/core/platform.test.ts` and `tests/windows/review-startup.test.ts` in separate Bun processes after dependencies and typecheck, before the full Windows workflows and installer suite. A failed probe fails the job early; successful probes continue into the unchanged suite. These commands use the Windows runner's existing 180-second per-test cap, while the probes retain their own shorter deadlines. The finite release smoke catalog and required platform/security/native candidate checks remain required for release.

When another session has started the next version, pin the release commit and work in a separate
separate clone. Keep corrections off the shared worktree and send their paths and commit to the
next version's owner.

## Test at the cheapest level

`bun run test` is the finite critical-feature smoke gate. Combine it with focused
files covering changed risks (`bun run test tests/e2e/x.test.ts`). Batch repairs and
rerun affected checks within the 5–10 minute target. One release owner retains the
failure inventory and distinguishes fixture failures from product bugs. Beta and
stable releases use this bounded gate and the selected browser journeys on the final
commit. Broad `bun run test --all` remains available by explicit request.
Keep late qualification focused on release fixes rather than new features or generic process work.
Run a paid workflow benchmark only under an explicit, finite measurement request.

Tests assert behaviour, not wall-clock time or CPU/memory budgets (Max, 10 November 2026). A test
names no limit of its own below the runner's: 180 seconds, 600 on Windows, which only ends a hang. A test that only measures speed or
resource use is deleted, not tuned or retried.

What the suite may cost is written down. `scripts/test-tiers.ts` holds the working run's per-file
limit and the slow files with the reason each cannot be cheaper; the smoke tier's 6 worker-minutes
is guidance, no test enforces it. The full
suite has no minutes total (Max, 9 November 2026: an arbitrary number must not block a release); its
limit is each CI shard's 15 minutes, and a slower suite gets more shards or cheaper tests. The runner
names any file over twenty seconds that SLOW doesn't list. Refresh recorded seconds with
`bun run test --all --write-timings` on a quiet machine. Raising a budget is the person's decision.

A new test goes to the cheapest level that proves the behaviour:

- Logic, parsing, state rules: a unit test in `tests/core`.
- What a component shows and does: a component test in `tests/ui`.
- What the server answers: an in-process server test in `tests/server`.
- The built binary, a second process, a real browser or the native App: only for what only they
  can show, and one flow per journey, not one per case. A case that differs in data is a unit test
  next to the one flow.

## Which tests to keep

A test earns its place when it fails for something a person would notice, and no other test would
fail too. A fix first looks for the test that should have caught the bug and corrects it; it adds a
new one, at the cheapest level, only when there is none. Delete a test that

- repeats a claim another test makes, at another level, theme, width, agent or with other words;
- pins exact wording, pixels, class names, file lists or how the code is built;
- guards one old bug that a general test now covers, or behaviour the product no longer has;
- fails now and then for its own reasons and has caught nothing real.

Keep one test for every real flow and every boundary: licence and payment, sign-in, who may approve,
data loss, security and privacy, upgrade and rollback, what is pushed.

`bun run test:budget` counts the tests and refuses more than the limits in `scripts/test-budget.ts`;
`--report` lists folders and the slowest files. Only Max raises a limit. After a cleanup, lower it.

Share one fixture per file when the
tests do not need their own (`beforeAll`), rather than a repository and a server per test. Wait for
the condition, never a fixed time: poll with a deadline, or use a fake clock. A sleep that proves
nothing happens stays short. Tests for retired behaviour leave with the code.

`bun run test` builds its own candidate once into a private temp folder and hands it to every
test process as `QUALITYLAYER_TEST_BINARY`, so a `bun run build` or a source edit elsewhere cannot
replace the binary under a running suite. It runs the slowest files first (recorded in
`scripts/test-timings.json`) and up to two thirds of the cores at once on a large machine, only as
many as the machine has free, checked again as files finish; `QUALITYLAYER_TEST_WORKERS=<n>` fixes
the number.

The runner gives every test the real workflow engine (`src/core/engine/`) through `BUN_OPTIONS`. A plain
`bun test <file>` gets the readable stand-in that refuses; pass `--conditions=engine` there, and to a
script that creates a task from source. A checkout without the encrypted folders leaves those tests
out and says how many.

The runner prints a `dist/test-runs/<id>.json` record before building. To stop that
run, use `bun run test --cancel <record>` (or Ctrl-C in its terminal). Cancellation
stops scheduling, drains that run's workers and records interrupted and unstarted
files; it never signals a PID read from the record. The record updates after each
file, retaining the original failed attempt when CI retries it. An interrupted or
failed run keeps its exact runtime and pre-test development-key identity; at most
two runtime bundles are retained (512 MiB). The ten newest completed records stay.
Only explicitly printed, valid `failure-ledger.json` files inside a worker's temp
folder are copied before cleanup, up to 16 files of 256 KiB per run. Reports link
to those retained copies, rather than the removed fixture paths.

Every test process gets its own `TMPDIR`/`TMP`/`TEMP` inside one `qlrun-*` folder of the system
temp directory; the runner removes each file's folder when the file ends and the whole run folder
at exit (a run killed with SIGKILL is swept by the next run once its owner is gone and it is 30+
minutes old). Whatever a file leaves in its own folder is named in the output and fails the run locally (CI warns):
a suite removes what it creates (`afterEach`/`afterAll`/`finally`, `tests/helpers/tmpRepo.ts`) and
ends the processes it started before removing their folder (`settleProcessesIn` in
`tests/helpers/processTree.ts`). A process still running with a HOME, QUALITYLAYER_HOME or TMPDIR in
the file's folder when the file ends is ended, named, and fails the run the same way
(`scripts/test-reaper.ts`). `QUALITYLAYER_TEST_ALLOW_LEAKS=1` turns that failure into a warning; CI warns by default.
`bun run test` and `bun run test:ui` start by ending what earlier runs left behind: processes in a
dead run's `qlrun-*` folder, in a test home that no longer exists, or in a test fixture's folder for
over three hours. A real HOME, a release gate, a bench or an eval is never matched.

The native launcher installer test needs locally available Cargo and rustc toolchain binaries, not rustup proxies. Before entering the temporary test HOME, resolve their direct paths with the read-only commands `rustup which cargo` and `rustup which rustc`, then set `QUALITYLAYER_TEST_CARGO` and `QUALITYLAYER_TEST_RUSTC` to those paths. For example, run `export QUALITYLAYER_TEST_CARGO="$(rustup which cargo)" QUALITYLAYER_TEST_RUSTC="$(rustup which rustc)"` in the original environment before the test runner isolates HOME. Direct toolchain binaries on PATH also work. The fixture builds the launcher with `--offline --locked` in disposable source, HOME, Cargo, Rustup and target directories; it neither installs nor fetches a toolchain and does not write to the person's toolchain directories.

Use `CI=true` or `CI=false` for Tauri invocations, including `tests/private/app/self-test.test.ts` and
`tests/private/app/update.test.ts`. Tauri rejects `CI=1` before the native build starts. Record that as a
test setup failure separately from product failures, correct the environment, and rerun the cases.

Build each test candidate once with `bun run build --out <absolute-path>`, then set
`QUALITYLAYER_TEST_BINARY` to that path for binary-backed suites. Run them from the same checkout
that generated its development trial key. Keep the binary immutable while tests use it; a source
edit requires a new candidate path. Retired UI assertions should move to the corresponding current
control while retaining navigation, answers, keyboard and geometry coverage. Legacy migration
tests seed historical state rather than reopening retired input commands.

Use the development build for fixtures whose backend is intentionally closed: it includes the
workflow texts those fixtures need. A `--release --trust-test-key` candidate trusts its matching
test licence key but still needs a backend serving the signed workflow bundle. Supplying that
release binary to a closed-backend fixture causes `workflow_unavailable`; it does not prove a
product failure. Keep development and release candidates at distinct immutable paths and record
the matching `QUALITYLAYER_TEST_TRIAL_KEY_FILE` with each lease.

The native browser driver waits for a visible, unobstructed target before sending pointer events.
After responsive reflow, Chrome's native input surface can lag its DOM hit test. Require native
hover and a stable target position before pressing; when diagnosing a missed click, capture trusted
pointer targets and the resulting API request. Popup existence alone does not establish placement.
Menu nodes can exist before their position and opening animation are ready. Keep hit testing and
native clicks intact; do not replace a covered control with a synthetic DOM click to pass a test.

For a browser lease handoff, confirm that the receiving worker has started and record its terminal
result before granting the next lease. Resume a completed worker through the client's task action;
a passive coordination message can remain queued without starting the checks.

Security assertions about sanitized HTML (a shared artifact's preview, anything DOMPurify cleans)
run in a real browser (`tests/frontend/*.spec.ts`), never in the component tests: Happy DOM is not
a supported DOMPurify environment, it throws on whole documents and keeps executable markup in
fragment mode. Component tests keep the controls, the iframe permissions and the inert fallback;
never weaken a source or sink assertion to fit the mock DOM.

Do not use real HOME/task data in automated tests, run a native installer as a frontend check, or rebuild `dist/qualitylayer` while a release gate uses it. The existing Bun suite remains separate: it runs `.test.ts`/`.test.tsx` files in their own processes, while this Playwright lane runs `tests/frontend/*.spec.ts`.

## What a release gate cost

Every release records what its release gate cost. After each `bun run release-gate --agent …`
run, from `qualitylayer/`:

```sh
bun scripts/transcript-cost.ts --gate <release-gate logs folder>
```

Run it once per agent that ran the gate. It reads the agents' own transcripts and prints one row
per session and helper, with an estimated cost at list price. Add up the rows of each lane (the
Independent review, Polish and the others; a helper's name tells its lane) and write one line per
lane in the GitHub release draft body, under `### Good to know`, in this form:

```md
- What the reference task cost: Independent review $4.10, Polish $1.40, Security review $0.90.
```

The numbers are an estimate, so keep the figures at a cent and name a lane whose price the script
could not give ("price unknown") instead of leaving it out. Write the line when you open the
section for a release, after its gate has finished; the release workflow refuses a release whose
section is missing or empty, and it does not check this line, so the release owner adds it. The
next decision about what the flow spends, such as the research helpers or who reviews the Plan, is
made from these lines.

## Artifact and copy review

Use the installed anti-slop core and relevant UI, human, responsive or copywriting
skills during implementation. The approved App Model supplies the direction;
Impeccable and anti-slop check the result. Preserve existing product tokens and
components, give every control a real action, and remove duplicate affordances.
Record the filter's delivery checklist with actual screenshots, interactions and
test results. Keep incomplete coverage explicit instead of marking it passed.

Use the product's calm working interface as the reference: restrained emphasis,
predictable document rhythm, and motion that communicates actual work. Larger
touch targets are a useful product goal; distinguish that goal from the precise
WCAG criterion being tested. Preserve user-authored documents and quotations
when checking generated copy.

Keep native pointer checks for answer editors and response actions while toasts
are visible. Inspect the actual hit target when a click fails; a delay until an
overlay disappears must not conceal a control that users cannot reach. Preserve
Undo, retry and keyboard behavior when correcting passive toast interception.
