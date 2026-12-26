// The bar around the page that takes the reader's tools, where the page stands in one.

import { type RefObject, useLayoutEffect, useState } from "react"
import { useClaimReaderBar, useReaderBarSlot } from "../sidebar/ReaderBar.tsx"

export function useReaderBarHost(page: RefObject<HTMLDivElement | null>) {
  const bar = useReaderBarSlot()
  const [barHost, setBarHost] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const around = bar?.element.closest(".rs-crumb")?.parentElement
    setBarHost(
      bar !== null && around != null && page.current !== null && around.contains(page.current)
        ? bar.element
        : null,
    )
  }, [bar, page])
  useClaimReaderBar(barHost !== null)
  return { bar, barHost }
}
