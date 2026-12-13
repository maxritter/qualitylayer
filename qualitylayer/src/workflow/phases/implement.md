# Implement: build the approved Plan cleanly in the working tree

Build the approved Plan from start to finish without stopping. Scale to size (`pace` in `next --json`): build small changes directly; for larger work, split into cohesive parts and delegate disjoint parts to subagents while keeping shared files under one owner.

**Done when** every planned deliverable works and every Done means step ran green on the built working tree. Then run `qualitylayer build done` and continue directly into Verify (`qualitylayer verify --json`).

## Build flow

1. **Track progress as you go:** write a concise checklist under *Task cards* in `{implement_doc}` (1–2 cohesive items for a small task) and call `qualitylayer progress "<current work>" --for T<n>` as you work. When a card's `verify:` command passes, run `qualitylayer check task T<n>` and tick it (`- [x] T<n>`) right away, before its dependent work starts: the person's checklist only moves on your ticks. Run `qualitylayer check step A<n> -- <command>` for each Done means step as soon as it can run. A card in a second checkout the Plan names under Scope › In scope runs `qualitylayer check task T<n> --repo <checkout>`.
2. **Test first where behavior changes:** write a failing test (or table/property check for parsers, rules, and state machines) before implementing, then confirm green using the project's native build and test commands directly. For UI changes, inspect real light and dark desktop layouts.
3. **Never auto-commit:** leave changes in the working tree (commit with plain `git` only when the person explicitly asks). Verify and Review always inspect `git diff <base>...HEAD` + staged/unstaged working tree + untracked files.
4. **Finish cleanly into Verify:** run `qualitylayer build done`, then `qualitylayer verify --json` (deterministic 0-token checks + diff-scoped security + Qlty + optional `tla-ts`) on the finished working tree.
5. **Handle blockers cleanly:** fix code failures yourself. Send decisions only the person can make through `qualitylayer question ask` so their answer setting applies even in Terminal view. A question in your closing message alone never reaches the App. For genuine person-only blockers (secret, login, account, paid service), record `qualitylayer need "<what and why>" --for T<n>` and continue unblocked work. Log non-blocking tool or harness snags with `qualitylayer task friction "<what happened>" --kind environment|harness`. If an approved point changes, edit `{plan_doc}` and run `qualitylayer plan amend --by agent|user --note "<what and why>"`.

Keep modules small, clear, and single-responsibility. Do not push, deploy, switch branches, archive tasks, edit `.qualitylayer` state files, or `git commit --amend` to work around a refusal — explain the blocker to the person instead.
