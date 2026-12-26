# Agree on the Numbers

Settle what the numbers should be before any code changes. The repository stays as it is in this stage.

- **The rule** as it is today and as it will be, in one sentence each.
- **Worked examples:** five to eight real rows. Today's value comes from running the code; the new one you work out from the input and the new rule. Pick the rows where the two rules part, the awkward ones first.
- **What the request leaves open:** look through the data for cases it does not mention. Each one that changes a number is a question, with a real row, the value under each answer and what you recommend.
- **The frame:** what must not move, who reads this output, directly or through another table, and the input both versions will run on, small enough to list every row that moves. If none is on this machine, ask for a sample. Mask personal data in it first, because its rows end up on the page, in tests and in the pull request.

The page is for someone who knows the business and reads no SQL, so that they can correct a number. It shows both rules, the worked examples, a small picture of the reports and tables that read this output, and what stays the same.
