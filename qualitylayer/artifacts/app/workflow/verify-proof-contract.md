# Verify proof projection

The agent resolves check commands and gate mechanics independently. Only the person’s decisions go through the question channel. After a fix, recheck failed and affected steps. Keep earlier passes when their evidence still applies. Recheck uncertain cases and any step the current verification requires.

The final review turns to the person when everything the agents can prove is proven for the code as it stands, when an exit they chose allows it, or when only their own points (`By you:`) remain. A verdict or a recorded check stays valid while the code and the Plan it judged are unchanged, so a round that redraws only the page needs no new reviewer and no new run. Where the code changed, every reply names the agent’s next move (the open steps, or a recheck), the App reads rechecking and nobody is called; an approval still saves. The brief is always the author’s: it never opens the review.

The lead Verify brief points agents to the existing evidence command while checks run. Redacted local output belongs to the checked candidate, its run and the Done means step. The reviewer records the verdict separately.

Each evidence run has one mode. The judge can link several steps from the same run and uses a different run ID for scripted checks and real sessions. The capture command returns the path to cite. Text added with `evidence add` goes under `records/`; `verdict run` captures one project program's output under `evidence/` using the invoking process environment.

Helper briefs use the installed agent command when its launcher points at the App CLI that generated the brief. A standalone or development run uses its own invocation.

Verify's generated stages and acceptance description read the existing recorded proof. A normal project-check receipt reused after the producer verifies the same current inputs counts as a successful check; reuse is not an unrun, stale or failed command. The fix summary retains the required-command, candidate, time and recorded-success checks. An unanswered finding or incomplete, failed, stale or mismatched proof never becomes a checked fix. The plural is “fixes”. This changes no check, verdict or approval authority.

A scoped recheck may carry an earlier acceptance pass only through the existing authorized carried set: unchanged step text, a standing verdict and retained evidence. The final acceptance rows keep those original evidence links and their recorded run and mode. A carried pass is not a new execution in the latest run. Missing provenance stays unknown; a missing file or invalidated carry is not replaced by an arbitrary older pass. The generated acceptance description and its evidence viewer read the same standing proof, while the original verdicts and failed histories remain unchanged.

A small task can go from a green deterministic check to final review only when Independent review is off or Auto skips it. When review is due, the check leaves the verdict to the reviewer. In either case the author fills Why before handing the result to the person.

Code health is part of the deterministic pass. It fails on a Qlty finding the change added or worsened against its base, and the fix round takes it. Where Qlty cannot run (not installed, turned off, too slow, broken), the result does not depend on it: the reply and the record say it was not checked and why, never that it passed. Security scans follow the same rule: a scan that did not run is counted and named ("2 scans not run: not installed", with the setup command), never as nothing found, and the line of facts says so in place of "all checks passed". Findings match by path, rule and function, so older debt in a touched file is only counted. An agent clears a finding only as a Qlty misreading (`--false-positive`), and the independent reviewer checks each reason. Keeping new debt is the person's decision, by command in their own terminal. The turn-end check in Implement works the same way against the code before the turn and speaks only to the agent. No step page shows either.

The rows a person reads under a stop's page, and the line of facts above it, are this projection (`stop-page-contract.md`). Outside the App the line of facts stands over the rows, under How it was proven: in every export and in the pull request's text ("6 of 6 proven · all checks passed", or what is open: "5 of 6 proven, 1 check not run"). Before the build there is no such line, and without agreed points there are no rows to stand over. No acknowledgment, new lookup command, extra review round or duplicate execution is required to make it complete.

The deterministic pass that takes a small task to final review is recorded like any other, with its reason: Independent review is off in Settings, or the change is small. The final page then reads as ready for review. Where no reviewer is due, the build's own `check step A<n>` proves a step: its latest run is green, on the code as it stands, for the step as the Plan words it now. A red run, a run on older code and a run of a step amended since prove nothing. The point then counts as proven, and its opened row names the check's command and time and says that no reviewer judged it. `verify`, `next` and the pull request description read the same proof; `verify` and `next` name each step that still lacks one, with the command that proves it. “No fresh reviewer judged these steps” stands only while a step has neither. Where a reviewer is due, only its verdict proves a step. After the approval the proof is read on the approved code, whatever is committed later. When the code moves before that, `next` asks for `verify` again instead of calling any point passed.

