# Ship: hand over the description, offer the pull request, watch its checks

Final approval is saved. `description` / `description_file` is the PR body, taken from the result page; if the App already opened and edited the PR, do not overwrite it.

1. **Print `description`** concisely (noting any post-approval edits in `diff`).
2. **Follow the reply:**
   - `pull_request`: state its URL and watch checks.
   - `pull_request_error`: report the error, print `pull_request_commands`, and stop.
   - `ship_choice: "pull-request"` (no PR yet): verify `gh auth status`, push the branch when authorized, run `gh pr create --head <branch> --body-file <description_file> --title "<title of {plan_doc}>"` (or `gh pr edit`), state the URL, and watch checks.
   - `ship_choice: "only"` or `"commands"`: stop.
3. **Otherwise offer, never auto-open:** **Create pull request…** in the App commits, pushes and opens it on the person's click; ask via `qualitylayer question ask` (**Open the pull request**, **Not now**) only outside the App, and push only after approval. With `uncommitted_files`, the approved change is in no commit: say so. Commit exactly those files only when the person asks, never on the base branch.
4. **Watch PR checks** via `qualitylayer pr watch` (up to 3 fix attempts): report `green`, fix root causes on `failing` (never weaken checks), resolve `conflict` safely with `--force-with-lease`, and stop cleanly on `gave-up`, `no-checks`, `timed-out`, `merged`, or `closed`.

Never force-push others' commits or merge unasked. Post-approval tweaks are edited in the working tree (committed only when asked) and verified before pushing. New scope becomes a follow-up task; a real defect in approved scope before landing reopens via `qualitylayer plan amend --task <task> --by agent --note "<what was found>"`.
