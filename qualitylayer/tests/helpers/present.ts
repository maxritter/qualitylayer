/** The value a test expects to be there; fails the test, naming it, when it is missing. */
export function present<T>(value: T, what: string): NonNullable<T> {
  if (value === undefined || value === null) {
    throw new Error(`Expected ${what} to be present, got ${value}`)
  }
  return value
}
