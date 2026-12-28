# Testing

The tests are a safety net for what matters, not a record of everything that was ever built. Run the
commands from `qualitylayer/` after `bun install --frozen-lockfile` (and `npm ci --ignore-scripts` in
`../docs/site`).

| Command | What it runs | Time |
| --- | --- | --- |
| `bun run test` | every test of the command line, server, licence and whole workflows | 5 min |
| `bun run test <files>` | only these, while you work | seconds |
| `bun run test:ui` | the App in a real browser (Playwright) | 2 min |
| `bun run test:ui -- tests/frontend/page-edit.spec.ts` | one of them; `--headed` through `test:ui:headed` | |
| `bun run test:budget --report` | how many tests there are, and the slowest files | |

CI runs both on every push to `dev` and `main`; a release needs them green on its exact commit.

## Which tests to keep

A test earns its place when it fails for something a person would notice, and no other test would
fail too. Keep the tests that guard:

- licence, trial, payment and updates;
- who may approve, and what an approval covers;
- a person's data: saving, locks, crashes, moving to a new version;
- security and privacy: sign-in, keys, what is shared, committed or pushed;
- install, update, rollback and uninstall on macOS, Linux and Windows;
- the real flows, Plan to pull request, with real processes, once each.

Everything else is at most a check while you work. A fix first corrects the test that should have
caught the bug; it adds one only when there is none and the list above names it. Delete a test that

- repeats a claim at another level, theme, width, agent or in other words;
- pins wording, pixels, class names, file lists or how the code is built;
- guards one old bug, or behaviour the product no longer has;
- fails now and then for its own reasons, or measures time or resources.

`bun run test:budget` refuses more than the limits in `scripts/test-budget.ts`, at commit and in CI:
one for the App's suite, one for its browser tests and one for the website and its backend (`docs/site`).
Only Max raises a limit. After a cleanup, lower it. Prove a doubtful cut by planting the bug: when the
suite stays green, the test was needed.

## Writing one

- Take the cheapest level that proves it: a function in `tests/core`, the server in process in
  `tests/server`, and the built binary, a second process or a browser only for what only they show.
- Wait for the condition, never for a fixed time. Name no limit below the runner's (180 seconds, 600
  on Windows); shared CI computers are several times slower than a Mac.
- Use a temporary home and repository (`tests/helpers/tmpRepo.ts`) and a stand-in for every outside
  service that answers the way the real one does. Never read the real home, start a real agent or
  open the person's browser.
- Remove what the test made and end what it started. The runner names what stays and fails.
- Sanitized HTML is checked in a real browser; no stand-in for the DOM is one.

## How the runner works

`bun run test` builds a private copy of the source once and gives that binary to every test process,
each in its own process and temporary folder, so an edit or a build elsewhere changes nothing. It
prints a record under `dist/test-runs/`; stop a run with `bun run test --cancel <record>` or Ctrl-C.

- `QUALITYLAYER_TEST_BINARY=<path>` uses a finished binary instead. It proves nothing about changed source.
- `QUALITYLAYER_TEST_WORKERS=<n>` fixes the number of processes, `QUALITYLAYER_UI_WORKERS=<n>` of browsers.
- `bun test <file>` needs `--conditions=engine` for anything that starts a task.
- Without the encrypted folders, the tests that need them are left out, and the runner says how many.
- Never rebuild `dist/qualitylayer` while a release gate uses it.

Playwright starts its own server on a free port, shows the demo's data and blocks the network. Pictures
and traces of a failure are in `dist/ui-test-results/run-<port>/`. Traces can hold decrypted source: keep
them on this computer. macOS uses the headless shell (`bun x playwright install chromium-headless-shell`);
the App itself is WebKit, so run terminal changes with `--project=desktop-webkit` too.

## Looking at the real App

A green suite does not show how the product feels. Before handing back a change people see, use it once
in the real App:

- `qualitylayer app pair` gives a signed-in browser link; add `in=app` to its query so the page stays in
  the browser. Never open the `qualitylayer://` link or run `qualitylayer app <route>` in a check: both
  move the person's App window.
- `bun run dev:ui` shows the demo with live reload.
- `bun scripts/terminal-probe.ts --agent claude-code --engine webkit` starts a real agent in the App's
  terminal without costing a model turn; `--peek <run id>` looks at a running session without touching it.
- Check the installed release candidate itself before publishing it: version, licence, one lesson saved
  and found again (`docs/agents/release.md`).
