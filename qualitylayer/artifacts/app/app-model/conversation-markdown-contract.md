# Recorded Markdown checklists

Tight and loose task lists retain one disabled checkbox for each recorded task. A checked task stays checked; an unchecked task stays unchecked. Paragraph breaks and additional paragraphs remain in the task's text. The Markdown marker `[x]` or `[ ]` is represented by that existing checkbox, never repeated as visible prose. These remain read-only records, with no task-toggle action.

The task's text flex child has `min-width: 0`, so the existing filename chip can shorten within the available text column. Its full path remains in the tooltip. At 320 and 520 px sidebar widths, task text and its focus outline remain inside the Conversation viewport; only the existing table/code tracks scroll horizontally. The 320 px comparison independently confirmed this flex minimum as the cause of the long-path overrun.

The canonical `conversation-markdown.html#root` uses the current production App, Conversation and `Say.tsx`, through the shared App demo bundle (`current-demo.build.ts`). Only its in-memory native records become a formatting example with a loose task list and a second paragraph containing a long file path. No component source or shell is redrawn. `Inline.tsx` omits the lexer's inline checkbox token because the parent list already owns its checkbox. Raw HTML stays text, unsafe links keep their labels without executable targets, and file/commit actions retain their existing behavior. The model's other formatting sample uses the same list markup.

The exact two-item blank-line regression failed against the saved preimage; all 16 component checks passed with the narrow repair. Source-backed comparisons then passed at 320/520 px in both themes, including the long path, visible file-focus outline, read-only checkbox states, bounded table keyboard scrolling and whole shared shell. Evidence: `combined-audit-2026-10-30/opus-model-code-review/fix/render-final-stable`, `stable-receipt.json` and `geometry-diagnosis/result.json`. The existing approved formatting direction is unchanged. This is source/model evidence; installed-candidate qualification and the requested native visual opinion remain separate.

Fable's subsequent header finding superseded only that comparison's native-shell coverage: its raw demo API omitted Notifications. The current preview uses the existing `asNativeShell` adapter. Sixteen whole-header checks across Plan, approved Review, Markdown and the canonical model pass at 1440/1024 in both themes. See `header-parity/` and `header-receipt.json` in the same evidence folder. Body/checkbox/320 px geometry evidence was retained, not repeated as a new native-session result.

## Temporary images in Conversation

For an image path in a system temporary directory, show its filename, a copy icon and **Copy path**. The full path stays in the tooltip. Click or press Enter to copy the path and see **Copied**. If the clipboard is unavailable, select the path in a read-only field beside the message. Keep the person in Conversation. A path in agent text grants no access to the file, including on a connected machine. Only verified attachments offer the existing image viewer.

The formatting example in the App Model and demo includes a temporary screenshot alongside normal file actions. Task documents still open in the reader, and project paths still open in Code.
