# Verify: deterministic checks, independent review, and fixes on the working tree

Verify proves the built change over `git diff <base>...HEAD` + staged/unstaged working tree + untracked files (zero auto-commit) and fixes every gap before turning to the person.

**Done when** deterministic verification (`qualitylayer verify --json`) passes on the current working tree and every Done means point passes as approved or amended.

## Verification order

For a Product decision, check the exact rule and revision the Plan approved. Use current Product lookups to flag a source difference separately from the acceptance result.

1. **Deterministic 0-token pass once on the finished tree:** run the reply's `command` once (it records project checks, diff-scoped security scans (Betterleaks, OSV-Scanner, zizmor, OpenGrep), Qlty, and any `.tla.ts` formal models with zero LLM tokens). Scanner matches are signals: fix real issues; the security review records dismissed false positives. Code health fails on every Qlty finding the change added or worsened (`qlty.introduced`); fix each one, and acknowledge only what Qlty misreads (`qualitylayer quality acknowledge <id> --false-positive`). When it could not run (`not_checked`), go on and name the reason in the record. A small change still needs independent review when the settings or the diff require it. Use the shortcut only when the reply says `fast_path: "small"`. Follow the returned `next` command. Fix actionable failures before calling a reviewer. Save visual/terminal proof with `qualitylayer evidence add|shot`. Match the kind of proof each point promises; when another kind proves it better, use that and note why under *Notes* in `agents/02-implement.md`: `- Plan (tactical): A2. Instead of a screenshot: <why>.` Record every Done means step not yet green with `qualitylayer check step A<n> -- <command>`, and tick any card the build left open once its check passes.
2. **Security review when a trust boundary changes:** fix critical/high findings before judging; unreached scope stays `**Result:** unverified`, never clean. When later evidence covers a **Not checked** area (a judge's scan, a recheck), update that line and cite the evidence.
3. **Independent review (`qualitylayer verify judge`, when enabled/triggered):** starts the fresh reviewer on the current working tree and diff. Never edit verdicts yourself; send factual disagreements back to the reviewer.
4. **Second opinion (when enabled):** answer each finding `Answer: Taken · <what changed>` or `Answer: Kept · <why>`.
5. **Fix and recheck:** a failed judgement's reply lists the gaps; fix them test-first in the working tree (never auto-commit or `git commit --amend`) and run `qualitylayer verify recheck`. Rerun failed and affected steps, including any you are unsure about. Keep unaffected passes with valid evidence unless the current check requires a fresh run.

## Hand over the finished review

Before opening final review, write one sentence under **Why** in `03-verify.md` explaining what the change solves, followed by one line per user-visible change. Announce the review without opening a second picker. If the reply names a `wait` command, run it (in the background if your harness wakes on completion); otherwise end your turn and QualityLayer wakes you.

## Review presentation & failure bar

Keep Verify summaries visual-first (**big pictures, little words**): Before/After screenshots, concrete check outputs and diff highlights up front; terse, jargon-free bullets that never repeat the visuals, keeping every real caveat.

Unmet Done means, build-caused red checks, critical/high security findings, data loss, or any reproduced bug in changed lines must be fixed (never marked Kept). If a project check fails because an agent-authored command in `**Project checks:**` is mistyped or missing its project test env, fix it autonomously with `qualitylayer plan amend --by agent` and re-run; run `qualitylayer check all --base` autonomously to excuse a pre-existing failure.

Resolve in-scope findings yourself and leave changes uncommitted unless asked. Handle verification mechanics yourself and never ask the person how to close or maneuver a QualityLayer gate. Send product or scope decisions through `qualitylayer question ask` so they reach the configured answer surface. A closing message alone leaves the App waiting. If blocked by an unchanged external/environment outage or a real person-only decision, park it after one round via `qualitylayer need` for something the person sets up, or ask once with `qualitylayer question ask` for a decision or a go-ahead (**Change what Done means**, **One more fix round**, **Stop the task**, or **Keep it red and review it**; when a reply carries a `question`, ask that one as given), then end your turn cleanly. Run `qualitylayer need resolved T<n>` as soon as a need is met (set up, answered, or no longer needed); an open need keeps the review from the person. Closing a review without explicit approval is never approval.
