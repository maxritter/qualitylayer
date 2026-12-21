---
name: factory-authoring
description: Scaffold, validate, preview, and wire Open Factory Spec v0.2.0 factories and QL Component Protocol v1.0.0 components.
---

# Factory and Component Authoring

1. Inspect the pinned schemas via `qualitylayer component schema` before authoring YAML or JSON.
2. Start a factory with `qualitylayer factory init <name> --template <blueprint> [--extends | --mode custom|eject] [--force]`. The name is the bare folder name under `.qualitylayer/factories/<name>/` (never `local/<name>`); an existing folder is refused unless you pass `--force`.
3. The nine built-in blueprints: `standard`, `hotfix`, `delivery`, `security-hardening`, `migration-zero-downtime`, `pr-review-triage`, `ci-flake-healer`, `docs-and-release`, `watcher`. Each extends as a thin overlay (the default, or `--extends`); `--mode custom` copies the whole blueprint.
4. A thin overlay writes `blueprint.extends: ql/standard` (or `ql/blueprint/<name>`) with `blueprint.x-qualitylayer.requires: "^1"` and inherits everything; redeclare only the parameters whose defaults you change.
5. ql/standard's parameters are the App's Section B controls, one key each: Plan `planApproval` (ask|skip), `designReview`; Implement `sessionMode` (fresh|same), `qltyWhileBuilding`; Verify `finalApproval` (ask|skip; the final review always opens), `independentReview`, `secondOpinion`, `securityScans` with the booleans `scanSecrets`, `scanDependencies`, `scanWorkflows`, `scanRiskyCode`, then `sonar` and `pullRequest` (draft|ready). The same keys go in a launch parameter and in `~/.qualitylayer/factories/standard.override.yaml`.
6. Extend freely: declare typed `parameters` (with `stage:` for the settings panel and `group:` for a sub-option), wire them with `{ param: <id> }` into gate `skipWhen`, check `mode` and `enabled`, review `mode`, `when` and `uses`, `session.start`, `whileBuilding.when` and `pr.mode`. Add stages, Plan blocks (`sections`), check suites and reviews from `qualitylayer component list`.
7. `pr.writing` (`maxWords`, `firstPerson`, `noEmDash`) is opt-in per factory; `pr.merge` stays `never` unless the person merges their own pull request on request, and `pr.autoMerge` can only be `never`.
8. Always run `qualitylayer factory validate <name>` (0 errors) and `qualitylayer component preview` before wiring with `qualitylayer component use`.
9. Operate factories like the App: `factory list [--scope all|builtin|repo]`, `factory show <ref>` (parameters by stage, with the overrides in force), `factory defaults get | set <key>=<value>... | reset [--project <path>]` for Standard's personal or project defaults, `factory default-for <global|project> <ref>` (task factories only), and `factory runs [ref] [--all-repos]`. Add `--json` for machine-readable output; the `ql_factory_*` MCP tools take the same arguments.
10. Never write credentials, personal memory records, Bypass flags, or automatic push/merge commands into shared factory or component files.
