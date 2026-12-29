// Command table → handler. cli/ only parses and formats; every decision
// lives in core/. Gated commands pass the licence check first.

import "./cli/color-environment.ts"
import { isDevBuild } from "#workflow"
import { agentHostCmd } from "./cli/commands/agent-host.ts"
import { agentRunsCmd } from "./cli/commands/agent-runs.ts"
import { agentsCmd } from "./cli/commands/agents.ts"
import { appCmd } from "./cli/commands/app.ts"
import { artifactCmd } from "./cli/commands/artifact.ts"
import { automationsCmd } from "./cli/commands/automations.ts"
import { boardCmd } from "./cli/commands/board.ts"
import { branchCmd } from "./cli/commands/branch.ts"
import { briefCmd } from "./cli/commands/brief.ts"
import { buildCmd } from "./cli/commands/build.ts"
import { chatCmd } from "./cli/commands/chat.ts"
import { checkCmd } from "./cli/commands/check.ts"
import { serveCmd } from "./cli/commands/cockpit.ts"
import { componentCmd } from "./cli/commands/component.ts"
import { designCmd } from "./cli/commands/design.ts"
import { DONE_USAGE, doneCmd } from "./cli/commands/done.ts"
import { evidenceCmd } from "./cli/commands/evidence.ts"
import { factoryCmd } from "./cli/commands/factory.ts"
import { feedbackCmd } from "./cli/commands/feedback.ts"
import { gateCmd } from "./cli/commands/gate.ts"
import { heavyCmd } from "./cli/commands/heavy.ts"
import { helperCmd } from "./cli/commands/helper.ts"
import { inboxCmd } from "./cli/commands/inbox.ts"
import { installCmd, uninstallCmd, updateCmd } from "./cli/commands/install.ts"
import { instructionsCmd } from "./cli/commands/instructions.ts"
import { licenceCmd } from "./cli/commands/licence.ts"
import { limitCmd } from "./cli/commands/limit.ts"
import { cardCmd, doctorCmd, showCmd } from "./cli/commands/lookup.ts"
import { machinesCmd } from "./cli/commands/machines.ts"
import { memoryCmd } from "./cli/commands/memory.ts"
import { needCmd } from "./cli/commands/need.ts"
import { nextCmd } from "./cli/commands/next.ts"
import { notificationsCmd } from "./cli/commands/notifications.ts"
import { openSharedCmd } from "./cli/commands/open-shared.ts"
import { planCmd } from "./cli/commands/plan.ts"
import { prCmd } from "./cli/commands/pr.ts"
import { progressCmd } from "./cli/commands/progress.ts"
import { projectsCmd } from "./cli/commands/projects.ts"
import { qualityCheckUsage, qualityCmd, qualityScanUsage } from "./cli/commands/quality.ts"
import { questionCmd } from "./cli/commands/question.ts"
import { readCmd } from "./cli/commands/read.ts"
import { resetCmd } from "./cli/commands/reset.ts"
import { retentionCmd } from "./cli/commands/retention.ts"
import { reviewCmd } from "./cli/commands/review.ts"
import { sessionsCmd } from "./cli/commands/sessions.ts"
import { settingsCmd } from "./cli/commands/settings.ts"
import { shareCmd } from "./cli/commands/share-account.ts"
import { shipCmd } from "./cli/commands/ship.ts"
import { statusCmd } from "./cli/commands/status.ts"
import { commentsCmd, taskCmd } from "./cli/commands/task.ts"
import { START_USAGE } from "./cli/commands/task-start-args.ts"
import { findCmd, tasksCmd } from "./cli/commands/tasks.ts"
import { usageCmd } from "./cli/commands/usage.ts"
import { validateCmd } from "./cli/commands/validate.ts"
import { attestCmd, verdictCmd } from "./cli/commands/verdict.ts"
import { verifyOrExportCmd } from "./cli/commands/verify.ts"
import { checkCommandAccess } from "./cli/licence-gate.ts"
import { emit } from "./cli/output.ts"
import { wakeServerToSend } from "./core/automations/queue.ts"
import { FLOW_STEPS } from "./core/flow.ts"
import { needThenDo, takeSetNeeds } from "./core/need/need.ts"
import { ownValue } from "./core/own-value.ts"
import { resolveRepo } from "./core/paths.ts"
import { hideChildWindows } from "./core/platform.ts"
import { keepAlive, resolveTask } from "./core/task/store.ts"
import { VERSION } from "./core/version.ts"
import { type Ctx, err, memoryFailure, type Result, realCtx, withoutRepositoryGit } from "./ctx.ts"
import { closeHome } from "./ctx-real-fs.ts"
import {
  applyPostCommandEffects,
  parseInvocation,
  resolveWorkflowEffects,
  runSpecialCommand,
} from "./main-dispatch.ts"
import { cachingGit } from "./server/git-cache.ts"
import { leadInstructions } from "./workflow/notice.ts"

export { VERSION }

/** What a person sees first; the full list is written mostly for agents. */
const FIRST_COMMANDS = [
  ["app", "open the App"],
  ['task start "<idea>"', "start a task"],
  ["tasks", "see your tasks"],
  ["doctor", "check that all is well"],
  ["licence status", "see your licence"],
] as const
const START_PAGE = [
  "Start here",
  ...FIRST_COMMANDS.map(([command, does]) => `  qualitylayer ${command.padEnd(21)}${does}`),
  "",
  "All commands, also the agents' ones: qualitylayer help all",
].join("\n")

