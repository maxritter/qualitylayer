// Settings › Permissions: the grants of one checkout as the server has them, and their revocation.

import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import type { ComponentBrowserApi, ComponentGrant } from "../../factory-contracts.ts"
import { grantKey } from "./component-trust-model.ts"

export type ComponentGrantsApi = Pick<ComponentBrowserApi, "grants" | "revokeGrant">

const failureWords = (cause: unknown, fallback: string) =>
  cause instanceof Error ? cause.message : fallback

/**
 * One checkout's grants, read when it is chosen and again on a retry. Reads key on the checkout's
 * own ids (empty while none is chosen), so a parent's new array of the same scopes reads nothing.
 */
function useGrantReading(
  componentApi: ComponentGrantsApi | undefined,
  projectId: string,
  checkoutId: string,
) {
  const [epoch, setEpoch] = useState<number>(0)
  const [grants, setGrants] = useState<readonly ComponentGrant[]>([])
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle")
  const [error, setError] = useState<string | null>(null)
  const reqRef = useRef(0)

  const load = useCallback(async () => {
    const token = ++reqRef.current
    if (!componentApi || projectId === "") {
      setStatus("idle")
      setGrants([])
      setError(null)
      return
    }
    setStatus("loading")
    setGrants([])
    setError(null)
    try {
      const res = await componentApi.grants({ projectId, checkoutId })
      if (reqRef.current !== token) return
      setEpoch(res.epoch)
      setGrants(res.grants)
      setStatus("ready")
    } catch (cause) {
      if (reqRef.current !== token) return
      setStatus("error")
      setError(failureWords(cause, "Could not read permissions."))
    }
  }, [componentApi, projectId, checkoutId])

  useEffect(() => {
    void load()
    return () => {
      reqRef.current += 1
    }
  }, [load])

  return { epoch, setEpoch, grants, setGrants, status, error, setError, reqRef, load }
}

export function useComponentGrants(
  componentApi: ComponentGrantsApi | undefined,
  projectId: string,
  checkoutId: string,
) {
  const reading = useGrantReading(componentApi, projectId, checkoutId)
  const { epoch, setEpoch, grants, setGrants, status, error, setError, reqRef, load } = reading
  const [revoking, setRevoking] = useState<string | null>(null)
  const activeKey = `${projectId}:${checkoutId}`
  const scopeRef = useRef(activeKey)
  scopeRef.current = activeKey

  const revoke = async (grant: ComponentGrant) => {
    if (!componentApi || projectId === "" || revoking !== null) return
    const key = grantKey(grant)
    const scopeKey = activeKey
    const token = reqRef.current
    setRevoking(key)
    setError(null)
    try {
      const { kind, id, digest } = grant
      const res = await componentApi.revokeGrant(
        { projectId, checkoutId },
        { kind, id, digest, expectedEpoch: epoch },
      )
      toast.success(`Revoked permission for ${grant.id}`)
      // Another checkout was chosen meanwhile: its own reading stands, this answer is not its.
      if (reqRef.current !== token || scopeRef.current !== scopeKey) return
      setEpoch(res.epoch)
      setGrants((current) => current.filter((item) => grantKey(item) !== key))
    } catch (cause) {
      const message = failureWords(cause, "Could not revoke permission. Try again.")
      toast.error(message)
      if (reqRef.current === token) setError(message)
    } finally {
      setRevoking(null)
    }
  }

  return { epoch, grants, status, error, revoking, load, revoke }
}
