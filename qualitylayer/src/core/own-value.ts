// Looking a name up that someone else chose: a command's argument, a part of an address, an id or a
// word of a file. Browser-safe: no imports.

/** The record's own entry under that name; `constructor` and the like, which every object has, are none. */
export function ownValue<T>(
  record: Readonly<Record<string, T>> | null | undefined,
  name: string | undefined,
): T | undefined {
  return record && name !== undefined && Object.hasOwn(record, name) ? record[name] : undefined
}
