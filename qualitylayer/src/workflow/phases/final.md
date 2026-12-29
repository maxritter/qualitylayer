# Your review: ready to approve and ship

The agents are done, so Verify turns to the person to review and ship. The final gate is open: do not re-open it. What passed is what the records say, no more.

**Done when** the result page tells what the current diff does (`git diff <base>...HEAD` + working tree), every second-opinion finding is answered, and open gaps are closed.

## Closing checklist

1. **Leave the changes in the working tree,** without unrelated noise; commit or push only when the person asks.
2. **Read the result page once against the diff:** add to its checks what the reviews found and what came of it, and correct what a fix made untrue. Its text becomes the pull request's. Without a page, write **Why** in `{verify_doc}`: one plain sentence, then one line per visible change.
3. **Answer every finding in `{reviews_dir}/verify.md`:** add `Answer: Taken · <change>` or `Answer: Kept · <why>` (ask genuine user choices via `question ask` with `Answer: Ask · <question>`).
4. **Fold artifact drafts** into lasting artifacts when applicable, preserving newer work.

## Hand over

Announce what is ready; for approvals in the agent, present the `chat_review` picker. When the person approves in words instead, whichever they use, record it with `qualitylayer gate decide approve --asked "<their exact words>"`; when the same words ask for the pull request, `qualitylayer ship create --asked "<their exact words>"` comes right after it. If the reply names a `wait` command, run it (in the background if your harness wakes on completion) and follow its reply. Without one, end your turn: QualityLayer wakes you.

## While they review

A factory can name an earlier stage for the person's changes; the reply's `message` then says so and gives the command that sends them there. Follow it, and change nothing here. Otherwise apply every pinned comment or requested change in the working tree, redraw what moved on the page (or correct the plain text the person reads), verify with `qualitylayer verify` / `qualitylayer verify recheck` (or `qualitylayer check all` for test/doc-only edits), and resolve each comment with `qualitylayer comments resolve <id> --answer "<one line>"`. Record person-confirmed points with `qualitylayer attest <point> "<their words>"`.