const USAGE = `qualitylayer — ${FLOW_STEPS.map((step) => step.label).join(" → ")}: the planning-first harness for any coding agent

workflow (ask your agent to plan or implement using QualityLayer or QL); \`next\` reads, every change is a verb:
  qualitylayer next   (where the task is, what is open, who is waited for, and the moves open now; reads only, changes nothing)
  qualitylayer brief [plan | implement | verify]   (the step's text and payload, once per session; may start the step's helpers)
  ${START_USAGE.replace(/^usage: /, "")}   (a task at Plan, or a Chat with --type chat; from a script with no agent session the reply is {task, id, title, step, planning} and the task waits on Home, --plan also asks the local server to start the planning agent; --from reads a GitHub or GitLab issue or pull request with your own gh or glab, its text becomes the request and the task keeps the link, and a Jira or Confluence link goes to the agent to read with its own tools; --from-plan keeps the person's own plan as given; --design keeps a page someone shared as the task's artifact and builds from it, with the person's words or without any; --gates sets this task's approvals instead of Settings, and verify-only or autonomous skips the Plan approval; --factory runs the task on another factory (qualitylayer factory list) and --param <key>=<value> sets one of its parameters for this task)
  qualitylayer plan draft   (validates the Plan and starts its review; every error names its fix)
  qualitylayer gate open plan | final · gate open final --via github [--asked "<the person's words>"] · gate wait [--wait-seconds <n>] · gate decide changes "<remark>"   (--via github also pushes the task's branch for the final review and opens GitHub's prefilled compare page, where the person creates the pull request; an approving review there by someone else with write access settles the gate when QualityLayer reads it, once no such reviewer still asks for changes; comments stay on the pull request; gate wait blocks event-driven in outside-App sessions until the person approves, requests changes, or comments)
  qualitylayer gate decide approve --asked "<their exact words>"   (their approval given in this chat, in any words and language: a message of theirs since the gate opened, or a part of it)
  qualitylayer comments list | take | resolve <id…> | all [--answer "<one line on what changed>"] [--changed]   (the person's comments on the task's pages: take hands over the new ones, resolve answers them)
  qualitylayer plan amend --by agent|user --note "<what changed and why>" [--for T<n>] [--because "<why it is needed>"] [--asked "<their exact words>"]   (a visible change to the approved Plan; --by user takes the person's words from this chat or the App as --asked; a card is the build's own and is edited, never amended)
  qualitylayer plan export --out <folder>   (writes the Plan, its supporting files and assets/ with relative links for reading outside QualityLayer; lists every asset it could not capture)
  qualitylayer plan export --format html|pdf|markdown [--out <file>] · verify export --format html|pdf|markdown [--out <file>]   (the App's Export of the Plan or the Review as one file; Markdown comes as a .zip with its pictures)
  qualitylayer build start [--task <task>]   (this session takes the approved Plan's build and gets Implement's text and the cards' template; without a task it builds the one approved Plan, or lists those that wait)
  qualitylayer build start --agent <id> | --fresh [--task <task>] [--model <id>] [--effort <level>] [--workers <model>] [--branch <name> | --worktree[=<name>]] [--attach <file>]...   (the App's Start the build: a session of its own takes the approved Plan's build, on the agent you name or the task's Builder)
  qualitylayer build schedule [<task>] --at <ISO time> [--agent <id>] [--model <id>] [--effort <level>] [--workers <model>] [--branch <name> | --worktree[=<name>]] · build schedules · build reschedule <task> --at <ISO time> · build start-now <task> · build unschedule <task>   (the same start, later; it starts while QualityLayer runs on this computer; changing or replacing a saved schedule takes --asked "<the person's words>")
  qualitylayer progress "<line>" [--for T<n>] [--agent <id>]   (one line on what is being done; progress done --agent <id> says a helper is over)
  qualitylayer check slice <n> | task T<n> [--repo <approved checkout>] | step A<n> [-- <command>] | all [--background] | all --base   (runs the commands the Plan approved and records them; step A<n> runs a Done means step on the built tree; --base runs the project checks on the task's base commit, to show a red check was red before the task)
  ${DONE_USAGE}   (the build is finished: runs the project's checks, the scans and code health on the code as it stands, says what is missing, hands out the reviewers that are due, and opens the person's review when nothing is; repeats only what is older than the code. --leave records why something open cannot be fixed)
  qualitylayer build done [--defer "<why>"]   (the build is ready: Verify starts; refused with each missing card or Done means step and its move; --defer takes what is open to Verify)
  qualitylayer verify [--base <rev>] [--security] [--no-security] [--no-qlty] [--no-formal] [--no-checks]   (deterministic 0-token verification over git diff <base>...HEAD + working tree + untracked files: checks, optional diff-scoped security, Qlty, optional tla-ts/Sonar)
  qualitylayer verify judge | recheck | fix | keep-red "<why>" [--check "<command>"]   (hand out the fresh reviewer and read its verdicts · a fresh reviewer rechecks what failed and the lines the fix changed · what is left to fix · record why a red project check cannot be fixed: the person's review opens and shows it red with the reason)
  qualitylayer factory list [--scope all|builtin|repo] | show [ref] | defaults get|set <key>=<value>...|reset [--project <path>] | default-for <global|project> <ref|default> | runs [ref] [--all-repos] | init <name> [--template <blueprint>] [--extends | --mode overlay|custom|eject] [--force] | validate [id|path] | schema [name] | inspect <id> | copy <ref> [--as <name>] | eject <id> | complete --attempt <id> | check-ignore [id] [--apply] | migrate [--status|--rollback|--dry-run]   (factories: the App's controls, discovery, validation, scaffolding and migration)
  qualitylayer factory triggers [<ref>] | triggers on <ref> <id> --asked "<the person's words>" | triggers off <ref> <id> | triggers try <ref> <id> [--event <file>] · factory draft show|save|discard <ref>   (what a factory does by itself on this computer, its switch, a dry run of it, and the draft that waits in the App)
  qualitylayer factory retry [<task>] [--back] --asked "<the person's words>"   (a stage that used up its fix rounds goes on; gate decide settles a stage's own approval)
  qualitylayer component list [--kind <kind>] | schema [name] | init <name> --kind <kind> [--tier 1|2] | validate [path|ref] | preview <path|ref> | use <ref> --factory <id> | eject <ql-ref> | sync [--apply]   (QL Component Protocol v1.0.0 open components catalog, preview and CST wiring)
  qualitylayer inbox [list | show [slug] | comment [slug] --text "<words>" | resolve [slug] <id…> --answer "<words>" | approve [slug] [--asked "<the person's words>"] | changes [slug] --remark "<words>"]   (task files, comments and gate decisions. Only a person approves.)
  qualitylayer ship   (after the final approval: the landing steps; asked again while the pull request is open, its triage)
  qualitylayer ship status   (what Create pull request would commit, push and open, or the pull request and how far it is; reads only)
  qualitylayer ship create [--draft | --ready] [--base <branch>] [--branch <new branch>] [--title "<title>"] [--body-file <file>] [--message-file <file>] [--reviewers <a,b>] --asked "<the person's words>"   (commits exactly the approved files, pushes their branch and opens the pull request, as Create pull request in the App does; a factory that waits for it goes on)
  qualitylayer ship create --opened <address> --asked "<the person's words>"   (the pull request was opened on its host, by hand or with another tool: the task keeps its address)
  qualitylayer review candidates [<task>] · review choose <head> [--checkout <folder>] [--shared] --asked "<the person's words>"   (the commit to review when Verify lost track of the build; --shared once the person agrees to review a checkout that holds other work too)
  qualitylayer review ask [--file <path>] · review findings · review finding <id> --adopt | --dismiss "<reason>" --asked "<the person's words>"   (one more reviewer on the change; the findings on its lines; while the final review waits, take one up as the person's change request or dismiss it with a reason, kept as a lesson)
  qualitylayer ship skip --asked "<the person's words>"   (at a factory's publish step: go on without a pull request)
  qualitylayer task handback "<reason>" --prompt "<prompt>"   (for an active task, available during Plan)
  qualitylayer task abandon
  qualitylayer show <topic>   (a page drawn for the person about a topic, at any stage)
  qualitylayer chat plan save --file <markdown> | --text <markdown>
  qualitylayer chat build [--file <outline-markdown> | --stop <slice>]
  qualitylayer chat check [--slice <n>] | review [--done --id <id> --report <file>] | promote --type feature|bugfix [--from-saved-plan]
  qualitylayer chat rename "<title>"   (gives the Chat a short title after the first reply)
  qualitylayer branch new [name]   (start the build on a new branch: creates it and switches to it, ql/<the task's name> or the name you give; only when you run it)
  qualitylayer pr watch [--wait <seconds>] [--limit <seconds>] [--again]   (after the pull request is open: wait for its checks and answer green, failing with the failed logs, conflict, no-checks, pending or gave-up after three fix attempts)
  qualitylayer pr read   (the comments on the pull request outside its review threads, quoted; those by people who cannot write to the repository are held for the person and only counted)
  qualitylayer pr hand <id> --asked "<the person's words>"   (a review thread or comment by someone who cannot write to the repository is held from the agent until the person hands it over by the id they name)
  qualitylayer pr leave --asked "<the person's words>" · pr merged --asked "<the person's words>"   (stop asking about what waits on the open pull request now · the change was merged where Git and GitHub do not show it)
  qualitylayer verdict <assignment> <item> pass|fail|missing|user|note "<text>" [--evidence <file>] [--run <id> --mode scripted|real-session] [--share <n>]   (an agent that checks records one result as it finishes it)
  qualitylayer verdict finish <assignment> [--judge "<label>"] [--share <n>]   (writes and validates the canonical Verify iteration or share block from recorded verdicts under a lock)
  qualitylayer verdict run <assignment> [--name <file>] [--timeout <seconds>] -- <program> [args…]   (a judge runs one project command in its own tree with its environment and keeps the output under evidence/; one program, no shell script, started in the repository root, so a subfolder project names its folder: bun run --cwd <folder> test <file>)
  qualitylayer attest <item> "<what the person said>" [--evidence <file>]   (record what the person confirmed, outside the build log)
  qualitylayer card T<n>   (one task card and the contracts it names, read-only)
  qualitylayer helper result <helper-id> [--file <path>]   (keep a helper's report under the task, at once: a research helper's in research/; without --file it is read from standard input)
  qualitylayer question ask '<json>'   (ask the person in the App: in the Plan it waits for the answer (answered, unsure, more, cancelled or waiting); in Implement and Verify it is asked once and holds nothing)
  qualitylayer question ask --batch --file <json file, - for stdin>   (several questions at once; it returns right away in every step, and its reply says how the answers reach you; e.g. {"id":"b1","questions":[{"id":"q1","question":"Which?","choices":[{"label":"A"},{"label":"B"}],"points":[]}]}; give each question 2 to 6 choices. Each choice has a label, optional detail, and up to 3 facts, each at most 200 characters)
  qualitylayer question poll [--batch <id>] [--wait [--wait-seconds <n>]]   (read saved batch answers and clarifications; with --wait, blocks event-driven until the batch is answered or a clarification arrives)
  qualitylayer question link <id> --points 1,3   (set the Done means points an answer settles, once Done means are written)
  qualitylayer question progress "<line>" | question show '<json>' | question show <id> (the open question as stored: recommended, why, since) | question answered "<what the person said in this chat>"
  qualitylayer need "<what. why>" --for T<n> [--kind secret|login|account|service|permission] [--check <ENV_VAR or file>] [--step "<text>"]   (the build needs something only the person can do; nothing stops; --kind defaults to secret, one active need per card)
  qualitylayer need resolved T<n> · need reopen T<n> "<why>"   (say whether you found what the person gave)
  qualitylayer limit add [--for T<n>] "<the limit>" · limit list   (a limit the build or its reviews could not remove: Implement records it as a known limit and follow-up; nothing stops)
  qualitylayer instructions [list] · instructions add <step> "<line>" · instructions done|skip <step> <n> --note|--reason "<sentence>"   (step checks: a "- [ ]" line under a step heading of your instructions; the agent does it or skips it with a reason, and Verify shows which)
  qualitylayer heavy hold --reason "<why>" [--until <HH:MM>] [--holder <name>] [--lease <id>] · heavy release --lease <id> · heavy status [--json]   (optional: say that this session runs a long measurement, for people and other heavy holders; check all and next never wait on it)
  qualitylayer task set answers=app|terminal approvals=app|terminal type=feature|bug|bugfix ui=true|false profile=small|full title=<short name>
  qualitylayer task override +security|-security|+second-opinion|-second-opinion|+second-opinion:plan|-second-opinion:plan|+second-opinion:change|-second-opinion:change|+small|-small
  qualitylayer task archive <task> [--asked "<their exact words>"] · task restore <task>   (keep stage and evidence; archiving inside an agent requires the person's explicit words)
  qualitylayer task delete <task> --confirm <task> [--asked "<their exact words>"]   (an archived task for good, with its documents and state; branch and commits stay)
  qualitylayer task rename <task> "<title>"   (at any step; its name in commands, folder and branch stay)
  qualitylayer task jira-sync [<task>] [--url <issue link>] [--asked "<their words>"]   (the task's summary for its Jira issue: posted when your own Jira command line is set up, else handed back to post with your Jira tools)
  qualitylayer task wake [<task>]   (deliver what the person decided to the task's session that has not heard it, or resume it; the App's Wake agent)
  qualitylayer task takeover [<task>] [--force]   (transfer an open task's session ownership to this session; reaps dead hosts and refuses another live managed run unless --force)
  qualitylayer task friction "<what happened>" [--kind environment|harness]   (log a non-blocking environment or harness snag during unattended work without stopping the task)
  qualitylayer artifact guide [authoring|review]   (local artifact prompts; no task or repository needed)
  qualitylayer artifact adopt <draft> --into <lasting> --if-match <adoption_revision> --target-revision <library_revision> [--project]   (records the standalone draft revision implemented in the canonical artifact; preserves both sources)
  qualitylayer artifact new <name> [--purpose "<one line>"] [--task <slug>] [--project] [--wire] [--folder] [--on <artifact>[/<page>[,<page>…]]]   (a page you draw for the person: the artifacts/ of the task this session is bound to or --task names, or docs/artifacts/ when the session has no task; --wire writes a wireframe, two layouts side by side when the name ends in -options; --folder starts a multi-file artifact; --on drafts on a lasting artifact of the project)
  qualitylayer artifact show <name> [--task <slug>] [--page <page>] [--changed "<what changed>"] [--open]   (mark the latest under Artifacts; --open brings its selected page to the front)
  qualitylayer artifact open <name> [--project] [--task <slug>] [--page <page>] [--query <parameters>] [--section <id-or-label>] [--browser] [--no-open]   (open the exact page in QualityLayer or the browser; report unresolved sections)
  qualitylayer artifact keep <name> [--to <name>] [--pages <page>[,<page>…]] [--only-here] [--title "<title>"] [--purpose "<one line>"] [--link <Claude Design URL>]   (a draft becomes a lasting artifact of the project, or stays only on this computer)
  qualitylayer artifact library inspect|rename|copy|archive|restore|delete <name> [--title <title>] [--to <copy-name>] [--to-project <id>] [--if-match <revision>] [--confirm-in-use]   (guarded Library management; source files and identity are preserved)
  qualitylayer artifact list   (list also shows the project's lasting artifacts)
  qualitylayer artifact list [--task <slug>] [--lasting] [--name <name or title>] [--compact]   (a focused list with consistent scope and file fields; a lasting artifact's marker is the path a Plan marker names)
  qualitylayer artifact list --all [--name <name or title>] · artifact list --deleted [--all]   (every project's artifacts; Recently deleted, with the command that restores each)
  qualitylayer artifact inspect <name> [--page <page>] [--revision <id>] · artifact pull <name> --out <html> [--page <page>] [--revision <id>]   (the page's source; --revision reads an earlier version from artifact history without restoring it)
  qualitylayer artifact export <name> --format html|pdf|png|markdown [--page <page> | --all-pages] [--section <id>] [--state <name>] [--out <file>]   (the App's Export as a file; Markdown comes as a .zip with its pictures, several PNG pages too)
  qualitylayer artifact share <name> [--project] [--password | --password-stdin] [--days <1-365> | --no-end] [--anyway] · plan share | verify share [the same options]   (makes a link anyone can open, stored by ShipStatic; --password makes one up and prints it; it ends after about three days, or with the person's ShipStatic key after 7, --days or never; only when the person asked for it; what looks like a key stops it until --anyway)
  qualitylayer share key [--stdin | test | remove]   (the person's own ShipStatic key, optional: with it links can be deleted and work as long as they choose; it asks for the key without showing it, or says whether there is one)
  qualitylayer share links [<words>] [--show all|tidy|open|locked|none|week] [--page <n>]   (every link this computer made that still works, over all projects; tidy: open to anyone without an end)
  qualitylayer share delete <address>...   (deletes links this computer made with the key, one after the other, and looks whether they still open; only when the person asked for it)
  qualitylayer open-shared <link|file.html> [--project <project or folder>] [--as plan|page] [--new-version | --copy] [--password-stdin]   (opens what someone shared: a Plan starts a new task at Plan, unapproved; anything else becomes an artifact Git does not see; where the person has a choice it asks and writes nothing)
  qualitylayer artifact comments <name> [--page <page>] [--resolved] · artifact comments <name> resolve <id…|all> | reopen|reply <id> --asked "<the person's words>"   (the comments on a task's artifact)
  qualitylayer artifact canvas <name> [--page <page>] [--project] [--operation <json>] [--json]   (read a page's variations, make one, edit it, or make it the page: artifact canvas --help)
  qualitylayer artifact canvas <name> --use-in-plan --frame <view> [--state <name>] [--theme light|dark]   (Use in Plan: saves the view as a fixed selection and replies with the reference a Plan names it by)
  qualitylayer artifact check <name> [--task <slug>] [--page <page>]
  qualitylayer artifact tokens <name> [--project] [--page <page>] [--refresh --if-match <revision>]   (design tokens that differ from the design file; --refresh rewrites exactly those values in a task or project draft)
  qualitylayer artifact review <name> [--page <page>] [--request "<what was asked for>"] · artifact review <name> [--page <page>] --done --report <file>   (when Factories › Standard › Design review is on: a fresh check of a finished design, for you to hand to a fresh subagent before you tell the person it is ready; --done records its report)
  qualitylayer artifact shot <name> [--page <page>] [--query <parameters>] [--width <px>] [--theme light|dark] [--matrix] [--section <label>] [--frame <canvas view> | --revision <id>] [--views] [--out <file>]   (a picture of it, to look at your own work; --views shows every side of a switch; --matrix draws its width and 390 px, or a second desktop width on a ql:surface desktop page, light and dark)
  qualitylayer evidence shot <name> --url <local address> [--point <n>] [--width <px>] [--height <px>] [--theme light|dark] [--wait-for <selector>] [--click <selector>]... [--crop <selector>]   (a picture of the running product; --point says which Done means sentence it shows; --click opens a dialog or state first, in order, and --wait-for then waits for what it opened)
  qualitylayer evidence add --point <n> -- <command>   (QualityLayer runs the command and keeps its result as the proof of that Done means sentence)
  qualitylayer evidence add <file> [--point <n>] [--screen <name> [--theme light|dark]]   (keep a picture or a terminal output of your own; a task keeps its 3 latest runs, named with --run, and the run that passed)
  qualitylayer validate <document>${isDevBuild ? "\n  qualitylayer show <phase>   (a development build prints a phase's text)" : ""}
  qualitylayer guide   (the skill's rules as text, for a goal that names QualityLayer)

app (the QualityLayer App, next to this command line):
  qualitylayer agents list|check [all|claude-code|antigravity|codex|pi|oh-my-pi|opencode|cursor|grok|copilot]   (cached status or explicit executable/version checks; no model request)
  qualitylayer agents repair <claude-code|antigravity|codex|pi|oh-my-pi|opencode|cursor|grok|copilot>   (put back QualityLayer's skills and hooks in one agent; yours stay)
  qualitylayer app [<task> | task/<id>[/<doc>]] · app pair · app ensure · app stop · app link <doc> ["<heading>"]
  qualitylayer sessions list [--all]   (the agent sessions on this computer: agent, model, state and what each works on; --all adds the stopped ones that can resume)
  qualitylayer sessions stop <id> | --idle · sessions resume <id> · sessions set <id> [--model <id>] [--effort <level>] --asked "<the person's words>"   (only on the person's word, quoted from this chat; conversations are kept, and a change of model or effort waits for the turn to end)
  qualitylayer sessions send <id> --asked "<the person's words>"   (types whole sentences the person wrote in this chat into another session, letter for letter; a busy one gets them when its turn ends)
  qualitylayer app status   (the port the server listens on, and whether it had to take another) · app restart   (start it again, e.g. after settings set cockpit.port <port>; QUALITYLAYER_PORT=<port> sets the port for one start)
  qualitylayer serve [--port <n>]   (the App's server, as the App starts it)

local code health:
  qualitylayer quality setup | status | on | off   (managed Qlty installation and this project's automatic checks)
  ${qualityCheckUsage}   (review structure findings from working source; advisory by default)
  ${qualityScanUsage}   (scan changed or named files for security findings)
  qualitylayer quality metrics | lint [paths...] [--all]   (function metrics or the project's enabled Qlty linters)
  qualitylayer quality acknowledge <finding-id> --reason "<specific review reason>"   (retain a source-bound reviewed disposition)
  qualitylayer quality prune [--keep <n>]   (remove stored quality data for gone worktrees, or trim oldest inactive checkouts to n)

lookup and repair:
  qualitylayer read <document | artifact <name>> [--page <page>] [--width <columns>] [--lead]   (documents and artifacts as terminal text; supporting files by relative path; --lead prints the page the person decides on, or without one the document's opening)
  qualitylayer read <document | step> --structure [--json]   (the sections of one file, or of both files of a step: required or not, who writes it, its lines)
  qualitylayer settings get [<key>] · settings set <key> <value> [--asked "<the person's words>"]   (read or change config.json; fewer permission prompts, who may type and the programs QualityLayer starts take the person's words, which name the setting and the value;keys may use dotted paths, e.g. settings set models.codex.design gpt-6.3-astra or settings set secondOpinion.reviewers.claude-code.agent codex; a list takes commas; settings set herdr on|off places or removes the Herdr Desktop panel at once)
  qualitylayer automations add --url <url> | --command "<command>" [--events <names>] [--projects <names or ids>] · automations list · automations events   (send the task's events to a URL as signed JSON, or run a command once with the event as JSON on its input; --events and --projects limit it, all by default; list shows each automation with its last delivery and a URL's secret masked; events names the ten)
  qualitylayer automations set <id> [--url <url> | --command "<command>"] [--events <names>] [--projects <names or ids>] [--on | --off] · automations remove <id> · automations test <id> · automations log [<id>] · automations secret <id>   (change, remove or switch off one, which drops what waits for it; test sends a sample event now and prints the result; log lists the tries, newest first; secret shows a URL's signing secret)
  qualitylayer usage [--period 7d|30d|month] · usage limits [--refresh]   (tokens, sessions and cost by agent · how much of each plan is used and when it resets, with the builds stopped there)
  qualitylayer usage resume cancel <task> --asked "<the person's words>"   (a build stopped at a plan limit is not told to go on after the reset)
  qualitylayer usage import cursor <file.csv> --from <ISO time> --to <ISO time> [--account <local label>]   (import Cursor provider usage locally; no sign-in or upload)
  qualitylayer memory overview | projects | list [--sources changed] | search <text> | context <text> | read <id> [--around 1..3]
  qualitylayer memory store --title <text> --content <text> [--file <path>]… [--rests-on <task, decision n>] [--replaces <id>]
  qualitylayer memory confirm|retire|restore <id> [--reason <text>] | pin|unpin <id> | pause|resume | import-pilot <file>…
  qualitylayer memory share on|off | export | import | conflicts
  qualitylayer memory move --from <project> --to <project>   (moves every lesson of a project whose folder is gone, listed under removed by memory projects, to a current project; ids and history stay)
  qualitylayer memory reconcile <id> --revision <n> --candidate local|<fingerprint>
  qualitylayer memory mcp   (four Memory tools over MCP on stdin and stdout)
  qualitylayer find "<text>" [--all] · tasks [--status <s>] [--since 30d] [--all]   (an open task's status is what it waits for, as on Home; archived tasks only with --all)
  qualitylayer doctor [--repair]
  qualitylayer tasks --cost [--since <period>]   (each task of the last 30 days, or of the period, newest first, with its step and cost: {usd, active_ms, tokens}; usd is null where QualityLayer cannot price the task. It reads for at most 20 seconds: tasks not reached have cost null, the reply says complete false and how many are pending, and asking again continues)
  qualitylayer projects list | add <folder> [--init] | rename <project> "<name>" | hide|show <project>   (the repositories the App lists, with their ids; --init makes an empty folder a Git repository)
  qualitylayer notifications list | clear [--project <id>] [--agent <id>]   (what the App's bell shows; clear removes the settled ones)
  qualitylayer retention status   (how much disk QualityLayer uses; reads only)
  qualitylayer retention sweep [--json] [--now <ISO date>]   (keeps the home inside its limits: old cost months become totals, stale leftovers go; the server and the prompt hook run it by themselves)
  qualitylayer reset --first-start · reset --restore <folder>   (start the App as on its first day, keeping the licence; the moved files wait in a dated folder for the restore)

installation:
  qualitylayer install · update [--version <v>] · update --check · uninstall [--purge | --keep-data]
  qualitylayer hook prompt   (Claude Code's and Codex's prompt hook: records "approve" typed in the session that asked for it; the installer sets it)
  qualitylayer hook activity   (their PostToolUse hook: every tool call keeps the task's session alive; the installer sets it)
  qualitylayer hook approve --agent <agent>   (their PermissionRequest hook: while the Conversation view shows the session, the prompt is answered there; otherwise it prints nothing and the agent asks as usual; the installer sets it)
  qualitylayer hook live   (their other hooks: a tool call starts, an agent starts or stops, a turn or session ends, a permission prompt; for the App's live status)
  qualitylayer status --json   (the open task for the Claude Code mod: step, approval, build, quality check)
licence, machines, ideas and reports:
  qualitylayer licence status | activate <key> | refresh | deactivate | portal
  qualitylayer machines list | add <user@host> [--password-stdin] | add --container <name> | containers | snippet | nearby | status | pair | retry | trust | rename | update | sessions | remove <name> [--release] [--keep-key]   (other computers and dev containers, paired over ssh as the App's Add machine does)
  qualitylayer board list | show <id> | capture --text <feedback> | create --title <idea> [--factory <ref>] | assign <id> [--machine <id>] [--folder <path>] | targets | start <id> | help  (project ideas, evidence and agent planning)
  qualitylayer feedback "<description>" --title "<title>" [--idea]   (the address of a prefilled GitHub issue with this machine's App and system details; you submit it on GitHub)

options: --json (machine-readable envelope) · --task <slug> (when several tasks are open)
`

