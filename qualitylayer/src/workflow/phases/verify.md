# Verify: deterministic checks, independent review, and fixes on the working tree

Verify proves the built change over `git diff <base>...HEAD` + staged/unstaged working tree + untracked files (zero auto-commit) and fixes every gap before turning to the person.

**Done when** deterministic verification (`qualitylayer verify --json`) passes on the current working tree and every Done means point passes as approved or amended.

## Verification order

1. **Deterministic 0-token pass once on the finished tree:** run `qualitylayer verify --json` to run project checks, diff-scoped security scans (Betterleaks, OSV-Scanner, zizmor, OpenGrep), Qlty, and any `.tla.ts` formal models with zero LLM token burn. A small change still needs independent review when the settings or the diff require it. Use the shortcut only when the reply says `fast_path: "small"`. Follow the returned `next` command. Before handing over, fill Why in `03-verify.md` from the diff and include one line per user-visible change. Fix actionable failures before calling a reviewer. Save visual/terminal proof with `qualitylayer evidence add` or `qualitylayer evidence shot`. Record every Done means step not yet green with `qualitylayer check step A<n> -- <command>`, and tick any card the build left open once its check passes.
2. **Security review when a trust boundary changes:** fix critical/high findings before judging; unreached scope stays `**Result:** unverified`, never clean.
3. **Independent review (`qualitylayer verify judge`, when enabled/triggered):** starts the fresh reviewer on the current working tree and diff. Never edit verdicts yourself; send factual disagreements back to the reviewer.
4. **Second opinion (when enabled):** answer each finding `Answer: Taken · <what changed>` or `Answer: Kept · <why>`.
5. **Fix and recheck:** run `qualitylayer verify fix`, fix bugs test-first in the working tree (never auto-commit or `git commit --amend`), re-run failing cases alongside the fix, and run `qualitylayer verify recheck`.

## Review presentation & failure bar

Keep Verify summaries visual-first (**big pictures, little words**): show Before/After screenshots, concrete check outputs, and diff highlights up front; write terse, jargon-free bullets that never repeat what visuals or diffs already show, without withholding real caveats or edge cases.

Unmet Done means, build-caused red checks, critical/high security findings, data loss, or any reproduced bug in changed lines must be fixed (never marked Kept). If a project check fails because an agent-authored command in `**Project checks:**` is mistyped or missing its project test env, fix it autonomously with `qualitylayer plan amend --by agent` and re-run; run `qualitylayer check all --base` autonomously to excuse a pre-existing failure.

Reserve human questions strictly for real product, scope, or regression decisions — never ask the person how to close or maneuver a QualityLayer gate. If blocked by an unchanged external/environment outage or a real person-only decision, park it after one round via `qualitylayer need` or ask once with `qualitylayer question ask` (**Change what Done means**, **One more fix round**, **Stop the task**, or **Keep it red and review it**), then end your turn cleanly. Closing a review without explicit approval is never approval.
