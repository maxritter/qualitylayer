# QualityLayer factory catalog

Software factories as code. Pick a blueprint, snap building blocks into its stages, and share the YAML through Git. Everything here is open source under the [Apache License 2.0](LICENSE) and ships inside QualityLayer as `ql/*`.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../docs/docusaurus/static/img/diagrams/factory-blueprint-dark.svg">
  <img src="../docs/docusaurus/static/img/diagrams/factory-blueprint-light.svg" alt="A factory blueprint: Plan, Implement, Checks, parallel Reviews, Verify and a separate pull request gate, with the building blocks each stage uses." width="960">
</picture>

## 9 blueprints

| Blueprint | What it runs |
| :--- | :--- |
| [`standard`](blueprints/standard/) | Plan → Implement → Verify. You approve the Plan and the finished change. |
| [`delivery`](blueprints/delivery/) | Plan, build, simplify, pre-PR checks, parallel reviews, Verify, pull request. |
| [`hotfix`](blueprints/hotfix/) | Reproduce, fix, checks and required reviews, Verify, pull request. |
| [`security-hardening`](blueprints/security-hardening/) | Threat Plan, build, security suite, cross-family audit, human sign-off. |
| [`migration-zero-downtime`](blueprints/migration-zero-downtime/) | Schema and rollback Plan, dual-write and backfill, dry run, staged pull request. |
| [`ci-flake-healer`](blueprints/ci-flake-healer/) | Reproduce a flaky test, fix the root cause, prove it with five green runs. |
| [`pr-review-triage`](blueprints/pr-review-triage/) | Review someone else's pull request and draft inline findings for you to post. |
| [`docs-and-release`](blueprints/docs-and-release/) | Audit affected docs, update them, check copy, links and media, release sign-off. |
| [`watcher`](blueprints/watcher/) | Triage open pull requests, prepare replies, clean up merged worktrees. |

## Building blocks

| Family | Ref | Blocks |
| :--- | :--- | :--- |
| [Plan blocks](blocks/plan/) | `ql/plan/*` | 11 Plan sections: threat matrix, API contract, migration and rollback, performance budget … |
| [Build blocks](blocks/build/) | `ql/build/*` | 5: TDD, slices, simplify, local proof, visual capture |
| [Verify blocks](blocks/verify/) | `ql/verify/*` | 7: acceptance proof, code diff, visual compare, PR draft, PR watch, Jira sync, memory |
| [Checks](checks/) | `ql/check/*` | 14 zero-token checks: `qlty`, `betterleaks`, `osv-scanner`, `zizmor`, `opengrep`, `sonar` … |
| [Reviews](reviews/) | `ql/review/*` | 8 agent reviews: plan, security, independent, design, performance, API breaking … |

[Stages](stages/) (`ql/stage/*`) and [skills](skills/) (`ql/skill/*`) are reusable too. [`examples/`](examples/) shows custom blocks, [`schemas/`](schemas/) pins Open Factory Spec v0.2.0, and [`protocol/PROTOCOL.md`](protocol/PROTOCOL.md) defines the component protocol.

## Add your own block

```sh
qualitylayer component init release-notes --kind plan-block --tier 1   # scaffold .qualitylayer/components/
qualitylayer component preview local/release-notes                      # see it render
qualitylayer component use local/release-notes --factory delivery --after approach
```

Or ask your agent: *"Using QualityLayer, add a release-notes Plan block to our delivery factory."* It uses the `component-authoring` skill.

Changed a file here? Run `cd qualitylayer && bun run sync:components && bun run check:components` to refresh `index.json`. The vendored Open Factory Spec schemas are MIT ([`NOTICE`](NOTICE)).
