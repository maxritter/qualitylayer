# The result and its approval

The pages are the Workflow model's (`verify.html`, `after-approval.html`); this file keeps the App's rules around them.

## The decision

- The result page comes first, then How it was proven, then what changes no decision. Code is a tab beside the steps, and reading it approves nothing: how many files were viewed is remembered and never a condition.
- Approve records the person's decision for the version shown and what it discloses. Missing evidence never becomes a passing check. A stopped agent does not prevent it. A failed save keeps the page and the comments, says why and offers to try again.
- When the code changed since it was checked, one line says so before the decision, and the current version can be approved.
- A recheck that found nothing new keeps the earlier result. Changed code, scope or proof ends it; what still fails stays in view.
- A comment sent on the page reaches the agent while the approval is open and approves nothing. A draft that belongs to the decision waits for it.
- An approval left behind by a close that was interrupted does not hold the task: the agent verifies again and a fresh decision opens. The old one never covers new code.
- Pictures in `evidence/` need no commit.

## After the approval

Max, 3 November and 23 December 2026: approval does not end the conversation. A shipped task is landing until Git shows the merge (a merged pull request, the approved head in the base, or a merge that changes nothing: squash, rebase, cherry-pick) or the person chooses Mark as merged in More. While landing, Continue previous session and a fresh conversation work, and the result page stays readable. One line in the header says what the change still lacks, with the one button that goes with it; the Workflow model's `after-approval.html` holds every state. There is no card with the change's files: the pull request sheet names them.

Commits and edits after the approval ask for nothing (Max, 29 December 2026). The Create pull request sheet names them and approves them there, and *Changes since your approval* in ⋯ opens the same dialog with Approve change, which approves only the head it showed. Until then nothing of them is committed, pushed or opened. The dialog holds the commits, the file list and the patch of the approved head against the pending head as Git reads it (a commit made outside QualityLayer's receipts included; the patch stops at 400 KB with the line "Showing the first 400 KB" and the file list stays complete), so the head Approve change approves is always the one shown. With an open pull request they are listed quietly and the merge accepts them. Tasks shipped before the landing record stay closed unless Git shows their merge.

Mark as merged and Approve change send the approval scope actually displayed: task, approved head, base, branch and approval cycle. The server rechecks that witness under the landing-record lock; an intervening approval, including the same head in a new cycle or a new unknown-record cycle, refuses a stale action. Approve change reads the branch tip again under that lock. Repeating an already completed action in its unchanged cycle remains a no-op.

While a pull request is open, its checks and comments are the task's last list. Above it stands that it is open and that nothing waits, or a card that counts what waits on the person, with Not now. What waits is said once, in its row, which stands open (30 December 2026). Put on hold stands only without that card.

Approve in the App is one button without a menu and never pushes, wherever it is drawn. A push is a click of its own: Create pull request, Push the fix, or Request review on GitHub…. Each names what it sends and where, and sends nothing else. In the agent's chat the person's words do the same (Workflow model, answer-authority-contract.md, *Any words of the person decide*). An approval given there keeps their message: the words that say it is approved, in the task's first row and after the final approval, show it as their tooltip. A pending final approval can be given when the build has no readable verdict; missing checks remain unverified.

## What a stop says · 23 December 2026

`stop-states.html` mounts each state in the App:

- Compare names the copy that was read: As you approved it, or As you sent it back. When the approved copy is gone, it shows the one sent back and says "The version you approved could not be read."
- A page that does not open gives way to the document, with "The drawn page did not open. Here is the same as a document." and Try again.
- A decision on a page that was drawn again meanwhile is refused under the header: "The page changed while you were reading. Look at the new version, then decide."
- While the page is drawn, only the line under the title says so; the decision stays possible.
- The line of facts tells a check red before this change from one that is still red. A click shows why the agents could not fix it. On a review, the counts of points and checks open their lists.
- Comments on a review of its own are "Sent to the agent"; at other stops they go with the decision.
- Screens side by side stands there for every recorded screen, also one that no row of the proof names.
- Where the agent drew no page for the result, it reads as a pull request in plain text (demo moment `verify-plain`): what the agent wrote on top of `02-implement.md`, else the slices, then at most four pictures by their file's name, before beside after, then what stays open. Only where the agent wrote nothing does the plan's summary say why. The approved plan never stands there again. A result that could not be shown and a check left red each carry the agent's reason (`verify-left`).
- **How it was proven:** a count. Below it one row for each result that is still open; a click on the count shows those that hold. What proves every row alike is said once, above them. A click opens what proves it, with the reviewer's own words.
