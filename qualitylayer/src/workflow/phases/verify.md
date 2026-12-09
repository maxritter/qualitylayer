# Verify: deterministic checks, independent review, and fixes on the working tree

Verify proves the built change over `git diff <base>...HEAD` + staged/unstaged working tree + untracked files (zero auto-commit) and fixes every gap before turning to the person.

**Done when** deterministic verification (`qualitylayer verify` / `qualitylayer check all`) passes on the current working tree and every Done means point passes as approved or amended.

## Verification order

1. **Deterministic 0-token pass first:** run `qualitylayer verify --json` (and `qualitylayer check all` when task receipts are required) to run project checks, diff-scoped security scans (Betterleaks, OSV-Scanner, zizmor, OpenGrep), Qlty, and any `.tla.ts` formal models with zero LLM token burn. On `profile=small` tasks, a passing `qualitylayer verify --json` unlocks `qualitylayer gate open final` directly without `verify judge` ceremony. Fix actionable failures before calling a reviewer. Save visual/terminal proof with `qualitylayer evidence add` or `qualitylayer evidence shot`.
2. **Security review when a trust boundary changes:** fix critical/high findings before judging; unreached scope stays `**Result:** unverified`, never clean.
3. **Independent review (`qualitylayer verify judge`):** starts the fresh reviewer on the current working tree and diff. Never edit verdicts yourself; send factual disagreements back to the reviewer.
4. **Second opinion (when enabled):** answer each finding `Answer: Taken · <what changed>` or `Answer: Kept · <why>`.
5. **Fix and recheck:** run `qualitylayer verify fix`, fix bugs test-first in the working tree (never auto-commit), re-run previous failing cases alongside the fix, and run `qualitylayer verify recheck`.

## Review presentation & failure bar

Keep Verify summaries visual-first (**big pictures, little words**): show Before/After screenshots, concrete check outputs, and diff highlights up front; write terse, jargon-free bullets that never repeat what visuals or diffs already show, without withholding real caveats or edge cases.

Unmet Done means, build-caused red checks, critical/high security findings, data loss, or any reproduced bug in changed lines must be fixed (never marked Kept). Use `qualitylayer check all --base` only to prove a failure predated the task.

If blocked by an unchanged external/environment outage or a person-only decision, park it after one round via `qualitylayer need` or ask once with `qualitylayer question ask` (**Change what Done means**, **One more fix round**, **Stop the task**, or **Keep it red and review it**), then end your turn cleanly. Closing a review without explicit approval is never approval.
