# Make the Change

Make the smallest change that does what was asked, with a test that fails without it. Decide open points yourself and write down each decision in one line. When the change turns out to be large, risky or a matter of taste, stop: run `qualitylayer task abandon` and tell the person that it needs a supervised factory.

Name the project's own check commands (tests, types, lint) on this line of the task's `01-plan.md`:

`**Project checks:** ` followed by each command in backticks.

The text this stage ends with is what the person reads first. One line says where and what is different now, such as "The Tools page lists the tool that is due next at the top". Then at most two sentences: a decision they would want to know, or an example with real names. The checks and the files stand beside it, so leave them and your tests out.
