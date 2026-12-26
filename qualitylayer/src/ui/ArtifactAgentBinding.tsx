import { useLayoutEffect } from "react"
import type { ArtifactFeedbackAddress } from "./artifact/feedback-api.ts"

/** Tells the shell which artifact the page in view shows, so its agent works on that one. */
export function ArtifactAgentBinding({
  address,
  title,
  onAddress,
}: {
  address: ArtifactFeedbackAddress
  title: string
  onAddress: (address: ArtifactFeedbackAddress, title: string) => void
}) {
  const { scope, id, file } = address
  useLayoutEffect(() => {
    onAddress({ scope, id, file }, title)
  }, [scope, id, file, title, onAddress])
  return null
}
