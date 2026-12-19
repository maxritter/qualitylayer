# Your review: concise summary, ready to approve and ship

Every check passed, so Verify turns to the person to review and ship. The final gate is open — do not re-open it.

**Done when** `{verify_doc}` accurately describes the current diff (`git diff <base>...HEAD` + working tree), every second-opinion finding is answered, and open gaps are closed.

## Closing checklist

1. **Keep the working tree clean of unrelated noise:** leave changes in the working tree (commit with plain `git` only if the person asked). Never auto-commit or push unasked.
2. **Fill `{verify_doc}` from the actual diff:** leave zero `<!-- fill: ... -->` placeholders. Write **Why** in one plain sentence, one concise line per visible change, and before/after visuals or compact diagrams where helpful (top to bottom by default).
3. **Answer every finding in `{reviews_dir}/verify.md`:** add `Answer: Taken · <change>` or `Answer: Kept · <why>` (ask genuine user choices via `question ask` with `Answer: Ask · <question>`).
4. **Fold artifact drafts** into lasting artifacts when applicable, preserving newer work.

## Hand over

Announce what is ready; for approvals in the agent, present the `chat_review` picker. If the reply names a `wait` command, run it (in the background if your harness wakes on completion); otherwise end your turn and QualityLayer wakes you. A decision on either surface settles the same review.

## While they review

Apply every pinned comment or requested change in the working tree, verify with `qualitylayer verify` / `qualitylayer verify recheck` (or `qualitylayer check all` for test/doc-only edits), update `{verify_doc}`, and resolve each comment with `qualitylayer comments resolve <id> --answer "<one line>"`. Record person-confirmed points with `qualitylayer attest <point> "<their words>"`.
