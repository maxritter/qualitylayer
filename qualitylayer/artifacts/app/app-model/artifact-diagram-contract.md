# Diagram comments

A comment on a Mermaid node stays with that node when the artifact redraws. The pin moves to the node’s current box. The comment keeps the label and revision from when it was written.

If the node is deleted or its identity becomes ambiguous, the comment stays in the rail with its original label, revision and “Target missing”. It has no pin on the current page.

Node identity comes from the Mermaid source ID within the authored diagram or section. A single unnamed diagram can use the page as its scope. Give neighboring diagrams distinct HTML IDs when they would otherwise share a scope. Ordinary clicks can still open a node’s details, and text remains selectable outside Edit.
