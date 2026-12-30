# Code

`review-files.html` mounts the App's Code tab (`src/ui/review-workspace/`); the Workflow model's `code.html` shows it beside a stage.

## The list and the files

- Code is one tab after the steps, the same from every stage, as soon as a file has changed. Esc or a click on a step leaves it.
- The list holds the changed files by path, each with its checkbox, its folder, its name and its counts. Files with a finding that needs the person come first. Generated files are folded. A filter narrows the list by words in a path.
- Mark all viewed and Reset viewed act on the files in view and name them when a filter is on. Viewed says what was read at that version of the file; it approves nothing, and approving marks nothing viewed.
- The row of the steps holds how much is viewed, the previous and the next file, and one menu, **View**: all files or one, Diff or Full file, Split or Unified, Source or Rendered for Markdown, and the file tree. Until the person chooses, a column under 860 px is unified and a wider one split.
- A file shows one difference, from the start of the task to now. An edit by another person or session in between stays its own part. A commit of the same text keeps the Viewed mark.
- The file that is open stays as it was. A line says how many files have a newer version, with the button that shows them.
- A path that is not part of the change says so: "hook.ts is not part of this change."

## Words on a line

- A comment on a line goes to the builder at once while agents work and is kept for its next step. At a stop it waits and goes back with the decision.
- An open finding reads "agents are on it" while agents work on the change, "needs you" where a decision takes it and "open" where nobody works on it (`stop-states.html?state=fixing`, `?state=finding`).
- For a reviewed pull request the viewer reads the exact reviewed range, with each drafted comment on its line.

## From the page to its code and back

A part of a drawn page that names a changed file carries a Code tag with the file's name; a click opens that file here. The file's header leads back with Shown in the result, or Shown on the page before the result exists (`stop-states.html?state=code`).

## Reading and limits

- One read of the change serves the tab, the list and the viewer. A read that finds a changed revision takes the newest one instead of failing again.
- Opening a file reads its exact immutable parts in bounded pages of 128 diff processes and 4 MiB of saved source. A file with more parts stays readable through further pages; a changed revision asks for a fresh read and never mixes versions.
- Full file binds a working side to the file actually opened: replacing a folder or routing a path through a symbolic link cannot put another file's bytes in its place. Deleted and original sides use their exact base blob.
- Unknown line counts are left out; they never read as zero. A stale or missing version is unavailable and never replaced by the working copy.
- Markdown is sanitized, raw HTML is escaped and source media is left out. Line comments stay on the source.
