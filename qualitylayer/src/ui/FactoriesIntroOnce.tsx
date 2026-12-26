import { lazy, Suspense, useEffect, useState } from "react"
import { factoryApi } from "./api-factories.ts"
import type { AppRoutesProps } from "./app-route-props.ts"

const FactoriesIntro = lazy(async () => ({
  default: (await import("./factory/FactoriesIntro.tsx")).FactoriesIntro,
}))

/** Tells someone who comes from a version before 16 about factories, once, when they are on Home. */
export function FactoriesIntroOnce({ go }: { go: AppRoutesProps["go"] }) {
  const [due, setDue] = useState(false)
  useEffect(() => {
    let live = true
    factoryApi
      .migrationStatus()
      .then((state) => {
        if (live) setDue(state.status === "already-migrated" && !state.bannerDismissed)
      })
      .catch(() => {
        // Not known: nothing is shown.
      })
    return () => {
      live = false
    }
  }, [])
  if (!due) return null
  return (
    <Suspense fallback={null}>
      <FactoriesIntro
        onSeen={() => void factoryApi.dismissMigrationBanner().catch(() => {})}
        onLook={() => go({ view: "factories" })}
      />
    </Suspense>
  )
}
