# Find the Gap

**You owe:** one place, and the faults in it that no test notices today. Or nothing, when there is none worth a test.

1. The request may name a place. Otherwise run the project's tests, with its own coverage command where it has one, and list the code people rely on most: money, data that is written, rights, dates, what comes from outside.
2. Take the place with the weakest tests and try two to four faults somebody would notice there: a wrong sign, a missing limit, a check left out. Put each in, run the tests, take it out again. Green with the fault in is a gap.
3. Coverage alone proves nothing: a line can run without anybody looking at its result.

Leave the code as you found it. Write down each fault, and whether a test caught it. Every fault caught in the places that matter most? Then there is nothing to do: say so, and write no test for the sake of one.
