# QualityLayer factory catalog

Software factories as code. Pick a blueprint, snap building blocks into its stages, and share the YAML through Git. Everything here is open source under the [Apache License 2.0](LICENSE) and ships inside QualityLayer as `ql/*`.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../docs/docusaurus/static/img/diagrams/factory-blueprint-dark.svg">
  <img src="../docs/docusaurus/static/img/diagrams/factory-blueprint-light.svg" alt="A factory blueprint: Plan, Implement, Checks, parallel Reviews, Verify and a separate pull request gate, with the building blocks each stage uses." width="960">
</picture>

## One factory, features and bug fixes

Most repositories need one factory. `when:` rules decide per change which stages, checks and reviews run, so the same file handles a feature and a bug fix:

```yaml
- id: regression-test                      # bug fixes must add a test
  run: "git diff --name-only {base} | grep -qE '^tests/'"
  when:
    all:
      - { param: changeKind, is: bugfix }
      - { changed: ["src/**/*.py"] }
- use: osv-scanner                         # only when a lockfile changed
  when: { changed: ["**/uv.lock", "**/package-lock.json"] }
```

A condition that does not hold records the step as `not needed`, never as passed. Conditions are `changed`, `notChanged`, `{ param, is }`, and nested `all` / `any`, all checked by the CLI with no model call. Stages also take `guardrails: { maxAttempts, maxMinutes, onExceed }`, and check suites take `parallel: true`.

Reach for a specialised blueprint when the shape of the work differs, not just the checks.

## 11 blueprints

| Blueprint | What it runs | Kind |
| :--- | :--- | :--- |
| [`standard`](blueprints/standard/) | Plan → Implement → Verify. You approve the Plan and the finished change. | task |
| [`delivery`](blueprints/delivery/) | Plan, build, simplify, pre-PR checks, parallel reviews, Verify, pull request. | task |
| [`bugfix`](blueprints/bugfix/) | Reproduce → root cause → fix → Verify. No code changes before you confirm the reproduction. | task |
| [`hotfix`](blueprints/hotfix/) | Urgent fix: reproduce, fix, checks and required reviews, Verify, pull request. | task |
| [`security-hardening`](blueprints/security-hardening/) | Threat Plan, build, security suite, cross-family audit, human sign-off. | task |
| [`migration-zero-downtime`](blueprints/migration-zero-downtime/) | Schema and rollback Plan, dual-write and backfill, dry run, staged pull request. | task |
| [`ci-flake-healer`](blueprints/ci-flake-healer/) | Reproduce a flaky test, fix the root cause, prove it with five green runs. | task |
| [`docs-and-release`](blueprints/docs-and-release/) | Audit affected docs, update them, check copy, links and media, release sign-off. | task |
| [`pr-review-triage`](blueprints/pr-review-triage/) | Review someone else's pull request and draft inline findings for you to post. | review |
| [`continuous-pr-maintainer`](blueprints/continuous-pr-maintainer/) | Hourly across repositories: fix and answer my PRs, draft teammate reviews, log runs without Tasks. | automation |
| [`watcher`](blueprints/watcher/) | Triage open pull requests, prepare replies, clean up merged worktrees. | automation |

## Continuous automation

An `automation` factory runs on a schedule and on pull request changes. With `dispatchMode: run-log`, each tick is a run under **Factories › Runs** and opens no Task; `dispatchMode: task` suits work items such as a flaky test.

```yaml
triggers:
  dispatchMode: run-log
  repositories: [api-service, web-panel]          # local checkouts on this machine
  delta: { heads: true, comments: true, builds: true, approvals: true }
  prPolicy:
    ownPrs: { push: auto, reply: confirm, merge: confirm }
    teammatePrs: { review: draft, push: never, merge: never }
  escalations: { mode: runs-inbox }
```

Deltas are compared with the last cursor by the CLI: a tick with nothing new costs no tokens. `auto` acts only after the required checks and reviews passed on that head and this machine recorded a standing grant. Teammates' pull requests are never pushed to or merged. Every schedule stays off until each machine switches it on.

## Building blocks

| Family | Ref | Blocks |
| :--- | :--- | :--- |
| [Plan blocks](blocks/plan/) | `ql/plan/*` | 14 Plan sections: blast radius, compatibility matrix, observability, threat matrix, API contract, migration and rollback … |
| [Build blocks](blocks/build/) | `ql/build/*` | 5: TDD, slices, simplify, local proof, visual capture |
| [Verify blocks](blocks/verify/) | `ql/verify/*` | 7: acceptance proof, code diff, visual compare, PR draft, PR watch, Jira sync, memory |
| [Checks](checks/) | `ql/check/*` | 18 zero-token checks: OpenAPI breaking diff, license compliance, translation key parity, dead code, `qlty`, `betterleaks`, `osv-scanner`, `sonar` … |
| [Reviews](reviews/) | `ql/review/*` | 12 agent reviews: concurrency and races, SQL query plans, prompt injection, accessibility, security, API breaking … |

[Stages](stages/) (`ql/stage/*`) and [skills](skills/) (`ql/skill/*`) are reusable too. [`examples/`](examples/) shows custom blocks, [`schemas/`](schemas/) pins Open Factory Spec v0.2.0 and the `x-qualitylayer` profile, and [`protocol/PROTOCOL.md`](protocol/PROTOCOL.md) defines the component protocol.

## Add your own block

| You want | Create | Must contain |
| :--- | :--- | :--- |
| A Plan section | `blocks/plan/<name>/` | `component.yaml`, `prompt.md`, `data.schema.json`, `example.json` |
| A zero-token check | `checks/<name>/` | `component.yaml`, a script that prints `ql-check-result/v1` JSON, `example-result.json` |
| A review lens | `reviews/<name>/` | `component.yaml`, `brief.md` |
| A whole workflow | `blueprints/<name>/` | `component.yaml`, `factory.yaml`, `stages/`, `workers/` |

In a repository the same folders go under `.qualitylayer/components/<name>/` and are referenced as `local/<name>`:

```sh
qualitylayer component init release-notes --kind plan-block --tier 1   # scaffold .qualitylayer/components/
qualitylayer component preview local/release-notes                      # see it render
qualitylayer component use local/release-notes --factory delivery --after approach
```

Or ask your agent: *"Using QualityLayer, add a release-notes Plan block to our delivery factory."* It uses the `component-authoring` skill. Each check here ships a standard-library self-test (`python3 test_*.py`) covering `passed`, `failed`, `not-needed` and `unavailable`.

Changed a file here? Run `cd qualitylayer && bun run sync:components && bun run check:components` to refresh `index.json`. The vendored Open Factory Spec schemas are MIT ([`NOTICE`](NOTICE)).
