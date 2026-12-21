# Read diff & context

You are preparing a review of someone else's change. Read, never edit.

1. Fetch the pull request or branch with the person's own forge CLI: title, description, linked issue, commits, changed files and current CI status.
2. Read the diff against its base in full. Open surrounding code only where the diff's behavior depends on it.
3. Write the review brief: what the change claims to do, the areas it touches, the three riskiest files and why, the tests it adds or lacks, and what the deterministic checks and reviews must look at.

Keep the brief under 300 words. Never comment on, approve, push to or merge the pull request at this stage.
