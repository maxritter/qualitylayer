## Draw the page

The person will use `artifacts/{page}.html` for this: **{ask}**

{shape}

Read `qualitylayer artifact guide` once this session, then start with `qualitylayer artifact new {page}`; in a later round, change only what moved. Draw it in the project's own look, as you would an artifact they had asked you for.

The App shows the whole page, light and dark: no viewport heights, nothing fixed or sticky. The page may go to other people, so keep local paths, session details and agent notes out of it. What drawing shows to be wrong in your work, fix there first; a choice it opens, ask before you hand over.

QualityLayer understands these marks:

- `data-ql-view="<caption>"` on each view of a switch, so a printed copy shows them all.
- `<pre class="mermaid">` is drawn in the reader's theme, so set no colours in it; the element around it can give it the product's `--page-accent`, `--page-ground`, `--page-text` and `--page-muted`. Use one only where it explains more than a screen or a sentence, three at the most. `:::focal`, `:::new`, `:::changed` and `:::removed` mark a node; `<br/>` starts a quieter second line. `%% A: …` is what a click on node A says, `%% 2: …` on the second message of a sequence. `end`, `style`, `class` and `default` cannot be node ids.
- `<img data-ql-evidence="evidence/<file>">` shows a screenshot `qualitylayer evidence` recorded.
- `data-ql-code="<changed file>"` on a part opens that file in Code.
- `<section data-ql-proof></section>` stays empty at the end: after the build QualityLayer puts the recorded results there.

Run `qualitylayer artifact check {page} --render` and follow its `next`, all before the command that hands this stop to the person.

If you cannot draw here, write the same in plain words under *Approach* in the Plan, under *Why* in Verify, or in the file you complete the stage with.
