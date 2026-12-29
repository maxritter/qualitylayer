Draw the pull request for a colleague who never saw the Plan: short, high level, about what was built and tested. The person judges the finished change from it, and its words become the pull request.

Open with what people can do now and why it matters. Then show the strongest evidence from the running product: screenshots taken while testing, its real output or a measured comparison, each with a sentence on what it shows, before beside after where something changed. Where it is not obvious how it works, one simple diagram of what was built.

**Checked** is one short table: the tests and the run in the real product with their results, code health, security, each review with what it found and what came of it once it is in, and what did not run. One line above it names the agents and models that built and reviewed the change. **Where to look** gives the size in source and in tests, and the few files worth reading closely; `data-ql-code="<changed file>"` on a part opens that file in Code. **For the reviewer** holds what somebody may disagree with, what differs from the Plan and why, known limits, and what has to be merged first.

Leave out what this change does not have. The proof of each agreed result stands under the page, from QualityLayer's records.
