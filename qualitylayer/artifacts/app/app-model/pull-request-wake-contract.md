# Pull-request comment coverage

The existing Watch pull requests setting keeps the three daily technical wake-ups
and two comment-only wake-ups, the five-minute reviewer pause and the plan floor.
Comments remain evidence to read; they authorize no change, reply, push or merge.

A decided comment batch covers only the reviewer words actually observed. Its
coverage records their newest timestamp and the IDs at that timestamp, rather
than the later time spent deciding or delivering the wake-up. A new ID at the
same timestamp remains new. Coverage retains one timestamp boundary, not every
comment ever read, and survives pruning the forty-row display history.

An in-flight claim keeps its observed boundary until delivery settles. A failed
send releases that claim for retry; a successful or deliberately skipped batch
advances the durable boundary. Old version-one records without comment coverage
remain readable. App status reads do not consume the agent's own `pr watch`
notification state.

## Threads from outside the repository

A review thread with any comment by someone who cannot write to the repository
is held, whether that comment opened the thread or replied in it. Write access
is read as the GitHub approval reads it, with the person's own `gh`, once per
new commenter and pull request; definite answers (a permission, or GitHub's 404)
stay in `pull-request.json`. A lookup `gh` cannot answer (403, network) is not
kept: the commenter counts as outside and is asked again at the next read.
Review apps (GitHub's Bot authors) and the person's own comments count as inside
without a lookup.

A held thread waits in no Your turn, wakes nobody, and no agent-facing reply
(`review threads`, `next`, `pr watch`, the wake message) carries its words or
its id. The pull request card shows it under Reviews with why it is held, Open
the line and Hand to agent. The person's hand-over (the App, or `pr hand
<thread-id>`) is kept in `pull-request-handed.json` with the outside comments
the thread held then, each with a digest of its words; from then on the thread
is an ordinary one, and the hand-over is when it became new for the wake. A
later comment by someone without write access, or an edit of one handed over,
holds it again. A comment outside the threads is held the same way:
its row under Reviews has Open the comment and Hand to agent, and once handed
over it goes to the agent and leaves the card. `pr watch` marks as told only the threads the same
read gave the agent.
