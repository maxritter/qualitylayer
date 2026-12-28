// One-time dismissible notice after verified lossless migration to Standard.
// Never uses an amber frame; sits quietly with a neutral hairline and Factory icon.

import { CircleAlertIcon, FactoryIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  type FactoryBrowserApi,
  type MigrationStatusView,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import { routeHash } from "../hooks.ts"

const standardRoute = (projectId: string | undefined) =>
  routeHash({
    view: "factories",
    factoryId: STANDARD_FACTORY_ID,
    ...(projectId ? { project: projectId } : {}),
  })

type MigrationApi = Pick<
  FactoryBrowserApi,
  "migrationStatus" | "dismissMigrationBanner" | "retryMigration"
>

function shouldShowBanner(status: MigrationStatusView | null): status is MigrationStatusView {
  if (!status || status.bannerDismissed) return false
  return status.status === "migrated" || status.status === "conflict"
}

function MigrationConflictNotice({
  status,
  error,
  busy,
  canRetry,
  onRetry,
  onReview,
}: {
  status: MigrationStatusView
  error: string | null
  busy: boolean
  canRetry: boolean
  onRetry: () => void
  onReview: () => void
}) {
  return (
    <div className="q-moved" role="alert" data-testid="migration-banner" data-state="conflict">
      <CircleAlertIcon className="size-[15px] shrink-0 text-(--ql-danger)" aria-hidden="true" />
      <span className="q-moved-text">
        Could not finish moving workflow settings to Standard.{" "}
        {status.error ?? "Your original config stays intact."}
        {error ? ` ${error}` : ""}
      </span>
      <span className="q-moved-actions">
        {canRetry ? (
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onRetry}>
            Retry migration
          </Button>
        ) : null}
        <Button type="button" variant="ghost" size="sm" onClick={onReview}>
          Review settings
        </Button>
      </span>
    </div>
  )
}

function MigrationMovedNotice({
  error,
  busy,
  onReview,
  onDismiss,
}: {
  error: string | null
  busy: boolean
  onReview: () => void
  onDismiss: () => void
}) {
  return (
    <output className="q-moved" data-testid="migration-banner" data-state="migrated">
      <FactoryIcon className="size-[15px] shrink-0" aria-hidden="true" />
      <span className="q-moved-text">
        Your workflow settings moved to Standard. Existing tasks keep their settings.
        {error ? <span className="q-sr-err"> {error}</span> : null}
      </span>
      <span className="q-moved-actions">
        <Button type="button" variant="outline" size="sm" onClick={onReview}>
          Review settings
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onDismiss}>
          Dismiss
        </Button>
      </span>
    </output>
  )
}

/** The migration as the server reports it, unless the caller gives the status itself. */
function useMigrationStatus(
  factoryApi: MigrationApi | undefined,
  initialStatus: MigrationStatusView | null | undefined,
) {
  const [status, setStatus] = useState<MigrationStatusView | null>(initialStatus ?? null)

  useEffect(() => {
    if (initialStatus !== undefined) {
      setStatus(initialStatus)
      return
    }
    if (!factoryApi) return
    let live = true
    Promise.resolve()
      .then(() => factoryApi.migrationStatus())
      .then((result) => {
        if (live) setStatus(result)
      })
      .catch(() => {
        // Stay hidden when migration status cannot be read.
      })
    return () => {
      live = false
    }
  }, [factoryApi, initialStatus])

  return [status, setStatus] as const
}

/** One banner action at a time, with the reason it failed. */
function useBannerAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const runAction = async (task: () => Promise<void>, fallbackMessage: string): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await task()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : fallbackMessage)
    } finally {
      setBusy(false)
    }
  }

  return { busy, error, runAction }
}

// Until version 17: what became of the settings of 15.x.
export function MigrationBanner({
  factoryApi,
  initialStatus,
  projectId,
  onReview,
}: {
  factoryApi?: MigrationApi
  /** Optional status override for controlled rendering/tests. */
  initialStatus?: MigrationStatusView | null
  /** Active project context forwarded when opening Factories › Standard. */
  projectId?: string
  /** Optional handler overriding the default jump to Factories › Standard. */
  onReview?: () => void
}) {
  const [status, setStatus] = useMigrationStatus(factoryApi, initialStatus)
  const { busy, error, runAction } = useBannerAction()

  if (!shouldShowBanner(status)) return null

  const openStandard = () => {
    if (onReview) {
      onReview()
      return
    }
    window.location.hash = standardRoute(projectId)
  }

  const dismiss = () =>
    void runAction(async () => {
      await factoryApi?.dismissMigrationBanner()
      setStatus((current) => (current ? { ...current, bannerDismissed: true } : current))
    }, "Could not dismiss banner. Try again.")

  const retry = () => {
    if (!factoryApi) return
    void runAction(async () => {
      setStatus(await factoryApi.retryMigration())
    }, "Migration retry failed. Try again.")
  }

  return status.status === "conflict" ? (
    <MigrationConflictNotice
      status={status}
      error={error}
      busy={busy}
      canRetry={Boolean(factoryApi)}
      onRetry={retry}
      onReview={openStandard}
    />
  ) : (
    <MigrationMovedNotice error={error} busy={busy} onReview={openStandard} onDismiss={dismiss} />
  )
}
