# Product knowledge

The active Product determines which rules, stories, research and design records apply. Linking chooses one reviewed MakeKit folder and gives QualityLayer a read-only view. A separate editable import continues to use its local records after MakeKit changes. Compare can show the difference, and only an explicit apply, switch or relink changes the authority. A missing, changed or revoked folder gives the reader a recovery action. It cannot pick another folder with the same name or ID. Approved evidence keeps the revision it was given.

The project-scoped context, search and read commands share one catalog with the Product view. Each result names the source label, record kind, ID, exact fragment where present, revision, related records and links back. Results and continuation cursors are bound to the active copy and revision. A project change requires a fresh lookup. Component definitions remain readable when their renderer is unavailable. The catalog reads authorized Product records as data, and excludes raw recordings, arbitrary files and local source paths.

Agents use the existing stdio connection or the matching Product CLI commands. A call needs an authorized project from the client's workspace root or the current session's verified binding. A native client that omits workspace roots can use the checkout declared by its own startup hook and verified against the shared native process. A process serving several different sessions has to supply one workspace root. The stdio launch directory and the last product opened are insufficient. Product reads are independent of Memory settings. The tooling is read-only and available to native review sessions under the same project boundary.

Active views can refresh through existing view lifecycle events. Each consequential read reconciles the selected source with the on-disk files. The read service starts no background process or polling loop. A failed or overlapping save returns an actionable status and cannot replace approved evidence with a partial record.

A supported component read can include the same definition and dependencies used by the local component picker. The operations are data for a separate, authorized design edit. Only the chosen evidence excerpt can enter a Plan.

The shared Product search control retains the standard single-line 36 px height. Its 260 px preferred width belongs only to horizontal Library toolbars. Product map, Research, Design and component lists use the same compact field.

Sync keeps removed steps visible as “Removed from flow”. The original story, its criteria and its Board reference remain available. New steps never inherit a retired ID.
