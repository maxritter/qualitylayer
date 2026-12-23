---
name: factory-authoring
description: Scaffold, validate, preview, and wire Open Factory Spec v0.2.0 factories and QL Component Protocol v1.0.0 components.
---

# Factory and Component Authoring

1. Inspect the pinned schemas via `qualitylayer component schema` before authoring YAML or JSON.
2. Start a factory with `qualitylayer factory init <name> --template <blueprint> [--extends | --mode custom|eject] [--force]`. The name is the bare folder name under `.qualitylayer/factories/<name>/` (never `local/<name>`); an existing folder is refused unless you pass `--force`.
3. The eleven built-in blueprints: `standard`, `delivery`, `bugfix`, `hotfix`, `security-hardening`, `migration-zero-downtime`, `ci-flake-healer`, `docs-and-release`, `pr-review-triage`, and the two that only report on pull requests, `continuous-pr-maintainer` and `watcher`. Each extends as a thin overlay (the default, or `--extends`); `--mode custom` copies the whole blueprint.
4. A thin overlay writes `blueprint.extends: ql/standard` (or `ql/blueprint/<name>`) with `blueprint.x-qualitylayer.requires: "^1"` and inherits everything; redeclare only the parameters whose defaults you change.
5. ql/standard's parameters are the App's Section B controls, one key each: Plan `planApproval` (ask|skip), `designReview`; Implement `sessionMode` (fresh|same); Verify `finalApproval` (ask|skip; the final review always opens), `independentReview`, `secondOpinion`, `securityScans` with the booleans `scanSecrets`, `scanDependencies`, `scanWorkflows`, `scanRiskyCode`, then `sonar` and `pullRequest` (draft|ready). The same keys go in a launch parameter and in `~/.qualitylayer/factories/standard.override.yaml`.
6. Extend freely: declare typed `parameters` (with `stage:` for the settings panel and `group:` for a sub-option), wire them with `{ param: <id> }` into gate `skipWhen`, check `mode` and `enabled`, review `mode`, `when` and `uses`, `session.start` and `pr.mode`. Add stages, Plan blocks, check suites and reviews from `qualitylayer component list`.
7. Every stage with a gate ends in one page the agent draws for the person. The gate's `prompt` is what the page is for, so write it as what the person reviews there: "Review the root cause, the fix and how it will be proven."
   - To say what a page always has, name an outline on a plan, build or verify stage: `x-qualitylayer: { surface: plan, page: pages/plan.md }`. Each `## Title` is a part, the words under it tell the agent what belongs there; the agent picks the form. A further `# ` heading groups the parts after it. It takes the place of `sections` and the Plan's `blocks`.
   - Options in parentheses: `only if needed` or `only if <words>`, `block: <ref>` for a Plan block, or the QualityLayer part a title stands for, such as `## Goal (summary)` and `## How we prove it (done means)`. Formats and layout tags of earlier pages are still read and do nothing.
   - Parts of an Implement page are drawn on the page of the next stage with a gate. QualityLayer fills in the proof itself.
   - Without a factory of your own, write `plan.md`, `implement.md` or `verify.md` in `.qualitylayer/pages/` (every factory in this repository without a page) or `~/.qualitylayer/pages/` (this person, every repository). `factory validate` names the line and the fix; running tasks keep the page they started with.
8. `pr.writing` (`maxWords`, `firstPerson`, `noEmDash`) is opt-in per factory; `pr.merge` stays `never` unless the person merges their own pull request on request, and `pr.autoMerge` can only be `never`.
9. Always run `qualitylayer factory validate <name>` (0 errors) and `qualitylayer component preview` before wiring with `qualitylayer component use`; on a factory with its own Plan page it adds a `## <title> (block: <ref>)` part.
10. Operate factories like the App: `factory list [--scope all|builtin|repo]`, `factory show <ref>` (its pages and where each comes from, and parameters by stage with the overrides in force), `factory defaults get | set <key>=<value>... | reset [--project <path>]` for Standard's personal or project defaults, `factory default-for <global|project> <ref>` (task factories only), and `factory runs [ref] [--all-repos]`. Add `--json` for machine-readable output.
11. Never write credentials, personal memory records, Bypass flags, or automatic push/merge commands into shared factory or component files.
