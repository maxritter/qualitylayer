# Verify & PR

The result's page charts old against new (over time where rows have a date), with the totals, the difference by reason with one real row each, and the largest changes. The figures are in `.qualitylayer/compare/result.json`. If nothing could be compared, it says so at the top.

Recalculating stored history is separate work, which the page names: this task writes to no production data. It names `compare.json` in a few words: with it anybody runs the comparison again. The pull request takes its text from the page and waits for confirmation.
