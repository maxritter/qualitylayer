// The states a page declares with `data-ql-state`: one shows at a time. With none asked for, every
// surface shows the same one: the state the section sits in, else the first the page declares. The
// viewer's bridge, a picture (`render-scripts.ts`), a frozen selection and an export all follow it.

/** The longest name a state is known by; a longer one is cut here everywhere. */
export const STATE_NAME_MAX = 40

/** The name a `data-ql-state` value is known by, or undefined when it names none. */
export function stateName(value: string | undefined): string | undefined {
  return value?.trim().replace(/\s+/g, " ").slice(0, STATE_NAME_MAX) || undefined
}

/** The state shown when none is asked for: the section's own, else the page's first. */
export function defaultState(
  declared: readonly (string | undefined)[],
  sectionState?: string,
): string | undefined {
  return sectionState ?? declared.find((name) => name !== undefined)
}

/** A state's name for a person: one cut at the limit ends at a whole word, with an ellipsis. */
export function stateLabel(name: string): string {
  if (name.length < STATE_NAME_MAX) return name
  const word = name.slice(0, name.lastIndexOf(" ")).trimEnd()
  return `${word || name}…`
}
