# Verify & PR

Draw the page before you run `qualitylayer verify judge`: the reviewer is only handed a page that exists by then. It shows old and new as one chart, over time where the rows have a date, with the totals before and after, the difference split by reason with the number of rows and one real example each, the largest single changes, and that everything else stayed the same. `.qualitylayer/compare/result.json` has these figures, with both outputs beside it. If nothing could be compared, the page says so at the top.

If stored history has to be recalculated, name it as separate work: this task writes to no production data. The pull request takes its text from the page, with the totals before and after, and waits for the person's confirmation.
