# Verify: deterministic checks, independent review, and fixes on the working tree

Verify proves the built change over `git diff <base>...HEAD` + staged/unstaged working tree + untracked files (zero auto-commit) and fixes every gap before turning to the person. Uncommitted files from before the task, or as another task left them, are not checked (`diff.others`); name one that belongs to this task on its card, and it counts.

**Done when** deterministic verification (`qualitylayer verify --json`) passes on the current working tree, every Done means point passes as approved or amended, and the page shows what was built.

## Verification order

1. **Deterministic 0-token pass once on the finished tree:** run the reply's `command` once (it records project checks, diff-scoped security scans (Betterleaks, OSV-Scanner, zizmor, OpenGrep), Qlty, and any `.tla.ts` formal models with zero LLM tokens). Scanner matches are signals: fix real issues; the security review records dismissed false positives. Code health fails on every Qlty finding the change added or worsened (`qlty.introduced`); fix each one, and acknowledge only what Qlty misreads (`qualitylayer quality acknowledge <id> --false-positive`). When it could not run (`not_checked`), go on and name the reason in the record. The reply says whether a reviewer is due; where none is, every step needs its recorded check. Fix actionable failures before calling one. Save visual/terminal proof with `qualitylayer evidence add|shot`: `evidence shot <name>` works before the commit, and any name will do where the Plan names no screens. Where somebody can judge the result by looking, photograph the running product while you test it: the finished screen, and the moments that show it working, such as an action half done, a full or an empty state, an error. Match the kind of proof each point promises; when another kind proves it better, use that and note why under *Notes* in `agents/02-implement.md`: `- Plan (tactical): A2. Instead of a screenshot: <why>.` Record every Done means step not yet green on the code as it stands with `qualitylayer check step A<n> -- <command>`; without a reviewer these runs are the proof, and `qualitylayer verify judge` turns the review to the person once all of them stand, and tick any card the build left open once its check passes.
2. **Security review when a trust boundary changes:** fix critical/high findings before judging; unreached scope stays `**Result:** unverified`, never clean. When later evidence covers a **Not checked** area (a judge's scan, a recheck), update that line and cite the evidence.
3. **Draw the result page** as *Draw the page* below says once these pass, before `qualitylayer verify judge`, or before you hand the change over when no reviewer is due. The reviewer reads it beside the change.
4. **Independent review (`qualitylayer verify judge`, when enabled/triggered):** starts the fresh reviewer on the current working tree and diff. Never edit verdicts yourself; send factual disagreements back to the reviewer.
5. **Second opinion (when enabled):** answer each finding `Answer: Taken · <what changed>` or `Answer: Kept · <why>`.
6. **Fix and recheck:** a failed judgement's reply lists the gaps; fix them test-first in the working tree (never auto-commit or `git commit --amend`), redraw only what the fix changed, and run `qualitylayer verify recheck`. Rerun failed and affected steps, including any you are unsure about. Keep unaffected passes with valid evidence unless the current check requires a fresh run.

## Failure bar

Unmet Done means, build-caused red checks, critical/high security findings, data loss, or any reproduced bug in changed lines must be fixed (never marked Kept). If a project check fails because an agent-authored command in `**Project checks:**` is mistyped or missing its project test env, fix it autonomously with `qualitylayer plan amend --by agent` and re-run; run `qualitylayer check all --base` autonomously to excuse a pre-existing failure.

Resolve in-scope findings yourself and leave changes uncommitted unless asked. Handle verification mechanics yourself and never ask the person how to close or maneuver a QualityLayer gate. Send product or scope decisions through `qualitylayer question ask` so they reach the configured answer surface. A closing message alone leaves the App waiting. If blocked by an unchanged external/environment outage or a real person-only decision, park it after one round via `qualitylayer need` for something the person sets up, or ask once with `qualitylayer question ask` for a decision or a go-ahead (**Change the agreed result**, **One more fix round**, **Stop the task**, or **Keep it red and review it**; when a reply carries a `question`, ask that one as given), then end your turn cleanly. Run `qualitylayer need resolved T<n>` as soon as a need is met (set up, answered, or no longer needed); an open need keeps the review from the person. Closing a review without explicit approval is never approval.

## A bug's proof

The reviewer reads the reproduce card's recorded red run from before the fix, re-runs the test on the
fixed working tree, and repeats the Plan's reproduction on the running program. Leave the test and fix uncommitted.

**On the page,** the recorded failure from before the fix stands beside the same case now, with the cause in one sentence, the
fix and the test that guards it.
