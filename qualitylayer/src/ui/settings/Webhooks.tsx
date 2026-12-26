// Settings › Webhooks (formerly Automations): outbound task events only. Each webhook sends signed
// JSON to a URL (retried) or runs a command (JSON on stdin). Inbound schedules and event triggers
// live in each factory's Automations tab.

import { PlusIcon, WebhookIcon } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import type { FactoryBrowserApi } from "../../factory-contracts.ts"
import type { Api, AutomationsApi, AutomationView } from "../api.ts"
import { factoryApi as httpFactoryApi } from "../api-factories.ts"
import { PREF, stored } from "../prefs.ts"
import { AutomationForm } from "./AutomationForm.tsx"
import {
  AutomationDeliveries,
  AutomationsCliGroup,
  automationFailure,
} from "./AutomationFormParts.tsx"
import { SettingRow, SettingsGroup } from "./Rows.tsx"
import "./automations.css"
import { InboundAutomationsNote } from "./InboundAutomationsNote.tsx"
import { useWebhooks } from "./use-webhooks.ts"
import { WebhookRow } from "./WebhookRow.tsx"

const ICON = "size-[15px]"

async function toggleWebhook(
  automations: AutomationsApi,
  id: string,
  patch: Parameters<AutomationsApi["change"]>[1],
  load: () => Promise<void>,
) {
  try {
    await automations.change(id, patch)
  } catch (cause) {
    toast.error(automationFailure(cause, "The change was not saved. Try again."))
  }
  await load()
}

async function runWebhookTest(
  automations: AutomationsApi,
  webhook: AutomationView,
  load: () => Promise<void>,
) {
  try {
    const sent = await automations.test(webhook.id)
    if (sent.delivered) toast.success(`Test event sent · ${sent.result}`)
    else toast.error(`Test event failed · ${sent.result}`)
  } catch (cause) {
    toast.error(automationFailure(cause, "The test could not be sent. Try again."))
  }
  await load()
}

export function WebhooksTab({
  api,
  onCopy,
  factoryApi = httpFactoryApi,
}: {
  api?: Api | undefined
  onCopy: (text: string, note: string) => unknown
  /** Finds the watcher the inbound note opens; the App's own factory API when not given. */
  factoryApi?: Pick<FactoryBrowserApi, "list">
}) {
  // The project the list shows is the one a new webhook starts with, and the one searched first.
  const current = stored(PREF.project, "")
  const note = <InboundAutomationsNote api={api} factories={factoryApi} current={current} />
  const automations = api?.automations
  const { reading, load } = useWebhooks(automations)
  const [form, setForm] = useState<{ editing: AutomationView | null } | null>(null)

  if (reading.status !== "ready" || automations === undefined) {
    return (
      <div className="q-sgs" data-testid="webhooks-settings">
        <SettingsGroup title="Outbound webhooks" testId="webhooks-list">
          {reading.status === "loading" ? (
            <p role="status" className="q-sg-foot">
              Looking for your webhooks…
            </p>
          ) : (
            <p role="alert" className="q-sg-foot q-sg-problem">
              Could not read your webhooks. Try again in a moment.
            </p>
          )}
        </SettingsGroup>
        {note}
      </div>
    )
  }

  const { reply, deliveries } = reading
  const rows = reply.automations
  const anyFailing = rows.some((row) => row.on && row.failing !== null)
  const open = (editing: AutomationView | null) => setForm({ editing })
  const headerEnd =
    rows.length > 0 ? (
      <>
        {rows.length}
        {form === null ? (
          <Button type="button" variant="outline" size="sm" onClick={() => open(null)}>
            <PlusIcon aria-hidden="true" />
            Add
          </Button>
        ) : null}
      </>
    ) : undefined

  return (
    <div className="q-sgs" data-testid="webhooks-settings">
      <SettingsGroup title="Outbound webhooks" testId="webhooks-list" end={headerEnd}>
        {reply.problem !== undefined ? (
          <p role="alert" className="q-sg-foot q-sg-problem">
            {reply.problem}
          </p>
        ) : null}
        {rows.length === 0 ? (
          <SettingRow
            icon={<WebhookIcon className={ICON} />}
            label="No outbound webhook yet"
            hint="Send signed task events to a URL or local command. Never includes credentials or personal lessons."
          >
            <Button type="button" onClick={() => open(null)}>
              <PlusIcon aria-hidden="true" />
              Add webhook
            </Button>
          </SettingRow>
        ) : (
          rows.map((row) => (
            <WebhookRow
              key={row.id}
              webhook={row}
              reply={reply}
              onTest={() => void runWebhookTest(automations, row, load)}
              onEdit={() => open(row)}
              onSwitch={(on) => void toggleWebhook(automations, row.id, { on }, load)}
            />
          ))
        )}
        {rows.length > 0 ? (
          <AutomationDeliveries deliveries={deliveries} open={anyFailing} />
        ) : null}
      </SettingsGroup>
      {form !== null ? (
        <AutomationForm
          key={form.editing?.id ?? "new"}
          api={automations}
          reply={reply}
          editing={form.editing}
          {...(current !== "" ? { currentProject: current } : {})}
          onCopy={onCopy}
          onClose={(saved) => {
            setForm(null)
            if (saved) void load()
          }}
        />
      ) : null}
      <AutomationsCliGroup onCopy={onCopy} />
      {note}
    </div>
  )
}