/** The usage lines that name `command`, or the whole usage when none does. */
function usageOf(command: string): string {
  const named = new RegExp(`(?:qualitylayer|·) ${command.replace(/[^a-z-]/g, "")}\\b`)
  const lines = USAGE.split("\n").filter(
    (line) => line.startsWith("  qualitylayer ") && named.test(line),
  )
  return lines.length > 0 ? `usage:\n${lines.join("\n")}` : USAGE
}

type Handler = (ctx: Ctx, args: string[]) => Promise<Result<unknown>>

export const commands: Record<string, Handler> = {
  read: readCmd,
  settings: settingsCmd,
  sessions: sessionsCmd,
  automations: automationsCmd,
  usage: usageCmd,
  agents: agentsCmd,
  next: nextCmd,
  brief: briefCmd,
  build: buildCmd,
  done: doneCmd,
  verify: verifyOrExportCmd,
  factory: factoryCmd,
  component: componentCmd,
  inbox: inboxCmd,
  ship: shipCmd,
  memory: memoryCmd,
  gate: gateCmd,
  plan: planCmd,
  comments: commentsCmd,
  task: taskCmd,
  artifact: artifactCmd,
  "open-shared": openSharedCmd,
  share: shareCmd,
  board: boardCmd,
  design: designCmd,
  evidence: evidenceCmd,
  validate: validateCmd,
  // A topic's page at any stage; a development build also prints a phase by its name.
  show: showCmd,
  find: findCmd,
  card: cardCmd,
  check: checkCmd,
  chat: chatCmd,
  quality: qualityCmd,
  branch: branchCmd,
  pr: prCmd,
  verdict: verdictCmd,
  attest: attestCmd,
  progress: progressCmd,
  helper: helperCmd,
  review: reviewCmd,
  question: questionCmd,
  need: needCmd,
  limit: limitCmd,
  instructions: instructionsCmd,
  heavy: heavyCmd,
  tasks: tasksCmd,
  doctor: doctorCmd,
  status: statusCmd,
  serve: serveCmd,
  app: appCmd,
  "agent-host": agentHostCmd,
  "agent-runs": agentRunsCmd,
  retention: retentionCmd,
  reset: resetCmd,
  licence: licenceCmd,
  license: licenceCmd,
  machines: machinesCmd,
  projects: projectsCmd,
  notifications: notificationsCmd,
  feedback: feedbackCmd,
  install: installCmd,
  update: updateCmd,
  uninstall: uninstallCmd,
}

