/** How much a Plan promises, beside its closed list. */
export const agreedResults = (count: number): string =>
  count === 1 ? "1 agreed result" : `${count} agreed results`
