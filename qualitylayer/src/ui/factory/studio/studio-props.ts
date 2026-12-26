// What the Factories page hands to the Studio of one factory.
import type { FactoryBrowserApi, FactoryDiscoveryEntry } from "../../../factory-contracts.ts"
import type { StandardDefaultsApi } from "../../api-factories.ts"
import type { CopyRequest } from "../FactoryCopyDialog.tsx"
import type { FactoryNav, FactoryPageProps, FactoryProject } from "../FactoryPage.tsx"

/** The side panel of one factory: its Config, or the agent. */
export type SidePanel = { factory: string; tab: "config" | "agent" }

export const panelKey = (projectId: string, factoryId: string): string =>
  `${projectId} ${factoryId}`

export type StudioProps = FactoryPageProps & {
  api: FactoryBrowserApi
  nav: FactoryNav
  navigate: (next: FactoryNav, replace?: boolean) => void
  builtins: readonly FactoryDiscoveryEntry[]
  projects: readonly FactoryProject[]
  defaultFor: (projectId: string) => string
  defaultsApi: StandardDefaultsApi | null
  onNewFactory: (projectId?: string) => void
  onCopy: (request: CopyRequest) => void
  panel: SidePanel | null
  onPanel: (panel: SidePanel) => void
  /** A built-in factory is copied to a repository first; its agent works on the copy. */
  onAskAbout: (factoryId: string, ask: CopyRequest["ask"]) => void
}
