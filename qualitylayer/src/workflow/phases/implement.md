# Implement: build the approved Plan cleanly in the working tree

Build the approved Plan from start to finish without stopping. Scale to size: build small changes directly in 1 slice; for larger work, split into cohesive vertical slices and delegate disjoint slices to subagents while keeping shared files under one owner.

**Done when** every planned deliverable works, every Done means step ran green on the built working tree, and you reviewed the full diff once for dead code and near-copies. Then run `qualitylayer build done` and continue directly into Verify.

## Build flow

1. **Track progress lightly:** write concise task cards under *Task cards* in `agents/{implement_doc}` (1–2 cohesive cards for a small task) and call `qualitylayer progress "<current work>" --for T<n>` as you work.
2. **Test first where behavior changes:** write a failing test (or table/property check for parsers, rules, and state machines) before implementing, then confirm green. For UI changes, inspect real light and dark desktop layouts.
3. **Never auto-commit:** leave changes in the working tree (commit with plain `git` only when the person explicitly asks). Verify and Review always inspect `git diff <base>...HEAD` + staged/unstaged working tree + untracked files.
4. **Run checks as you go:** `qualitylayer check task T<n>`, `qualitylayer check step A<n> -- <command>`, and `qualitylayer verify` (deterministic 0-token checks + diff-scoped security + Qlty + optional `tla-ts`) before `qualitylayer build done`.
5. **Handle blockers cleanly:** fix code failures yourself. For genuine person-only blockers (secret, login, account, paid service), record `qualitylayer need "<what and why>" --for T<n>` and continue unblocked work. If an approved point changes, edit `{plan_doc}` and run `qualitylayer plan amend --by agent|user --note "<what and why>"`.

Keep modules small, clear, and single-responsibility. Do not push, deploy, or switch branches unless explicitly authorized.
