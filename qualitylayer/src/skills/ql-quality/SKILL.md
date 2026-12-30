---
name: ql-quality
description: "Review code health and run local security scans (secrets, dependencies, workflows, risky code) with QualityLayer's local tools. This does not start a planning/build workflow."
---

QualityLayer is commercial software. These workflow instructions are covered by the QualityLayer licence. Source inspection and contributions do not grant complete product build or standalone distribution rights.

# Code health

The binary: `{{QUALITYLAYER_BIN}}`. Run these commands inside the repository.

1. Run `{{QUALITYLAYER_BIN}} quality status --json`. Installation and updates
   prepare a private Qlty binary and the four security scanners. If setup failed, run
   `{{QUALITYLAYER_BIN}} quality setup --json`; a hook never downloads tools.
2. Check the files changed for this task with
   `{{QUALITYLAYER_BIN}} quality check <paths...> --json`. With no paths, the
   command checks changed and untracked source files. When a turn ends, a hook
   compares the files it edited with the code before the turn and continues the
   turn once when it added or worsened a finding. Older findings say nothing.
3. Fix what the change added or worsened, then run the affected tests. Verify
   fails while any is left; where Qlty cannot run, it says so and goes on. Check each one against the source and what follows from it. Do not
   defer a finding or call it debt: only the person can keep new debt, in their
   own terminal. When Qlty misreads the code, use
   `{{QUALITYLAYER_BIN}} quality acknowledge <id> --false-positive --reason "<how it misreads this code>"`;
   the independent reviewer checks the reason. Changed source, duplication
   counterparts, analyzer configuration or a higher metric end it.
   `known` means seen before, not reviewed.

An analysis that failed, timed out or had no admitted source is not a clean
check. Inspect its status and reason. Keep repository tests, typechecks, security
checks and required commit/release gates.

## Broader checks

- At a stable join, `quality check --all --duplication --json` checks the
  admitted project scope for duplication. A focused scan compares only its
  selected files; it cannot establish repository-wide duplication coverage.
- `quality check --ratchet` fails when a rule has more findings in the repository
  than `.qualitylayer/quality-baseline.json`. `--update` creates that file and
  only lowers it; never edit it to make a check pass.
- `quality metrics <paths...> --json` returns Qlty's function metrics as native
  text with capture metadata. Use `--all` for a deliberate project review.
  Metrics identify hotspots; a high count is not proof of a defect. Avoid adding
  directory rollups to produce a total.
- `quality lint <paths...> --json` runs the project's enabled Qlty plugins.
  Configure the project's chosen linters in `.qlty/qlty.toml`; existing lint
  commands remain valid. Manual lint may need the plugins' installed runtimes.
  Review plugin findings with the project's own linter controls. QualityLayer
  acknowledgments cover built-in structure and duplication findings; plugin
  policies can depend on configuration outside the checked files.
  Automatic feedback runs local structure checks, without plugin bootstrap,
  external model calls or autofixes.

## Security scans

`quality scan [paths... | --since <rev>] --json` scans changed files on this computer with four
pinned tools: Betterleaks (secrets), OSV-Scanner (known-vulnerable and malicious packages, when a
lockfile changed), zizmor (GitHub workflows) and OpenGrep with QualityLayer's own rules (request
input reaching a shell, query, file path or outgoing request in JavaScript, TypeScript and Python).
`--secrets`, `--dependencies`, `--workflows` and `--code` narrow it. Turn-end hooks run the secrets
scan on edited files; `qualitylayer done` runs all four on the task's changes.

- A finding is a candidate, not a verdict: read its source, fix a real problem, and say why in one
  line when it is not one. Rotate a real secret; moving it is not enough.
- A finding `there before` (`before` in JSON) is not this change's: name it, and leave it unless asked.
  Named paths are read whole, so there every finding counts.
- `not checked` (a missing tool, a timeout, a file the tool could not parse) is never clean; name it.
- Dependency advisories go to osv.dev unless Settings › General › Dependency advisories uses the local copy
  (`--local`). Never turn on a scanner's live secret validation; it sends the secret out.
- Project allowlists stay the project's: `.betterleaks.toml`/`.gitleaks.toml`, `osv-scanner.toml`,
  `zizmor.yml`.

`quality check --fail-on-new` fails while any finding is left in the checked
files, older ones included; one acknowledged as a misreading does not count.

`quality off` pauses checks for this project; `quality on` resumes them.
Reports and reasons stay local. Use the existing native client hooks and plugins;
another watcher or MCP server is unnecessary.
