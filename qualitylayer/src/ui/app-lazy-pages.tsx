// The pages the App downloads when they are first opened, and the demo's own versions of them.

import { type ComponentProps, lazy } from "react"

// Keep the Product library, Factory Studio and Settings out of the initial workflow download.
export const ProductRoute = lazy(async () => ({
  default: (await import("./product/ProductPage.tsx")).ProductRoute,
}))
export const FactoryPage = lazy(async () => ({
  default: (await import("./factory/FactoryPage.tsx")).FactoryPage,
}))
export const Settings = lazy(async () => ({ default: (await import("./Settings.tsx")).Settings }))
export type FactoryPageProps = ComponentProps<
  typeof import("./factory/FactoryPage.tsx").FactoryPage
>
export type SettingsProps = ComponentProps<typeof import("./Settings.tsx").Settings>
// The demo's factory data loads with the page that shows it, never in the App's first download.
const demoFactoryApi = async () => (await import("./demo/factory-api.ts")).demoFactoryApi
export const DemoFactoryPage = lazy(async () => {
  const [{ FactoryPage: Page }, demo, { demoFactoryDraftApi }] = await Promise.all([
    import("./factory/FactoryPage.tsx"),
    import("./demo/factory-api.ts"),
    import("./demo/factory-draft.ts"),
  ])
  // Standard's Config saves into the demo session's in-memory defaults.
  return {
    default: (props: Omit<FactoryPageProps, "api">) => (
      <Page
        {...props}
        api={demo.demoFactoryApi}
        defaultsApi={demo.demoStandardDefaultsApi}
        draftApi={demoFactoryDraftApi}
      />
    ),
  }
})
export const DemoSettings = lazy(async () => {
  const [{ Settings: Page }, api] = await Promise.all([import("./Settings.tsx"), demoFactoryApi()])
  return {
    default: (props: Omit<SettingsProps, "factoryApi" | "componentApi">) => (
      <Page {...props} factoryApi={api} componentApi={api.components} />
    ),
  }
})
