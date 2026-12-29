# After the approval, and what an agent never does by itself

At Shipped, `next` points to `ship`, without assuming that a pull request exists. The `ship` reply says how the change is delivered: with `only` and `commands` it ends locally; an approved pull request follows its checks.

- **Archiving:** inside an agent's session `qualitylayer task archive <task>` needs `--asked "<the person's exact words>"`.
- **Taking over:** a session never takes another session's build unless the person asks for it. The refusal names no command that would.
- **A refusal** that cannot be settled honestly is told to the person, and the turn ends. The agent edits none of QualityLayer's state files and amends no commit to get round it.
- **Two tasks on one file** in one checkout get a note. It holds nothing up.
