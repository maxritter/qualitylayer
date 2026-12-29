// A task in Verify, judged and passed, whose records hold everything the walkthrough of its change
// draws from: cards of two slices whose proof order places each Done means step, three points (one
// only the person can confirm, attested), build notes with decisions per slice, a Plan with its
// out-of-scope line, a passing round of Verify, and the agent's sections of `03-verify.md`. The
// committed change (`walkChanges`) holds the slices' files and one file another session committed.

/** The sections the agent writes in the people's file, by heading. */
export const WALK_AGENT: Record<string, string> = {
  Why: "The CLI could not say which build runs, so users could not report one.",
}

/** The line the agent adds under QualityLayer's own Code line: where to start reading. */
export const WALK_START =
  "Start with `src/main.ts`, where the flag is matched before any subcommand."
