# My pull requests

For each of my pull requests in this run:

1. **Red build:** read the failing log, reproduce locally, fix the cause in the PR's worktree. A flaky test is not "fixed" by a retry: say so and escalate.
2. **Merge conflict:** rebase onto the target branch and resolve; when a resolution changes behaviour, escalate instead.
3. **Review comments:** fix what is clearly right; draft a short first-person reply for each thread, including the ones you did not change code for and why.

A push happens only after the pre-push checks and the review of the fix passed on that exact tree. Whether it then waits for the person or goes out on its own is this machine's prPolicy and standing grant, never your choice. Never merge or push anyone else's branch.