// A command that works on a task tells it that its session is alive; they keep the state they find.
// `next` only reads: it is no sign of life and writes nothing.
const KEEPS_ALIVE = new Set([
  "chat",
  "evidence",
  "question",
  "progress",
  "helper",
  "brief",
  "build",
  "done",
  "ship",
  "comments",
  "check",
  "pr",
  "verdict",
  "verify",
  "attest",
  "plan",
  "artifact",
  "validate",
  "gate",
  "need",
  "limit",
  "instructions",
])
/**
 * A review task's brief joins its session to the task, as `brief` does for a step, so the agent's hooks
 * report its turns to Home. Its other `review` verbs stay a sign of life only: Verify's helpers run them too.
 */
const keepsAlive = (command: string, rest: string[]): boolean =>
  KEEPS_ALIVE.has(command) || (command === "review" && rest[0] === "brief")
// With `--task`, these ask about, answer, wait on or read the task they name: a coordinating session
// that runs them stays its own, while a command that does the task's work joins it.
const VISITS = new Set(["question", "need", "comments", "validate"])
// The workflow commands that are a sign of life besides those: the band's own `status` never is.
const SIGNS_OF_LIFE = new Set(["review"])
// The commands that change a task's state: after each, the task's documents are brought up to
// date (core/pages/refresh.ts). `validate` and `next` are not: they read what is on disk.
const REFRESHES = new Set([
  "evidence",
  "build",
  "done",
  "ship",
  "gate",
  "plan",
  "comments",
  "task",
  "question",
  "check",
  "branch",
  "verdict",
  "verify",
  "attest",
  "artifact",
  "review",
  "need",
  "limit",
])
/** The needs the person set since the agent last heard, told once with what to do. */
async function withSetNeeds(ctx: Ctx, result: Result<unknown>): Promise<Result<unknown>> {
  if (!result.ok || typeof result.data !== "object" || result.data === null) return result
  try {
    const repo = await resolveRepo(ctx)
    const task = repo.ok ? await resolveTask(ctx, repo.data) : null
    const set = task === null ? [] : await takeSetNeeds(ctx, task)
    if (set.length === 0) return result
    const lines = set.map(
      (need) =>
        `**The person set what ${need.for} needs**${need.set?.note ? ` ("${need.set.note}")` : ""}. ${needThenDo(need)}`,
    )
    const data = result.data as Record<string, unknown>
    return {
      ok: true,
      data: {
        ...data,
        needs_set: set.map((n) => ({ for: n.for, note: n.set?.note ?? "", check: n.check })),
        instructions:
          typeof data.instructions === "string"
            ? leadInstructions(data.instructions, lines.join("\n"))
            : lines.join("\n"),
      },
    }
  } catch {
    return result
  }
}