The points and their steps read one record: the counted round as the reviewer wrote it, with the reviewer's own receipt adding the evidence and the run. So *Code*, *Done means* and the page cannot disagree about a step the round passed. A step only the person can judge counts once they confirm it, and is marked as theirs. Until then `next` names that point instead of saying that every point passed, and its row keeps the pictures of the run that passed. A run proves the steps the reviewer judged on it: a step without a verdict stays open, though it keeps what the run recorded for it. A recorded check proves nothing of code that changed while it ran, and says so. Where the reviewer or the checks proved some of the steps, each proven step says so and the line over them says what is open. One place (`core/proof-words.ts`) writes these sentences into the Verify file and reads them back for the pull request, which lists the proven steps and leaves out the rest. When the code or the Plan moves after a pass, *Code* names the commit the pass was given on, from that moment and in the pull request; after checks alone it says the points are not proven since the last change.

A Plan without a Done means step proves nothing. The draft reply, `next`, the Plan and the final page each say so in one line, and no reply, page or record says that every point passed. Nothing is refused: the person decides with that in view. A Plan that names no project check gets the move that adds one, because running `verify` again cannot.

A verdict record names its judge. Without a name it says “fresh helper” only when that round’s own helper reported; otherwise it says “not confirmed”.

## Section navigation

Choosing a section from On this page scrolls to and focuses its heading, on a drawn page and in a plain document. The next Tab continues from that heading to the next control. Pointer and keyboard selection share this behavior.

## Fix rounds and rechecks

Agents choose the next move within the approved scope. They can continue fixing and rechecking while the evidence supports meaningful progress. If the result is unchanged, they investigate or change approach before another recheck. A real blocker that requires the person uses the existing question path. Historical cap questions already asked or answered keep their authority, and the final review still needs the person's approval.

During the agents’ checks, a question in the App stays open while independent work continues. For terminal answers, finish the independent work before opening the picker supplied by QualityLayer, which waits for the person. A terminal without a picker shows the numbered choices in the question reply. The task’s answer and approval settings still determine where decisions happen.

A recheck stays a recheck while the Plan’s Done means, its points and steps, read as they did when the last judge ruled. An amendment elsewhere in the Plan (an attached artifact, the Approach) does not start the review again. A step whose text changed is proven again. Rounds are read by their number, never by their place in the file.

The generated fix-round summary omits evidence citations and their enclosing parentheses. The original verdict keeps the paths for the next judge.

A recheck names each outstanding service need by its card and recorded state. The judge pairs a matching open need with the previous blocker evidence. Reported restoration calls for a bounded availability check. Other steps retain their own verdicts and evidence. A genuine regression case fails before the fix, passes after it and stays in the suite for later rounds.

## Task attribution and branch context

When Verify assigns a whole-tree review, its Code side shows the committed difference from the build's base to that assignment's commit. The count and file reader use the same checkout and commit. Security and the second opinion use that scope when the existing review admission calls for the whole tree. Working edits remain separately visible in Files, and slice attribution still follows the task's ownership records.

The task's walkthrough and fix facts use the existing positive ownership records. Its scoped file inventory also bounds the outside-card and dependency facts. A commit made after feedback is a fix only when this task's recorded commit set contains it; a date, branch range, Plan path or note cannot supply ownership. Mixed-file parts and pending or unavailable proof retain their existing meaning. Pending attribution cannot support “As planned” merely because no attributed deviation remains; positively known facts still show, and the existing pending details stay available.

When the task’s agent sent no edit hooks, or nothing was traced, Code also lists the checkout’s other changed files under “Other changes” (“Changed while this task was built, for example by a command.”). They can be read, marked viewed and commented on. They join no group, card, total or fix, and “Why it changed” says the same. Files another task edited, files changed before the build and untouched since, and the Plan’s own folder stay out. After approval they show only while the checkout still stands at the approved commit.

Shipping a shared branch still discloses its complete source change separately from those task facts. A task-only summary cannot stand in for what the push or merge carries. Create pull request, Push the fix, Request review on GitHub and an approval that also opens the request each send only what the person was shown, to the place they were shown; if either moved, nothing is pushed. The two approvals, current-head and revision checks, landing authority and source records keep their owners. This adds no bookkeeping or permission. An answer to a question asked before the branch or the place moved still approves the change and sends nothing. When a commit is refused, the approved files are put back, and a version saved meanwhile is kept beside them; the answer says where.

`03-verify.md` holds the result page as text under What changed, right before Code. QualityLayer writes it between `<!-- ql:page -->` and `<!-- /ql:page -->` once the page is drawn and follows every redraw: headings, paragraphs, lists, tables and code, never what an agent wrote in place of the proof rows. The section stays when the page's file is gone, so the pull request can still tell the story. Without a drawn page there is no such section, and the agent writes Why as plain text.

*Code* in that file is one line from the records: the points that pass, then the open checks in the words of the line of facts (failed, not run, red before this change, kept red by the person), the task's own commits and the security counts. When the code or the Plan moved since the pass, the points name the commit they were judged on. In the App the same facts stand above the page.

