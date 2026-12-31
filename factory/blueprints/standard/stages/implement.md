# Implement

Unless it is a small fix, cut the plan into slices before you write code: each one thing somebody can try on its own, from screen to data, with a few plain tasks as a checklist in `02-implement.md` (`## 1. <slice>`, then `- [ ] <task>`), without what a later stage does. The person follows it: tick tasks off at once, change them freely.

Build and test it as you would for yourself, in the running product where there is one, and leave the changes in the working tree. Fix what stands in the way, also a check that was red before. Stop only processes you started, by their id. Before a step that costs money or cannot be undone, let another agent read the code (`qualitylayer review ask`). What you decided you may change: say so with `qualitylayer plan amend --by agent --note "<what and why>"`. What they approved changes only with them: ask, then `--by user --asked "<their words>"`. If only the person can help (a login, a right), ask and go on with the rest.
