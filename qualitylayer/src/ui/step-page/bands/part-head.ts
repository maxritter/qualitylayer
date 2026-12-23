// What a factory's page changes about a part's heading: QualityLayer's part under another title keeps
// its Standard heading in the file, which a comment and a jump go by, and a section drawn as Standard
// draws it may carry the author's mark.

import type { LucideIcon } from "lucide-react"
import { createContext, useContext } from "react"
import { headingSlug } from "../../../core/docs/anchor.ts"

export const PartHead = createContext<{
  anchor?: string | undefined
  file?: string
  icon?: LucideIcon
}>({})

/** The section of the file that a heading's words stand in. */
export function usePassageSection(title: string) {
  const { anchor, file } = useContext(PartHead)
  return anchor ?? headingSlug(file ?? title)
}

export const usePartIcon = (standard: LucideIcon) => useContext(PartHead).icon ?? standard
