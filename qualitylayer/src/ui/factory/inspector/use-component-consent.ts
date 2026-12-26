// Allowing a building block on this computer: the first click asks the server for a confirmation, the
// second one gives it.
import { useState } from "react"
import type {
  ComponentBrowserApi,
  ComponentCapability,
  ComponentConsentChallenge,
  ComponentDescriptor,
  ComponentGrant,
  ComponentScope,
} from "../../../factory-contracts.ts"
import { errorWords } from "../factory-format.ts"

type PendingChallenge = ComponentConsentChallenge & { componentId: string }

export function useComponentConsent({
  componentsApi,
  scope,
  grantsEpoch,
  onGrantsUpdated,
}: {
  componentsApi: ComponentBrowserApi
  scope: ComponentScope
  grantsEpoch: number
  onGrantsUpdated: (nextEpoch: number, grant?: ComponentGrant) => void
}) {
  const [busyId, setBusyId] = useState<string | null>(null)
  const [pending, setPending] = useState<PendingChallenge | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function run(componentId: string, failed: string, step: () => Promise<void>) {
    setBusyId(componentId)
    setError(null)
    try {
      await step()
    } catch (err) {
      setError(errorWords(err, failed))
    } finally {
      setBusyId(null)
    }
  }

  const start = (comp: ComponentDescriptor) =>
    run(comp.ref, "Could not prepare confirmation.", async () => {
      const capabilities: ComponentCapability[] =
        comp.capabilities.length > 0 ? [...comp.capabilities] : ["prompt"]
      const challenge = await componentsApi.prepareConsent(scope, {
        kind: "component",
        id: comp.ref,
        digest: comp.digest,
        capabilities,
        expectedEpoch: grantsEpoch,
      })
      setPending({ ...challenge, componentId: comp.ref })
    })

  const confirm = ({ componentId, challenge, digest }: PendingChallenge) =>
    run(componentId, "Confirmation failed.", async () => {
      const res = await componentsApi.confirmConsent(scope, {
        challenge,
        digest,
        expectedEpoch: grantsEpoch,
      })
      setPending(null)
      onGrantsUpdated(res.epoch, res.grant)
    })

  return { busyId, pending, error, start, confirm, cancel: () => setPending(null) }
}

export type ComponentConsent = ReturnType<typeof useComponentConsent>
