# QualityLayer factory catalog

Software factories as code. Pick a blueprint, snap building blocks into its stages, and share the YAML through Git. Everything here is open source under the [Apache License 2.0](LICENSE) and ships inside QualityLayer as `ql/*`.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../docs/docusaurus/static/img/diagrams/factory-blueprint-dark.svg">
  <img src="../docs/docusaurus/static/img/diagrams/factory-blueprint-light.svg" alt="A factory blueprint: Start, Plan with your approval, Implement, Checks and reviews with a way back for fixes, Verify with your approval, then the pull request." width="960">
</picture>

## You read pages, agents do the work between

Wherever a factory stops for you, your agent draws one page for that stop, and the gate's `prompt` says what the page is for:

```yaml
blueprint:
  stages:
    plan:
      gates:
        plan:
          prompt: Review the root cause and the fix.
```

Between the stops you see a short list. This works the same for three stages and for ten. To name sections a page must always have, see [`examples/pages/`](examples/pages/).

## One factory, features and bug fixes

Most repositories need one factory. `when:` rules decide per change which stages, checks and reviews run, so the same file handles a feature and a bug fix. In a copy of **Feature delivery** (`delivery`), this list replaces the pre-PR checks. Keep the entries you still need.

```yaml
x-qualitylayer:
  checks:
    suites:
      pre-pr:
        steps:
          - use: regression-test             # bug fixes must add a test
            when:
              all:
                - { type: bug }
                - { changed: ["src/**/*.py"] }
          - use: osv-scanner                 # only when a lockfile changed
            when: { changed: ["**/uv.lock", "**/package-lock.json"] }
```

A condition that does not hold records the step as `not needed`, never as passed. Conditions are `changed`, `notChanged`, `type: bug` or `feature`, `{ param, is }`, and nested `all` / `any`, all checked by the CLI with no model call. Stages also take `guardrails: { maxAttempts, maxMinutes, onExceed }`, and check suites take `parallel: true`.

Reach for a specialised blueprint when the shape of the work differs, not just the checks.

## 25 blueprints

**Preview** in Factories marks a blueprint still being tested, and says what is missing. Everything that starts by itself arrives switched off.

### Build

| Blueprint | What it is for | Kind |
| :--- | :--- | :--- |
| [`standard`](blueprints/standard/) | For everyday features and bug fixes. You approve the Plan before any code, and the checked change before it ships. | task |
| [`bugfix`](blueprints/bugfix/) | For a bug you want to see proven first. No code changes until you confirm the reproduction; the fix comes with a test that failed before it. | task |
| [`data-logic-change`](blueprints/data-logic-change/) | For a change to how numbers are calculated. You agree on worked examples first, then see old and new results side by side, with a reason for every difference. | task |
| [`delivery`](blueprints/delivery/) | For a feature that also gets a clean-up, checks and reviews before Verify. You approve the Plan and the finished change. | task |
| [`hotfix`](blueprints/hotfix/) | For an urgent fix in few steps. The problem is reproduced, fixed, checked and reviewed before you approve it. | task |
| [`large-change`](blueprints/large-change/) | For a wish too big for one change. You approve one Plan; each part ships alone and has its own final approval. | task |
| [`migration-zero-downtime`](blueprints/migration-zero-downtime/) | For a database change without downtime. You sign off the schema and rollback Plan, and the migration runs on a scratch database first. | task |
| [`quick-change`](blueprints/quick-change/) | For a small change your agent makes on its own. It is built, checked and read by a fresh reviewer in the background, and stays on your computer. | task, background |

### Quality

| Blueprint | What it is for | Kind |
| :--- | :--- | :--- |
| [`browser-walkthrough`](blueprints/browser-walkthrough/) | Walks through a feature in the running product and shows you, picture by picture, what a person sees. | task |
| [`ci-flake-healer`](blueprints/ci-flake-healer/) | For a test that fails now and then. Your agent finds the cause, fixes it and proves it with five green runs in a row. | task |
| [`missing-tests`](blueprints/missing-tests/) | Finds the code with the weakest tests and writes the ones that would catch a real fault. | task |
| [`performance-fix`](blueprints/performance-fix/) | For an endpoint, query or job that is too slow. Your agent tries up to three fixes and shows what each one gains; you pick one. | task |
| [`red-check`](blueprints/red-check/) | When a pull request's checks failed, the cause is found and fixed in one change, or you read why it is not the code. | task |

### Security

| Blueprint | What it is for | Kind |
| :--- | :--- | :--- |
| [`security-hardening`](blueprints/security-hardening/) | For a change that touches access, secrets or untrusted input. You get a threat Plan, security scans and a separate audit before you sign off. | task |
| [`security-review`](blueprints/security-review/) | Looks for ways into the code you already have, and reports only what a second agent could not disprove. | task |

### Upkeep