async function runRegisteredCommand(
  ctx: Ctx,
  command: string,
  rest: string[],
  json: boolean,
): Promise<number> {
  const handler = ownValue(commands, command)
  if (handler === undefined) {
    const message = `unknown command "${command}". See them all: qualitylayer help all`
    return emit(err({ code: "bad_args", message }), json)
  }
  const denied = await checkCommandAccess(ctx, command, rest)
  if (denied !== null) return emit(denied, json)
  const resolved = await resolveWorkflowEffects(ctx, command, rest)
  // `next` reads only: none of the effects below (a sign of life, a saved reply, a refresh) run for it.
  if (command === "next") return emit(await handler(resolved.ctx, rest), json)
  if (resolved.workflowEffects && keepsAlive(command, rest))
    await keepAlive(resolved.ctx, "command")
  const initial = await handler(resolved.ctx, rest)
  const result = await applyPostCommandEffects(resolved.ctx, command, rest, initial, {
    workflowEffects: resolved.workflowEffects,
    keepsAlive: KEEPS_ALIVE,
    signsOfLife: SIGNS_OF_LIFE,
    refreshes: REFRESHES,
    withSetNeeds,
  })
  return emit(result, json)
}

export async function run(argv: string[], baseCtx: Ctx): Promise<number> {
  const { json, ctx, command, rest, badTaskFlag } = parseInvocation(argv, baseCtx, VISITS)
  if (badTaskFlag) return emit(err({ code: "bad_args", message: "--task needs a task slug" }), json)
  const specialCode = await runSpecialCommand(
    ctx,
    { command, rest, json },
    {
      startPage: START_PAGE,
      usage: USAGE,
      usageOf,
      hasCommand: (cmd) => Object.hasOwn(commands, cmd),
    },
  )
  if (specialCode !== null) return specialCode
  return runRegisteredCommand(ctx, command as string, rest, json)
}

