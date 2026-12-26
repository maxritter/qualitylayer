// Settings › Permissions: one granted permission, what it covers, its digest, and Revoke.

import {
  AppWindowIcon,
  CalendarClockIcon,
  CopyIcon,
  PackageIcon,
  SquareTerminalIcon,
  Trash2Icon,
  WrenchIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import type { ComponentCapability, ComponentGrant } from "../../factory-contracts.ts"
import { whenWords } from "./About.tsx"
import { grantKey, middleTruncatePath, originOf, shortDigest } from "./component-trust-model.ts"
import { SettingRow } from "./Rows.tsx"

const KIND_META: Record<ComponentGrant["kind"], { label: string; icon: ReactNode }> = {
  "command-set": {
    label: "Check / review command",
    icon: <SquareTerminalIcon className="size-[15px]" />,
  },
  automation: {
    label: "Inbound automation",
    icon: <CalendarClockIcon className="size-[15px]" />,
  },
  "tool-map": {
    label: "Tool mapping",
    icon: <WrenchIcon className="size-[15px]" />,
  },
  component: {
    label: "Component",
    icon: <PackageIcon className="size-[15px]" />,
  },
}

const CAPABILITY_LABEL: Record<ComponentCapability, string> = {
  commands: "commands",
  view: "view",
  prompt: "prompt",
}

export function ComponentGrantRow({
  grant,
  checkoutPath,
  revoking,
  onRevoke,
  onCopy,
}: {
  grant: ComponentGrant
  checkoutPath: string
  /** The grant being revoked now, by its key; every Revoke waits for it. */
  revoking: string | null
  onRevoke: () => void
  onCopy: (text: string, note: string) => unknown
}) {
  const meta = KIND_META[grant.kind]
  const origin = originOf(grant)
  const isViewComponent = grant.kind === "component" && grant.capabilities?.includes("view")
  return (
    <SettingRow
      testId={`trust-grant-${grant.id}`}
      icon={isViewComponent ? <AppWindowIcon className="size-[15px]" /> : meta.icon}
      label={
        <span className="q-trust-title">
          <code>{grant.id}</code>
          <span className="q-trust-origin" data-origin={origin}>
            {origin}
          </span>
        </span>
      }
      hint={
        <span className="q-trust-meta">
          <span>{grant.summary || meta.label}</span>
          <span className="q-trust-facts">
            <code className="q-trust-path" title={checkoutPath}>
              {middleTruncatePath(checkoutPath, 38)}
            </code>
            <button
              type="button"
              className="q-trust-sha"
              title={`Copy digest ${grant.digest}`}
              onClick={() => void onCopy(grant.digest, "Copied SHA-256 digest")}
            >
              <code>{shortDigest(grant.digest)}</code>
              <CopyIcon className="size-3" aria-hidden="true" />
            </button>
            {grant.capabilities?.map((cap) => (
              <span key={cap} className="q-trust-cap">
                {CAPABILITY_LABEL[cap]}
              </span>
            ))}
            <span>{whenWords(grant.grantedAt)}</span>
          </span>
        </span>
      }
    >
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={revoking !== null}
        onClick={onRevoke}
      >
        <Trash2Icon className="size-3.5" aria-hidden="true" />
        {revoking === grantKey(grant) ? "Revoking…" : "Revoke"}
      </Button>
    </SettingRow>
  )
}
