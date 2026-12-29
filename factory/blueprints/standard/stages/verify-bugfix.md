# Verify: deterministic checks, independent review, and fixes on the working tree

Verify proves the built change over `git diff <base>...HEAD` + staged/unstaged working tree + untracked files (zero auto-commit) and fixes every gap before turning to the person. Uncommitted files from before the task, or as another task left them, are not checked (`diff.others`); name one that belongs to this task on its card, and it counts. When this checkout does not hold the change because it was built in a worktree, take the task there first: `qualitylayer build start --task <task>` in that worktree, and `qualitylayer check task T<n> --repo <worktree>` for a second repository's.

**Done when** deterministic verification (`qualitylayer verify --json`) passes on the current working tree, every Done means point passes as approved or amended, and the page shows what was built.

## Verification order

1. **Deterministic 0-token pass:** run the reply's `command` (it records project checks, diff-scoped security scans, Qlty, and any `.tla.ts` formal models with zero LLM tokens). Scanner matches are signals: fix real issues; the security review records dismissed false positives. Code health fails on every Qlty finding the change added or worsened (`qlty.introduced`); fix each one, and acknowledge only what Qlty misreads (`qualitylayer quality acknowledge <id> --false-positive`). When it could not run (`not_checked`), go on and name the reason in the record.
2. **Security review when a trust boundary changes:** fix critical/high findings before judging; unreached scope stays `**Result:** unverified`, never clean. When later evidence covers a **Not checked** area (a judge's scan, a recheck), update that line and cite the evidence.
3. **Second opinion (when enabled):** it started with step 1 and reads while you do 1 and 2. Wait for it, then answer each finding `Answer: Taken · <what changed>` or `Answer: Kept · <why>`. Its findings change the code, so the proof, the page and the reviewer come after them.
4. **Prove the finished change once,** when everything 1 to 3 found is fixed: `qualitylayer check steps` runs each card and Done means step whose pass is missing or older than the code, and names what has no command yet (`qualitylayer check step A<n> -- <command>`). Run step 1's `command` again if the code changed since. The reply says whether a reviewer is due; without one these runs are the proof, and `qualitylayer verify judge` turns the review to the person once all of them stand. Tick any card the build left open once its check passes. Save visual/terminal proof with `qualitylayer evidence add|shot`: `evidence shot <name>` works before the commit, and any name will do where the Plan names no screens. Where somebody can judge the result by looking, photograph the running product while you test it: the finished screen, and the moments that show it working, such as an action half done, a full or an empty state, an error. Match the kind of proof each point promises; when another kind proves it better, use that and note why under *Notes* in `agents/02-implement.md`: `- Plan (tactical): A2. Instead of a screenshot: <why>.`
5. **Draw the result page** as *Draw the page* below says once these pass, before `qualitylayer verify judge`, or before you hand the change over when no reviewer is due. The reviewer reads it beside the change.
6. **Independent review (`qualitylayer verify judge`, when enabled/triggered):** starts the fresh reviewer on the current working tree and diff. Fix every red check before it starts. Never edit verdicts yourself; send factual disagreements back to the reviewer.
7. **Fix and recheck:** a failed judgement's reply lists the gaps. Search the change for every other case of the same kind, fix them all test-first in the working tree (never auto-commit or `git commit --amend`), redraw only what the fix changed, run the check that proves the fix, then `qualitylayer verify recheck` at once. While the reviewer reads, record again only what the fix affects, in one call: `qualitylayer check steps T2 A3 A5`, including any you are unsure about. Commands that share a port or a database with the reviewer's wait.

## Failure bar

Unmet Done means, red project checks (also those red before the task, in files it does not otherwise change), critical/high security findings, data loss, or any reproduced bug in changed lines must be fixed (never marked Kept). Fix a mistyped command in `**Project checks:**` or a missing test env with `qualitylayer plan amend --by agent`; `qualitylayer check all --base` shows what was red before. What truly cannot be fixed here stays red: `qualitylayer verify keep-red "<why>"` records the reason, and the page gives it in one short line.

Drive the task to the person's review yourself: rounds have no limit, so never ask whether to go on or how to handle a QualityLayer gate. Stop only for what the person alone can supply: `qualitylayer need` for something they set up, one `qualitylayer question ask` for a contradiction or a missing right. Do everything that does not depend on it first; `qualitylayer verify judge` then gives you the question for them. Run `qualitylayer need resolved T<n>` once a need is met or no longer needed: an open one holds the review. Closing a review without explicit approval is never approval.

## A bug's proof

The reviewer reads the reproduce card's recorded red run from before the fix, re-runs the test on the
fixed working tree, and repeats the Plan's reproduction on the running program. Leave the test and fix uncommitted.

**On the page,** the recorded failure from before the fix stands beside the same case now, with the cause in one sentence, the
fix and the test that guards it.
