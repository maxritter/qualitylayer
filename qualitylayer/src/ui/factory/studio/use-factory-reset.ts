import { useEffect } from "react"
import type { FactoryRef } from "../../../factory-contracts.ts"

/** Switching factory: forget everything of the previous one before its replacement loads. */
export function useFactoryReset(
  { projectId, factoryId }: Pick<FactoryRef, "projectId" | "factoryId">,
  forget: () => void,
): void {
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the factory identity only
  useEffect(() => forget(), [factoryId, projectId])
}
