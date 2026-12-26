# Verify & PR

Draw the page before you run `qualitylayer verify judge`: the reviewer is only handed a page that exists by then. It shows old against new on the same workload with the numbers Compare recorded (`qualitylayer factory runs --json`, under `checkRecords`), the profile or query plan before and after, that the results are identical, and what the fix costs. It says that this was measured on this machine and not in production, or, if nothing could be compared, says that at the top. The pull request takes its text from the page and waits for the person's confirmation.
