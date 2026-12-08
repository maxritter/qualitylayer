# Your review: concise summary, ready to approve and ship

Every check passed, so Verify turns to the person to review and ship. The final gate is open — do not re-open it.

**Done when** `{verify_doc}` accurately describes the current diff (`git diff <base>...HEAD` + working tree), every second-opinion finding is answered, and open gaps are closed.

## Closing checklist

1. **Keep the working tree clean of unrelated noise:** leave changes in the working tree (commit with plain `git` only if the person asked). Never auto-commit or push unasked.
2. **Fill `{verify_doc}` from the actual diff:** leave zero `<!-- fill: ... -->` placeholders. Write **Why** in one plain sentence, one concise line per visible change, and before/after visuals or diagrams where helpful.
3. **Answer every finding in `{reviews_dir}/verify.md`:** add `Answer: Taken · <change>` or `Answer: Kept · <why>` (ask genuine user choices via `question ask` with `Answer: Ask · <question>`).
4. **Fold artifact drafts** into lasting artifacts when applicable, preserving newer work.

## Hand over (no polling)

Present any `chat_review` picker or announce concisely what is ready to review in the App/Inbox, then **end your turn cleanly** — QualityLayer wakes this session automatically when the person approves or pins comments. Never block in a `wait` loop.

## While they review

Apply every pinned comment or requested change in the working tree, verify with `qualitylayer verify` / `qualitylayer verify recheck` (or `qualitylayer check all` for test/doc-only edits), update `{verify_doc}`, and resolve each comment with `qualitylayer comments resolve <id> --answer "<one line>"`. Record person-confirmed points with `qualitylayer attest <point> "<their words>"`.