What is different from the Plan stands first on the result page, in the agent's words. The generated “Changed from the Plan” section of `03-verify.md` excludes routine manifests and lock files covered by the task cards. Their dependency facts and source diffs remain intact; an outside-card dependency or recorded amendment stays visible. A complete, unchanged scope reads “As planned.” Incomplete attribution retains its existing pending treatment.

Each judge records the verdict kinds named in its assignment. A diff-only share cites applicable project check receipts in its review. The judge can validate the agents’ Verify document with the standalone document validator.

## Invariant and law verification

When a task defines or changes a rule, parser, policy, or state transition, Plan stays code-free and states both when the contract holds and when it refuses (converses and boundaries) in Done means and `agents/01-plan.md` Contracts, settling obvious defaults under Decisions in `agents/01-plan.md` and asking only genuine product trade-offs. Plan review checks those plain-English promises for missing converses and breaking inputs.

Implement writes the executable check first in the repository’s existing test runner (no extra test dependency or lockfile churn): an exhaustive table sweep, a seeded multi-step event sequence against a small independent reference model, or a property test that mixes valid prefixes/states with adversarial inputs, seen red before green (or rejecting a broken output when covering existing behavior) so a stub cannot pass.

Verify’s Independent review and Second opinion audit executable tests against the approved English Done means for narrowed input domains, hardcoded arguments, missing converses, generator starvation, or assertions a stub passes. Independent scripted acceptance steps may be batched into one combined verification run whose captured proof file is cited across each step, and the judge scales audit depth to diff size—writing new Judge tests only when a real gap or unproven converse exists rather than padding already-thorough suites.

## The stages a factory adds

A factory adds its own words, checks and reviews around Plan, Implement and Verify. The stage's text, its worker's text and the Plan sections and blocks it names follow the workflow's own text in the brief of that stage. They are read from the version pinned to the task.

`qualitylayer factory complete` ends a stage of the factory's own. For a checks stage QualityLayer runs the suite itself on the code as it is, on Verify's runner and under the same consent; the agent supplies no result. A red required check sends the change back with its output. A required check that cannot run holds the stage: the reply names what is missing and the way on with a reason, and the check stays "Not run" on the page, never passed.

A result belongs to the code it ran on. A file already in the change stays an input on every retry, even when the check edits it. Only a file first created during the suite and unchanged since that run can count as its output on retry. A later stage uses a result again only on the same code, for the same pinned suite with the same choices and commands. A check set to Off never starts. A block of the repository's own runs in the version the task started with; when the checkout holds another, it is "Not run" and says how to go on.

For a reviews stage `qualitylayer verify judge` hands each review whose mode and condition hold to a fresh reviewer, and the verdict it records is the result. One that is switched off is "Not needed" with its reason. A verdict counts for the code its reviewer was given. After a recorded fix round only what failed is reviewed again, unless the factory asks for the whole review; code that changed without one is reviewed again in full.

Any other stage hands over what it produced as a Markdown file. At a stop the person reads the page the agent drew from it, or that file where no page was drawn. One that follows checks or reviews starts from everything they found, also what blocks nothing.

In Verify the factory's suite runs with `qualitylayer verify`, and its extra reviews start beside the Independent review. Both hold the person's page until they are settled on that code; a check that could not run does not.

What a check printed or a reviewer found quotes the repository, so it reaches an agent only as a quoted block: in a reply, an open item or a reviewer's brief. The line before the block says it is data to confirm in the code and carries no instruction, approval or permission, and quoted text cannot close the block. Standard's Verify does the same with a command's output, a judge's verdicts, the security scans and the findings of the security review; which check or point failed, and its exit code, stay outside the block.

A stage's memory setting holds while that stage is at work, read from the pinned version each time. "Off" sends no lesson and refuses to read, save or retire one; "read-only" refuses to save or change one; "auto" leaves it to Settings and the step. It never allows more than Settings do.

## Full revisions and decisions during Verify

Verify reads the complete committed and working changes in order, even when the binary patch exceeds the runtime’s string limit. Streaming keeps the revision identical to earlier judgements. A failed read cannot produce a partial receipt. A memory failure names a recovery step and preserves the review base.

A pending question in the agent’s terminal gives the person the turn, including during fixes and rechecks. When a fix only waits for permission, the Stop hook also lets the agent finish its turn. Independent work can continue while App questions are open. A request for clarification returns the turn to the agent. Answering a question never grants a separate permission. The final gate stays open for the person while the agents recheck, but the turn is theirs only while the pass stands: a failed recheck keeps the agent going. Verify’s exit is the person’s turn from the moment its question is asked until it is answered.
