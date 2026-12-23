import { lazy, Suspense, useEffect, useState } from "react"
import { defaultProductDesignClient } from "../api-product.ts"
import { LoadingState } from "../kit/LoadingState.tsx"
import { productDesignOrigin } from "../product/design-origin.ts"
import type { ArtifactRouteProps } from "./ArtifactRoute.tsx"

const LazyDesignArtifactView = lazy(() =>
  import("../design/DesignArtifactView.tsx").then((m) => ({ default: m.DesignArtifactView })),
)

export function LinkedProductDesignView({
  route,
  go,
  api,
  menu,
  address,
}: Pick<ArtifactRouteProps, "route" | "go" | "api" | "menu"> & {
  address: { identity: string; revision: string }
}) {
  const client = defaultProductDesignClient
  const get = client.getLinkedDesign
  const [result, setResult] = useState<Awaited<ReturnType<NonNullable<typeof get>>>>()
  const [error, setError] = useState("")
  const { identity, revision } = address
  const back = () =>
    go(
      productDesignOrigin(route.project, route.file, route.at) ?? {
        view: "product",
        project: route.project,
        tab: "design",
      },
    )
  useEffect(() => {
    if (!get) return
    const request = new AbortController()
    void get(route.project, identity, revision, request.signal)
      .then((next) => {
        if (!request.signal.aborted) setResult(next)
      })
      .catch((cause) => {
        if (!request.signal.aborted)
          setError(cause instanceof Error ? cause.message : String(cause))
      })
    return () => request.abort()
  }, [route.project, identity, revision])

  if (!result)
    return (
      <LoadingState
        kind="artifact"
        what="Opening the design"
        error={error ? new Error(error) : null}
        failedTitle="This design didn't open"
        back={{ label: "Back to Product", onClick: back }}
      />
    )
  return (
    <Suspense fallback={<LoadingState kind="artifact" what={`Opening ${result.name}`} />}>
      <LazyDesignArtifactView
        projectId={route.project}
        artifactName={route.file}
        title={result.name}
        initialModel={result.model}
        section={route.at}
        back={{ label: "Product", onClick: back }}
        exportFile={api.exportFile}
        menu={menu}
      />
    </Suspense>
  )
}
