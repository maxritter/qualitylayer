# What counts as proof

One command finishes a build: `qualitylayer done` (`src/core/done/done.ts`). It moves the task to Verify, proves what QualityLayer can prove itself, names what is missing, hands out the reviewers that are due and opens the person's review. Called again, it repeats only what is older than the code. The first proof moves the task to Verify by itself.

## Its order

1. **The person's open comments and requests** are named with whatever else is missing; each one needs an answer.
2. **The independent reader starts with the first `done`**, before the checks; the Security review waits for the scans it reads. The project's checks and scans run side by side meanwhile, then each point whose command is older than the code. Code health is shown and holds nothing, unless a factory's author requires it.
3. **The reviewers that are due** start together. `done` waits for all of them and names what they want changed.
4. **A page that is broken or older than the code** is named, and can be left with a reason. No page is required; one that is missing on a big or sensitive change is asked for as the reviewers start.
5. **What only the person can supply** is asked once all else is done.
6. **The review opens.** `verify_result` is written there and nowhere else (`open-review.ts`), so no other command can open it past an open finding.

Nobody is asked whether to go on, and Standard sets no limit on the rounds. A factory's own setting can.

## A project check

- Only the commands under `**Project checks:**` in the approved `01-plan.md` count. A command the approval does not cover does not run until `plan amend` records it.
- A result belongs to the code it ran on. Changed code means it runs again; a commit alone does not. A check during which the code changed proves nothing.
- A red check is the agent's to fix, also when it was red before the task. One that truly cannot be fixed gets a reason: `done --leave "check:<command>" --why "<why>"`. Nothing passes by it: the review shows it red, with the reason, and says whether it was red before this change, is new with it, or cannot be compared. The reason covers what failed then; a new failure needs its own.
- A scan or code health that could not run is named with its reason and never counts as passed. It does not hold the review. The agent tells the person when the review opens.
- A scan fails only on what this change brought. An agent clears a code health finding only as a misreading (`--false-positive`); keeping new debt is the person's decision, in their own terminal. A reason covers a code health hint by its rule, file and function, so it stays when only the count changes; a security finding by the text of its lines, so another secret there is a new one.

## A point of Done means

Its state is read from the records (`points.ts`), never from the agent's word:

| State | When |
| --- | --- |
| Proven | A fresh reviewer passed it; or a command QualityLayer ran itself is green on the code as it stands (`evidence add --point <n> -- <command>`); or a recorded picture of the product shows it |
| Failed | The reviewer failed it, or its command is red on this code |
| Not shown | Nothing shows it. A text file the agent brought is kept and named, but proves nothing |
| Yours to confirm | The reviewer says only the person can judge it. Their word makes it Confirmed by you |

- A picture from before the last change still proves its point. The row then says “Proven earlier” and where the picture is from, never a bare “Proven”.
- A reviewer's fail outweighs a green command and a picture.
- Proof is kept with the point's words. Reworded or renumbered, the point has none.
- A point can be left without proof, with a reason (`done --leave "point:<n>" --why "<why>"`). It then reads as what it is, with “Left open” and the reason, and never as proven.
- The approval cannot open for a Plan without a numbered point under Done means.

## Who reads the change

`risk.ts` holds the rule for Automatic. Tests, docs, lockfiles and generated files do not count.

| The change | Reviewers |
| --- | --- |
| Touches a sensitive path, steers an agent, a hook or CI, or its Plan names a trust boundary | Independent review, and Security review unless security scans are off |
| More than 8 files or more than 400 lines | Independent review |
| Anything else | None |

Always and Off in Settings go before the rule for the Independent review; a task's own `+security` or `-security` for the Security review. A second opinion and a factory's own reviews have their own settings. Whoever read once goes on reading, also when a fix made the change small.

- **Fresh.** The reviewer wrote none of the change. It gets the agreement, the change, what is recorded for each point and the factory's own focus. It may add a test; it changes nothing else.
- **One answer.** It hands in plain text once, with `qualitylayer verdict <review>`: a line for each point (pass, fail or for the person), then the bugs, or that there are none. The answer is kept whole under `records/`. `bugs: none` passes, whatever notes stand beside it. One that names neither a bug nor that there is none is not recorded: the reviewer hands it in again, and in a factory it counts as not run.
- **What holds the review.** A failed point and each bug of the Independent review; critical and high findings of the Security review; each finding of the second opinion until it is answered. A finding can be left with a reason. A finding counts as fixed once a file it names changed, or with `done --fixed "<id>"`; a point that failed needs a proof named after that. A second opinion that ended without an answer holds nothing, and the review says it is missing.
- **The change is read once.** A fix is proven by a test and calls nobody back; the agent decides itself whether somebody reads again. Read again by themselves are only sensitive files that changed, by the reader they concern, and a larger piece of work the person asked for since (a new point of Done means with many new lines or files). The review names every file that changed after the last reading. In a factory a pass stands: only who failed looks once more, and after the last round nothing serious opens the review without a fix or a reason.
- **Only its own work.** Files that only other sessions committed meanwhile are left out and named; where no record settles whose a commit is, the reader is told.
- What a check printed or a reviewer wrote quotes the repository. It reaches an agent only as quoted data that carries no instruction and no approval.

## What the person reads

- While agents check, the points stand beside the list as **What it must do**. At the review **How it was proven** stands under the page as a count, with a row for each result that is still open; a click shows those that hold. A row opens the reviewer's words, the pictures and the output.
- Whatever is left open stands with its reason in the facts, `03-verify.md`, the agent's reply and the pull request. A smaller security finding holds nothing up and is shown too. The pull request, which others may read before the fix, only counts what is about security, whoever found it: `bug security …`, or it names a sensitive place. The reason it was left for stays with the task too.
- A review of an empty change says that nothing was changed. `done` in another checkout that holds another version of the same file goes on there and names the files that stay behind.
- The facts are computed once on the server (`core/stop/facts.ts`): how much is proven, which checks failed, did not run or are red. The App, the agent's reply, exports, `03-verify.md` and the pull request use the same ones.
- When the code or the Plan moved after the pass, the facts say so in place of the count, and `done` checks it again. An approval given meanwhile stands and names what had been checked.
- After the approval the proof is read on the approved code, whatever is committed later.
- The pull request says how much is proven, and lists what is left open. Hints on size and complexity that stay are one entry with their number and the reason most of them have.

## A factory's own stages

`qualitylayer done` also ends a stage of the factory's own and goes on with the next checks or reviews stage in the same call.

- **Checks stage:** QualityLayer runs the suite itself. A red required check sends the change back with its output. One that cannot run holds the stage until the agent gives a reason (`--not-run "<why>"`), and stays Not run.
- **Reviews stage:** each review whose mode and condition hold goes to a fresh reviewer. One that is switched off says Not run and where it is off. Not needed, with its reason, is only for a review that had nothing to do.
- **Any other stage** hands over what it wrote with `--output <file>`.
- **In Verify** the factory's checks and reviews run beside the project's own and hold the review in the same way. Code health that the factory requires nowhere holds nothing: its hints stand among the smaller findings. The security scans hold the review whatever a factory says.
- A result is used again only on the same code, for the same pinned suite. A block of the repository runs in the version the task started with.
- A stage's memory setting holds while the stage is at work and never allows more than Settings do.

## Questions during Verify

A question in the App stays open while other work goes on. One in the agent's own picker gives the person the turn. Answering grants no approval and no permission. What needs the person, such as a sign-in or a right, is a recorded need and becomes one question.