| Blueprint | What it is for | Kind |
| :--- | :--- | :--- |
| [`dependency-updates`](blueprints/dependency-updates/) | Every Monday, one change with the updates that pass every check. Major versions are named and left out. | task |
| [`docs-and-release`](blueprints/docs-and-release/) | For docs and a changelog that match a change. Copy, links and pictures are checked before you sign off. | task |
| [`docs-keep-up`](blueprints/docs-keep-up/) | Compares the docs with what changed lately and corrects the sentences that are no longer true. | task |
| [`health-check`](blueprints/health-check/) | Your agent runs the project's checks and scans in the background and reports what broke since last time. It changes no code. | review, background |
| [`small-cleanups`](blueprints/small-cleanups/) | Makes one small cleanup, such as unused code or an outdated call, and proves that nothing else changed. | task |
| [`version-upgrade`](blueprints/version-upgrade/) | For moving a library, framework or runtime to a new major version. Your agent tries it first and shows you what really breaks. | task |

### Issues and pull requests

| Blueprint | What it is for | Kind |
| :--- | :--- | :--- |
| [`continuous-pr-maintainer`](blueprints/continuous-pr-maintainer/) | Every hour, a report on all open pull requests in this repository or the ones you list: what changed and what needs you. It only reads. | automation |
| [`issue-sorting`](blueprints/issue-sorting/) | When an issue gets the label needs-sorting, a short answer you can send: what kind it is, whether it is a double, what is missing. Nothing is posted. | automation |
| [`pr-review-triage`](blueprints/pr-review-triage/) | For a pull request someone else wrote. You get draft comments on its lines, ready to copy. None of its code runs, and nothing is posted. | review |
| [`watcher`](blueprints/watcher/) | Every five minutes, a report when one of your own open pull requests changed: what is new and what needs you. It only reads. | automation |

Background runs appear only in the factory's **Runs** tab. The agent handles each stage itself.

## Continuous automation

An `automation` factory runs on schedules, in the time zone of its `factory.yaml` or UTC, or on a GitHub event (`issue.labeled`, `pull_request.checks_failed`, `push`) by the people its file names under `from`, while QualityLayer runs. The two built in only read: an agent (Codex or Claude Code) gets the pull requests that changed and writes down what changed and what needs you, in the factory's **Runs** tab. The hourly report ends in a page; the five-minute watcher keeps its short lines, so it stays fast and cheap. They push, post and merge nothing, and open no Task. `dispatchMode: task` opens a Task per change instead, for work items such as a flaky test.

```yaml
x-qualitylayer:
  kind: automation
  triggers:
    dispatchMode: run-log
    repositories: [api-service, web-panel]        # local checkouts on this machine
    delta: { heads: true, comments: true, builds: true, approvals: true }
```

Changes are found by comparing with the last check through your own `gh`: nothing new costs no tokens. Every schedule and event stays off until you switch it on for this machine on the factory's **Automations** tab.

A review factory starts when you name it: `qualitylayer task start "<pull request link>" --factory ql/pr-review-triage`.

## Building blocks

| Family | Ref | Blocks |
| :--- | :--- | :--- |
| [Plan blocks](blocks/plan/) | `ql/plan/*` | 7 blocks for the Plan page: blast radius, compatibility matrix, observability, threat matrix, performance budget, migration and rollback, release notes |
| [Checks](checks/) | `ql/check/*` | 20 zero-token checks: old against new, OpenAPI breaking diff, license compliance, translation key parity, dead code, `qlty`, `betterleaks`, `osv-scanner`, `sonar` … |
| [Reviews](reviews/) | `ql/review/*` | 12 agent reviews: concurrency and races, SQL query plans, prompt injection, accessibility, security, API breaking … |

[Stages](stages/) (`ql/stage/*`) and [skills](skills/) (`ql/skill/*`) are reusable too. [`examples/`](examples/) shows custom blocks, [`schemas/`](schemas/) pins Open Factory Spec v0.2.0 and the `x-qualitylayer` profile, and [`protocol/PROTOCOL.md`](protocol/PROTOCOL.md) defines the component protocol.

## Add your own block

| You want | Create | Must contain |
| :--- | :--- | :--- |
| Something the Plan page must show | `blocks/plan/<name>/` | `component.yaml`, `prompt.md`, `data.schema.json`, `example.json` |
| A zero-token check | `checks/<name>/` | `component.yaml`, a script that prints `ql-check-result/v1` JSON, `example-result.json` |
| A review lens | `reviews/<name>/` | `component.yaml`, `brief.md` |
| A whole workflow | `blueprints/<name>/` | `component.yaml`, `factory.yaml`, `stages/`, `workers/` |

In a repository the same folders go under `.qualitylayer/components/<name>/` and are referenced as `local/<name>`:

```sh
qualitylayer component init release-notes --kind plan-block --tier 1   # scaffold .qualitylayer/components/
qualitylayer component preview local/release-notes                      # see it render
qualitylayer factory init delivery --mode overlay --template delivery    # once, if you have no copy yet
qualitylayer component use local/release-notes --factory delivery --after approach
```

Or ask your agent: *"Using QualityLayer, add a release-notes Plan block to our delivery factory."* It uses the `component-authoring` skill. Give a script check a self-test, as [`i18n-key-parity`](checks/i18n-key-parity/) does (`python3 test_*.py`), covering `passed`, `failed`, `not-needed` and `unavailable`.

Changed a file here? Run `cd qualitylayer && bun run sync:components && bun run check:components` to refresh `index.json`. The vendored Open Factory Spec schemas are MIT ([`NOTICE`](NOTICE)).
