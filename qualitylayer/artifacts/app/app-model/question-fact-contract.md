# Choice fact integrity

Choice facts retain accepted text, including closing punctuation and Unicode, apart from the existing trimming of surrounding whitespace. The existing 200-character fact limit is reported before a batch is stored; a too-long fact is never silently shortened, and refusal writes no partial question. Existing saved clipped text is not silently reconstructed. This restores record integrity without changing the card's controls, layout or fact-count limit.

When one card combines questions from several open batches, it omits the batch-specific title and ahead text. Neither belongs to every question in that card. Questions keep their existing order and answer routing; each original batch keeps its saved wording. Once only one batch remains open, the card shows that batch's own title and ahead text again. This adds no header or control.

If another window answered first, keep that answer. The losing window sees the conflict
even as the card advances (question-choices.html?answer=conflict). Only the window that saved the
answer gets Answer sent and Undo. An identical retry has no second delivery or Undo.
