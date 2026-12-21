# Fix

1. Write the regression test first. Run it and keep the red output: it must fail for the reason in the root cause.
2. Apply the smallest fix from the approved Plan. Stay inside its blast radius.
3. Run the regression test again (green), then the project's own tests, lint and types.

A fix that needs a different approach than the Plan goes back to the person as a Plan change, not into the code.
