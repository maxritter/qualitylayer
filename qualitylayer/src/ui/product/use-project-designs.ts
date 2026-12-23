import { useEffect, useState } from "react"
import type { ProductDesignClient } from "../api-product.ts"
import { errorText } from "./error-text.ts"

export type ProjectDesign = { name: string; title: string }

/** The project's own designs; undefined until they are read. `fail` takes why they could not be. */
export function useProjectDesigns(
  client: ProductDesignClient,
  project: string,
  fail: (reason: string) => void,
) {
  const [designs, setDesigns] = useState<ProjectDesign[]>()
  useEffect(() => {
    let current = true
    void client
      .listDesigns?.(project)
      .then((result) => {
        if (current) setDesigns(result)
      })
      .catch((cause) => {
        if (current) fail(errorText(cause))
      })
    return () => {
      current = false
    }
  }, [client, project, fail])
  return designs
}
