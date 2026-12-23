// The draft the demo's agent makes of acme-delivery: there once it was asked, then saved or discarded
// for this page. `factory-draft.json` is the engine's own reading of `factories-draft/`
// (`QL_WRITE_DEMO_FACTORIES=1 bun run test tests/ui/demo-factory.test.ts`).
import type { FactoryDraftState } from "../../factory-contracts.ts"
import type { FactoryDraftApi } from "../api-factories.ts"
import draft from "./factory-draft.json" with { type: "json" }

const FACTORY = "acme-delivery"
const made = draft as unknown as FactoryDraftState
let state: "none" | "open" | "saved" = "none"

export const demoFactoryDrafts = {
  asked(factory: string) {
    if (factory === FACTORY && state === "none") state = "open"
  },
  /** The factory as it stands after Save. */
  saved: (factory: string) => (state === "saved" && factory === FACTORY ? made : null),
}

export const demoFactoryDraftApi: FactoryDraftApi = {
  read: async (ref) => (state === "open" && ref.factoryId === FACTORY ? made : null),
  begin: async () => {},
  merge: async () => {},
  save: async () => {
    state = "saved"
    return { saved: true }
  },
  discard: async () => {
    state = "none"
  },
}
