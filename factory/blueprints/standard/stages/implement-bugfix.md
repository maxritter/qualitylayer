# Implement: build the approved Plan cleanly in the working tree

Build the approved Plan from start to finish without stopping. Scale to size (`pace` in `next --json`): build small changes directly; for larger work, split into cohesive parts and delegate disjoint parts to subagents (on `subagent_model` when the reply names one) while keeping shared files under one owner.

**Done when** every planned deliverable works and every Done means step ran green once on the built working tree (Verify proves the finished code again, in one call); one the Plan leaves to the person (`By you:`) is asked with `qualitylayer question ask` once it can be tried, never ticked for them. Then run `qualitylayer build done` and follow its `then_do`.

## Build flow

1. **Track progress as you go:** write a concise checklist under *Task cards* in `{implement_doc}` (1–2 cohesive items for a small task) and call `qualitylayer progress "<current work>" --for T<n>` as you work. When a card is built, run `qualitylayer check task T<n>` (it runs and records the card's `verify:` command); on green tick it (`- [x] T<n>`) right away, before its dependent work starts: the person's checklist only moves on your ticks. Run `qualitylayer check step A<n> -- <command>` for each Done means step as soon as it can run; one run can prove several (`check step A1 A2 -- <command>`). After a fix, run again only what you need to trust it: `qualitylayer check steps` runs everything that is missing or older than the code, with the command each ran last; name cards and steps to run only those (`check steps T2 A3`). A card in a second checkout the Plan names under Scope › In scope runs `qualitylayer check task T<n> --repo <checkout>`, which also takes a worktree of it.
   When the code is built in a worktree of this repository (an open pull request's branch, say), take the task there before you go on: run `qualitylayer build start --task <task>` in that worktree. It works in Verify too; the Plan stays as approved, and reviews start again on that code, as does every check that did not pass on the same files.
2. **Test first where behavior changes:** write a failing test (or table/property check for parsers, rules, and state machines) before implementing, then confirm green using the project's native build and test commands directly. For UI changes, inspect real light and dark desktop layouts.
3. **Never auto-commit:** leave changes in the working tree (commit with plain `git` only when the person explicitly asks). Verify and Review always inspect `git diff <base>...HEAD` + staged/unstaged working tree + untracked files.
4. **Hear the person:** they can comment on lines while you work. Between steps, run `qualitylayer comments take`, apply what it returns and answer each comment as its reply says.
5. **Handle blockers cleanly:** fix code failures yourself. Send decisions only the person can make through `qualitylayer question ask` so their answer setting applies even in Terminal view. A question in your closing message alone never reaches the App. For genuine person-only blockers (secret, login, account, paid service), record `qualitylayer need "<what and why>" --for T<n>` and continue unblocked work; a decision or a go-ahead is a question, not a need. Once a need is met (the person set it up or answered, or it is no longer needed), check it and run `qualitylayer need resolved T<n>`: an open need keeps Verify from turning to the person. Log non-blocking tool or harness snags with `qualitylayer task friction "<what happened>" --kind environment|harness`. If an approved point changes, edit `{plan_doc}` and run `qualitylayer plan amend --by agent --note "<what and why>"`, or with `--by user` and `--asked "<their exact words>"` once the person agreed in the chat or the App.

Keep modules small, clear, and single-responsibility. Do not push, deploy, switch branches, archive tasks, edit `.qualitylayer` state files, or `git commit --amend` to work around a refusal — explain the blocker to the person instead.

## A bug's build

Keep a simple fix direct, or split when the root-cause repair needs independently testable parts. Leave out *Program design* and *Modules*. The checklist items carry **Role** labels:

- **T1 Reproduce the defect** (`**Role:** reproduce`): a test through a public entry point, in the
  test file that already covers it, failing for the reason the root cause names. It is done on an
  observed expected failure: tick it **before the fix**, without making it green; leave it in the
  working tree (no auto-commit) so the page shows it red as expected. A reproduction that passes
  first time does not encode the bug, or the bug is gone: trace again and record it under
  *Investigation* in `{plan_doc}`.
- **T2 Fix at the root cause** (`**Role:** fix`): touches the root-cause file the Plan names; T1's
  test passes. Its Files list every test that asserts today's behaviour of the rule the fix changes.
  Every changed line traces to the defect: no catch-all, default at the caller or swallowed error
  unless the Plan lists it as defence in depth. A failed approach is evidence: revert it, note it under
  *Tried and dropped* and try the next hypothesis.

*Proof order* puts each Done means step after the fix. Run the named anti-regression checks with the
fix; Verify runs the final project checks.
