## Draw the page

At this stop the person reads one HTML page from top to bottom: `artifacts/{page}.html`. It is for this: **{ask}**

**The bar:** someone who does not know this code reads it once and can explain it to a colleague. They would notice if something was wrong.

- **Tell it on one real case** from this project, and carry it through the page: its screen, its output, its record, its numbers.
- **Show before and after** of everything a person or another system sees. Draw or capture the real thing, never describe it. Give a wide screen a switch between the two, each side marked `data-ql-view="<its caption>"` so a printed copy shows both; put small things side by side; show a measured change as bars with both numbers. Mark what is new, and make it work when it can be clicked. After a build, the built screen is always a screenshot, never a drawing: `<img data-ql-evidence="evidence/<file>">` shows one that `qualitylayer evidence` recorded. Where none can be taken, say so. Give a part `data-ql-code="<path of the changed file behind it>"`, and a click on it opens that file in Code.
- **Draw how it works** in a few plain steps, with the new part marked. Explain a term the first time.
- **Say near the top what the person decided,** and after a build **what is different** from what they approved. Say **what is left out,** with the reason.
- **End with an empty `<section data-ql-proof></section>`.** QualityLayer writes *How we prove it* there from Done means, and the results after the build. Never write those rows yourself.
- **Leave out what only agents need:** commands and steps that run or test it, file lists, review rounds, your own decisions. They go into the agents' file, or into the file you complete the stage with. The page may go to other people, so it names no folder of this computer, no session and no agent note.

Choose the sections, their order and their form yourself, on the ground, text colours and type the page starts with: they follow the person's theme, and the project's own look belongs to the screens you draw. Size follows the change: a small one fits on about one screen, a large one gets what it needs and nothing twice. Invent nothing: run it, read it, or say that it is an example.

If drawing or measuring shows that something in your work is wrong, fix that first, or ask when only the person can decide. The page never hands over a known problem as finished.

Start with `qualitylayer artifact new {page}`; in a later round, change only what moved. The App shows the page at full length, light and dark, so use no viewport heights and nothing fixed or sticky. Run `qualitylayer artifact check {page} --render` and follow its `next`, all before the command that hands this stop to the person: they are called once the page stands.

If you cannot draw here, nothing waits for the page: write the same in plain words under *Approach* in the Plan, under *Why* in Verify, or in the file you complete the stage with.
