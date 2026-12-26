# Run the fresh reviewer and collect its verdicts

Start the reviewer(s) on their exact `brief_file`, `model` and `effort` (following any no-file-change rule). Start any `reviews` (Second opinion) and split `helpers` (one per share + diff) in parallel; judge on none alone. If `then_do` names a missing share, restart only those reviewers.

- **While it works, leave the checkout and project checks alone.** Queue fixes and inspect evidence while waiting; apply fixes only after collecting verdicts. Report any change to the assigned code and recheck it.
- **Waiting on a background reviewer or helper with `minutes`:** if your harness has a one-shot wakeup timer or watchdog, arm one for the same `minutes` (cancel it when the reviewer replies), so a hung reviewer is noticed and nudged instead of stalling silently.
- **When finished**, record returned no-write reviews/verdicts verbatim, then run the reply's `then_do` to validate them and follow its next move. Verdicts and evidence files stay as the reviewer supplied them (editing a proof file expires its verdict; changed code/Plan needs a new assignment). Added tests stay unstaged in the working tree for the person.
- **If the reviewer stopped early**, follow up with that same agent; never start a duplicate reviewer for an idle worker. Never invent its verdict or turn a FAIL or MISSING into a PASS.
- **An `environment:` blocker** is cleared once after the round (fix it yourself, or open `qualitylayer need "<what to set up, and why you cannot>" --for T<n>`). Never send another reviewer into an unchanged blocker.

With no subagent tool available, launch a separate headless agent process on `brief_file`; only if no fresh process can run, follow the brief yourself, label the judge as the build session, and tell the person it was not independent.
