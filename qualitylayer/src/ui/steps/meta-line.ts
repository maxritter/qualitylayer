/**
 * The line under a stage's title, one grammar everywhere: `<state> · <when> · <what it needs from you>`.
 * A part a stage has none of is left out.
 */
export const metaLine = (
  state: string | undefined,
  when: string | undefined,
  needs: string | undefined,
): string =>
  [state, when, needs]
    .filter((part): part is string => part !== undefined && part.trim() !== "")
    .join(" · ")
