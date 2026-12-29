# Root cause

Trace the confirmed reproduction to the line that causes it. Keep the chain from input to symptom, with file and line, under *Decisions* in the Plan.

Then write the Plan: the smallest fix that removes the cause (not the symptom), the regression test that will be red before the fix and green after it, what else could break (the blast radius), and Done means. If the same cause can hit other call sites, list them and include them in the fix.
