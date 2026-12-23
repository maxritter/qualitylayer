# Reproduce

Make the bug happen before anything changes. Do not edit production code in this stage.

1. Read the report, logs and linked issue. Find the code path in the repository.
2. Run the smallest thing that shows the failure on the unchanged tree: an existing test, a one-off test command, or a short script outside the repository. Prefer a command the regression test will reuse.
3. Record the exact command, its red output (trimmed to the lines that matter), the expected behaviour and the actual behaviour in the file you complete the stage with: the person confirms the reproduction from it.

If it will not reproduce after three honest attempts, say what you tried and what you need (data, an environment, an account) in one question. Never guess a root cause from code reading alone.