// No top-level await: the binary is compiled to bytecode, which needs a plain module.
if (import.meta.main) {
  // Before anything is made under the home: a shell with umask 002 (an ssh login on Ubuntu) would
  // make QualityLayer's folders group-writable, and QualityLayer refuses such a folder. Every
  // command, the server and the agents it starts inherit this; a stricter umask stays as it is.
  if (process.platform !== "win32") process.umask(process.umask() | 0o022)
  hideChildWindows()
  const argv = process.argv.slice(2)
  // The server serves every project and starts their agents: a GIT_DIR it was started with (from a git
  // hook, or a script building from a copy) must never route all of them to one repository.
  if (argv[0] === "serve") withoutRepositoryGit(process.env)
  const base = realCtx()
  if (process.platform !== "win32") closeHome(base.home)
  // One command asks git the same questions about commits and refs many times over (a verdict check
  // asked 150 of them in a second run). The server keeps its own, fuller cache.
  const ctx: Ctx = argv[0] === "serve" ? base : { ...base, git: cachingGit(base, { trees: false }) }
  run(argv, ctx)
    .then(async (code) => {
      process.exitCode = code
      // Events this command queued for the person's automations are sent by the local server. The
      // server itself sends its own, and once it has stopped it must not start another.
      if (argv[0] !== "serve") await wakeServerToSend(base)
    })
    .catch((cause: unknown) => {
      // Bun's default rejection report prints source context from the protected bundle.
      process.exitCode = emit(
        err(
          memoryFailure(cause) ?? {
            code: "bad_args",
            message: cause instanceof Error ? cause.message : "Command failed",
          },
        ),
        process.argv.includes("--json"),
      )
    })
}
