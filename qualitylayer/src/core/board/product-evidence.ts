import { productRef } from "../product/reference.ts"
import type { ProductResearchEntry } from "../product/schema.ts"

/** Legacy whole-record links stay whole. A specific claim never widens to its parent. */
export function researchEvidence(
  rows: ProductResearchEntry[],
  contextId: string | null | undefined,
  ref: string | undefined,
) {
  const [parent, claim, ...extra] = (ref ?? "").split("#")
  const record = rows.find((r) => productRef("research", r.id, contextId) === parent)
  if (!record || extra.length) throw Error("Select the original research in this project.")
  if (claim === undefined) return { text: JSON.stringify(record), title: record.title }
  const found = record.claims?.find((item) => item.id === claim)
  if (!found) throw Error("The referenced claim changed. Select the exact claim again.")
  return { text: found.text, title: `${record.title} · ${found.id}` }
}
