export type CatalogEntry = {
  key: string
  kind: string
  id: string
  fragment?: string
  title: string
  text: string
  aliases: string[]
  related: string[]
  backlinks: string[]
  unsupported?: boolean
}

type Item = Omit<CatalogEntry, "key" | "related" | "backlinks" | "aliases"> & {
  links?: string[]
  aliases?: string[]
}

export type AddItem = (item: Item) => string
export const keyOf = (kind: string, id: string, fragment?: string) =>
  `${kind}:${id}${fragment ? `#${encodeURIComponent(fragment)}` : ""}`
export const joinText = (...lines: (string | undefined)[]) => lines.filter(Boolean).join("\n")
export const definition = (value: unknown) => JSON.stringify(value, null, 2)
