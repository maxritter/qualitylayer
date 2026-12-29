# Working-tree ownership

The agent leaves every change in the working tree. A request to fix something is no permission to commit; the person decides when to commit. QualityLayer never prescribes a commit to record a start, prove a fix, answer feedback or get round a refusal, and it leaves staged work alone.

One rule says whose an uncommitted file is (`taskFiles` in `src/core/git/task-change.ts`), for the checks, the reviewers, the Code side and the commit of a pull request:

- Everything that changed is the task's, whoever wrote it: an edit, a shell command or a generator.
- Left out is only what is surely not the task's: older than the task and untouched since, or exactly as another task's session left it.
- A file without a known author stays in and is named as such, also before a commit.
