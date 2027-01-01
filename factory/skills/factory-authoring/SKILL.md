---
name: factory-authoring
description: Write, change, validate and wire software factories (Open Factory Spec v0.2.0) and their building blocks.
---

# Writing and changing a factory

1. **Look first.** `qualitylayer factory list --brief` says when to take each of the built-in factories. One that nearly fits is extended, not rewritten. `factory show <ref>` prints its stages and parameters.
2. **Start.** `qualitylayer factory init <name> --template <blueprint>` writes an overlay that inherits everything; `--mode custom` copies the whole blueprint. It lies in `.qualitylayer/factories/<name>/`, with `--personal` in `~/.qualitylayer/factories/<name>/` for every repository. An overlay says `blueprint.extends: ql/standard` (or `ql/blueprint/<name>`) with `blueprint.x-qualitylayer.requires: "^1"` and names only what differs.
3. **Write it short.** One sentence each for `description` (when to take it: agents choose by it) and for every stage's `outputs`. Name checks and reviews where the work is done; QualityLayer adds their stages and the ways back:

   ```yaml
   x-qualitylayer:
     profile: 1
     timezone: Europe/Berlin
     setup: pnpm install
     commands: { test: pnpm test, size: scripts/bundle-size.sh 500 }
     reviews:
       code: { kind: code, worker: reviewer, required: true }
   blueprint:
     worker: lead
     start:
       to:
         - { stage: fix, when: A small fix that changes no behaviour. }
         - { stage: plan, when: Everything else. }
     stages:
       fix:
         worker: lead
         prompt: { file: stages/fix.md }
         to: verify
         x-qualitylayer: { checks: [test, size, betterleaks], reviewed_by: [code], rounds: 3 }
   ```

   Several ways without a `fact` are the agent's choice: `qualitylayer done --to <stage> --why "<sentence>"`. A way may never lead past the last approval of a factory the person watches.
4. **Instructions** (`stages/*.md`) say what the stage is for, when it is done and when there is nothing to do. Leave out how an agent works anyway.
5. **Pages.** Every stage with a gate ends in one page the agent draws for the person. The gate's `prompt` is what the page is for, so write it as what the person reviews there: "Review the root cause and the fix." A stage whose output is enough, such as the report of a recurring round, says `page: none`.
   - The agent fits each page to its change. To settle what a page always or never shows, name an outline on a plan, build or verify stage: `x-qualitylayer: { surface: plan, page: pages/plan.md }`. Each `## Title` is a part, the words under it tell the agent what belongs there; the agent picks the form. The App's topics are parts with these titles. Plan: Screens and output; How the parts connect; One run, step by step; Data and interfaces; Decisions and alternatives; What stays and what is left out; Release and way back; How we know it was worth it. Verify: Screens as built; How it works now; Checked; Agents and models; Where to look; For the reviewer; Different from the Plan; Before and after in numbers. Where the outline and QualityLayer's standard page differ, the outline counts. Words under its first heading apply to the whole page, for whom it is or "Only these sections" to replace the standard page. A further `# ` heading groups the parts after it. It takes the place of `sections` and the Plan's `blocks`.
   - Options in parentheses: `leave out` for what the page never shows, `only if needed` or `only if <words>`, `block: <ref>` for a Plan block, or the QualityLayer part a title stands for, such as `## Goal (summary)` and `## How we prove it (done means)`. Formats and layout tags of earlier pages are still read and do nothing.
   - Parts of an Implement page are drawn on the page of the next stage with a gate. QualityLayer fills in the proof itself.
   - Without a factory of your own, write `plan.md`, `implement.md` or `verify.md` in `.qualitylayer/pages/` (every factory in this repository without a page) or `~/.qualitylayer/pages/` (this person, every repository). `factory validate` names the line and the fix; running tasks keep the page they started with.
6. **Parameters.** ql/standard's parameters are the controls the App shows for it, one key each: Plan `planApproval` (ask|skip); Implement `sessionMode` (fresh|same); Verify `finalApproval` (ask|skip; the final review always opens), `independentReview`, `secondOpinion`, `securityScans` with the booleans `scanSecrets`, `scanDependencies`, `scanWorkflows`, `scanRiskyCode`, then `sonar`, `pullRequest` (draft|ready) and `pullRequestWatch`. The same keys go in a launch parameter and in `~/.qualitylayer/factories/standard.override.yaml`. Your own are typed `parameters`, wired with `{ param: <id> }` into a gate's `skipWhen`, a check's `mode` and `enabled`, a review's `mode` and `when`, `session.start` and `pr.mode`.
7. **Supervised or background.** `runs: supervised` (the default) shows every run in the App and waits at the gates. `runs: background` is for work an agent handles without the person, such as a round that repeats: no gate asks, nothing is published, no page is drawn, and the App lists it only under the factory's Runs. Use `surface: stage`, `checks` and `reviews` there and leave gates out. Work the person wants to see or approve stays supervised. With an `automations/<name>/automation.md` a schedule or a GitHub event starts it as a round, with stages of `surface: stage` and `checks` only: give each stage a `work` command that prints what is open, say under `triggers.prPolicy` what it may do by itself, and name under `triggers.commands` whatever else it needs, because its agent has no network and no sign-ins.
   One `automation.md` holds any number of triggers: `provider: schedule` with `schedule: { name: friday, cron: "0 15 * * 5" }` (a name once there are several) or `@hourly`, `@daily`, `@weekly`, `@monthly`, read in the factory's `x-qualitylayer.timezone` (else UTC), and `provider: github` with `issue.labeled` (`filter: { labels: [...] }`), `pull_request.checks_failed` or `push` (`filter: { branches: [...] }`). Name the GitHub logins that may start it in the file's `x-qualitylayer.from`; without it only the person signed in to `gh` does.
8. **The running product.** Where a review should use the running product, declare it once: `environment: { copy: [.env], parts: { api: { run, ready: "http://127.0.0.1:{port}/health" } }, signIn: { run, open } }`, and put `needs: environment` on the review or its stage. Look up how the project starts and which part serves every task (`shared: true` with its `port`); every other part takes `{port}`, never a fixed one. Try it in a task with `qualitylayer environment up`.
9. **Check.** `qualitylayer factory validate <ref>` (0 errors; a typing mistake gets the word you probably meant).
10. **Change one that is in use** in a draft: `factory draft begin <ref>`, edit the files it names, `factory validate <ref> --draft`, then `factory plan <ref>`. Show the person every line under `looser`: an approval or a review that goes takes their words at `factory draft save <ref>`. Running tasks keep the version they started with.
11. **Building blocks** of your own: `qualitylayer component preview ql/skill/component-authoring`; all of them: `component list`.
12. Never write credentials, personal memory records, Bypass flags, or automatic push or merge commands into shared files. `pr.merge` stays `never` unless the person merges their own pull request on request.
