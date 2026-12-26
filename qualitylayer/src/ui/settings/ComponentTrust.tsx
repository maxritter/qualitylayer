// Settings › Permissions (formerly Component trust): what local components, commands, views and
// automations may run in one checkout. A grant binds to an exact SHA-256 digest in
// `factories.local.json` and covers every factory in that checkout, so the page lists them all,
// never only one factory's. It has no sidebar row: the search and a Factory's Permissions action
// open it, on that Factory's checkout, and its Back returns to the opener.

import { ArrowLeftIcon, FolderGit2Icon, ShieldCheckIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import type { ComponentGrant } from "../../factory-contracts.ts"
import { ComponentGrantRow } from "./ComponentGrantRow.tsx"
import {
  grantKey,
  keyOf,
  middleTruncatePath,
  requestedScope,
  type TrustScopeOption,
} from "./component-trust-model.ts"
import { forgetPermissionsReturn, permissionsReturn } from "./permissions-return.ts"
import { Pick, SettingRow, SettingsGroup, SettingsMore } from "./Rows.tsx"
import { type ComponentGrantsApi, useComponentGrants } from "./use-component-grants.ts"

export type { TrustScopeOption }

/** Permissions' own way back to the Factory or Settings section that opened it. */
export function PermissionsBack() {
  const [place] = useState(permissionsReturn)
  useEffect(() => forgetPermissionsReturn, [])
  return (
    <a className="q-link q-perm-back" href={place.hash} data-testid="permissions-back">
      <ArrowLeftIcon className="size-3.5" aria-hidden="true" />
      Back to {place.label}
    </a>
  )
}

/** The checkout whose permissions show: a picker when there are several, its name when it is alone. */
function CheckoutGroup({
  scopes,
  active,
  onPick,
}: {
  scopes: readonly TrustScopeOption[]
  active: TrustScopeOption
  onPick: (key: string) => void
}) {
  return (
    <SettingsGroup title="Checkout" testId="trust-checkout-group">
      <SettingRow
        icon={<FolderGit2Icon className="size-[15px]" />}
        label="Repository checkout"
        hint="Every factory in this checkout shares these permissions."
        testId="trust-checkout"
        below={
          active.checkoutPath ? (
            <code className="q-trust-path q-trust-where" title={active.checkoutPath}>
              {middleTruncatePath(active.checkoutPath)}
            </code>
          ) : undefined
        }
      >
        {scopes.length > 1 ? (
          <Pick
            label="Repository checkout"
            value={keyOf(active)}
            options={scopes.map((scope) => ({
              id: keyOf(scope),
              name: scope.label,
              icon: <FolderGit2Icon className="size-3.5" />,
              ...(scope.checkoutPath ? { hint: scope.checkoutPath } : {}),
            }))}
            onChange={onPick}
          />
        ) : (
          <span className="q-sr-value">{active.label}</span>
        )}
      </SettingRow>
    </SettingsGroup>
  )
}

/** The checkout's grants once read, or why there are none to show. */
function CheckoutGrants({
  checkoutPath,
  grants,
  status,
  error,
  revoking,
  onRetry,
  onRevoke,
  onCopy,
}: {
  checkoutPath: string
  grants: readonly ComponentGrant[]
  status: "idle" | "loading" | "ready" | "error"
  error: string | null
  revoking: string | null
  onRetry: () => void
  onRevoke: (grant: ComponentGrant) => void
  onCopy: (text: string, note: string) => unknown
}) {
  if (status === "loading")
    return (
      <p className="q-sg-foot" role="status">
        Checking permissions for this checkout…
      </p>
    )
  if (status === "error")
    return (
      <div className="q-trust-error" role="alert" data-testid="trust-error">
        <span>{error ?? "Could not read permissions."}</span>
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          Try again
        </Button>
      </div>
    )
  if (grants.length === 0)
    return (
      <SettingRow
        icon={<ShieldCheckIcon className="size-[15px]" />}
        label="No custom permissions granted for this checkout"
        hint="Built-in components need no permission. Local commands, views and automations ask before running."
      />
    )
  return (
    <>
      {error ? (
        <p className="q-sg-foot q-sg-problem" role="alert">
          {error}
        </p>
      ) : null}
      {grants.map((grant) => (
        <ComponentGrantRow
          key={grantKey(grant)}
          grant={grant}
          checkoutPath={checkoutPath}
          revoking={revoking}
          onRevoke={() => onRevoke(grant)}
          onCopy={onCopy}
        />
      ))}
    </>
  )
}

export function ComponentTrustTab({
  componentApi,
  scopes = [],
  requested,
  onCopy,
}: {
  componentApi?: ComponentGrantsApi
  scopes?: readonly TrustScopeOption[]
  /** The repository and checkout the page opens on; the first checkout when absent or gone. */
  requested?: { projectId: string; checkoutId?: string }
  onCopy: (text: string, note: string) => unknown
}) {
  const requestedKey = requested ? `${requested.projectId}:${requested.checkoutId ?? ""}` : ""
  const [chosen, setChosen] = useState<{ for: string; key: string } | null>(null)
  // A choice in the selector holds until another request (a Factory's action) names a checkout.
  const picked =
    chosen !== null && chosen.for === requestedKey
      ? scopes.find((scope) => keyOf(scope) === chosen.key)
      : undefined
  const activeScope = picked ?? requestedScope(scopes, requested) ?? null
  const { epoch, grants, status, error, revoking, load, revoke } = useComponentGrants(
    componentApi,
    activeScope?.projectId ?? "",
    activeScope?.checkoutId ?? "",
  )

  const headerEnd = status === "ready" && grants.length > 0 ? `${grants.length} granted` : undefined

  return (
    <div className="q-sgs" data-testid="component-trust-settings">
      {activeScope ? (
        <CheckoutGroup
          scopes={scopes}
          active={activeScope}
          onPick={(key) => setChosen({ for: requestedKey, key })}
        />
      ) : null}

      <SettingsGroup title="Granted permissions" end={headerEnd} testId="trust-grants-group">
        {componentApi && activeScope ? (
          <CheckoutGrants
            checkoutPath={activeScope.checkoutPath}
            grants={grants}
            status={status}
            error={error}
            revoking={revoking}
            onRetry={() => void load()}
            onRevoke={(grant) => void revoke(grant)}
            onCopy={onCopy}
          />
        ) : (
          <SettingRow
            icon={<ShieldCheckIcon className="size-[15px]" />}
            label="No checkout selected"
            hint="Open a repository to manage what local components and commands can run."
          />
        )}
        <SettingsMore summary="How permissions work">
          <p className="q-sg-foot">
            Permissions are saved on this computer in <code>factories.local.json</code> and tied to
            each file’s SHA-256 digest. Any change asks again. Revoking stops queued runs with older
            approval (epoch {epoch}).
          </p>
        </SettingsMore>
      </SettingsGroup>
    </div>
  )
}
