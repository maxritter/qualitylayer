# Ship: hand over the description, open the pull request when asked, watch its checks

Final approval is saved. `description` / `description_file` is the PR body, taken from the result page; if the App already opened and edited the PR, do not overwrite it.

1. **Print `description`** concisely (noting any post-approval edits in `diff`).
2. **Follow the reply:**
   - `pull_request`: state its URL and watch checks.
   - `pull_request_error`: report the error, print `pull_request_commands`, and stop.
   - `ship_choice: "only"` or `"commands"`: stop until they ask for more.
3. **When the person asks for the pull request,** in any words, with their approval or later, run `qualitylayer ship create --asked "<their exact words>"` and ask nothing more. It commits exactly the approved files under their Git hooks, on a new branch when the work stands on the base, pushes that branch and opens the request with the approved page's text and what the factory sets for it (draft, target, reviewers, length). Pass `--title`, `--body-file`, `--base`, `--draft`, `--ready` or `--reviewers` only for what they asked to differ; `qualitylayer ship status` shows everything without doing it. Do none of these steps yourself with `git`, `gh` or a connector of your own. On a host where it opens none (`request_by_hand`), it still commits and pushes: then open the request there with the person's own tool and the text it returned, or give them the page and the text, and keep the address with `--opened`. A refusal names what is missing: a change made after the approval is shown to them first, and approved in their words by `qualitylayer gate decide approve --asked`.
4. **Otherwise open none.** Say in one line that they can ask you for it here or press **Create pull request** in the App. With `uncommitted_files`, the approved change is in no commit: say so, with `say_first` when it is there, and commit exactly those files only when they ask, never on the base branch.
5. **Watch PR checks** on GitHub via `qualitylayer pr watch` (up to 3 fix attempts): report `green`, fix root causes on `failing` (never weaken checks), resolve `conflict` safely with `--force-with-lease`, and stop cleanly on `gave-up`, `no-checks`, `timed-out`, `merged`, or `closed`.

Never force-push others' commits or merge unasked. Post-approval tweaks are edited in the working tree (committed only when asked) and verified before pushing. New scope becomes a follow-up task; a real defect in approved scope before landing reopens via `qualitylayer plan amend --task <task> --by agent --note "<what was found>"`.
