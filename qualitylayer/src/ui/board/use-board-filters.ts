import { useRef, useState } from "react"

/** What the Board's header narrows the lanes to, and the field that gets the focus back on a reset. */
export function useBoardFilters() {
  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState("all")
  const field = useRef<HTMLInputElement>(null)
  return { search, setSearch, filter, setFilter, field }
}

export type BoardFilterState = ReturnType<typeof useBoardFilters>
