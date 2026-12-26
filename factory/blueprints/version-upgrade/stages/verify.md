# Verify & PR

Draw the page before you run `qualitylayer verify judge`: the reviewer is only handed a page that exists by then. It shows the versions before and after, the table from the first page with each old result marked kept or its new one accepted, the code that had to change, and how to go back. It names any use of the package that the inputs do not reach, and what the two scans found, with whether the upgrade brought it. If nothing could be compared, it says so at the top. Where differences were accepted, `.qualitylayer/compare/` holds the old and the new output.

The pull request takes its text from the page and waits for the person's confirmation.
