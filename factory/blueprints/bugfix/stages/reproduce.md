# Reproduce

Make the bug happen before anything changes; edit no production code.

1. Read the report, logs and linked issue, and find the code path.
2. Run the smallest thing that shows the failure: an existing test, a one-off command, a short script outside the repository. Prefer one the regression test can reuse.
3. In the file you complete the stage with, record the command, its telling output, what should happen and what does. The page shows only what someone does, sees and should see, in the product's words.

If three honest attempts do not reproduce it, ask once for what you need (data, an environment, an account). Never guess a cause from reading code.
