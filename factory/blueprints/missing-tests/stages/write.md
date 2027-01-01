# Write the Tests

**You owe:** the fewest tests that catch every gap you found, in the project's own style and beside its other tests.

1. A test says what has to be true for the people who use the code, not how the code does it.
2. Put the fault back in and see the new test fail, for that fault and no other reason. Take it out and see it pass. Keep both results for the page.
3. Change tests only. Code that cannot be tested as it is stays as it is, and the page says so.

A test that fails on the code as it is has found a real bug. Do not bend the test and do not fix the bug: leave that test out and put the bug first on the page, with the input that shows it.
