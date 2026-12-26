# Try the New Version

Try it in a temporary copy outside the repository, which stays as it is. Remove the copy when you are done.

1. Run the project checks and a few representative inputs on the old and the new version: real sample data that reaches the code using the package, and values on an edge, such as a tie in rounding, a missing value or equal sort keys. Use commands that send nothing and write nothing outside the copy, because later stages repeat them.
2. Read the release notes for what those runs touch. If the direct step fails, try the route through a version in between.

A result that changed while the tests stayed green is the person's decision: keep the old one or accept the new one. Ask it with a real example of both values and what you recommend.

The page opens with one line: is it worth it, and why. Below that it shows what broke when it ran, grouped by cause with the number of places, a before/after table of the results that changed while the tests stayed green, with the decision on each, and the route. If the old version no longer installs, it says that old and new cannot be compared later. If they do not want the upgrade, they archive the task, and nothing in the code has changed.
