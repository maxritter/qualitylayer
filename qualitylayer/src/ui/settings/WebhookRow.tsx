// Settings › Webhooks: one outbound webhook, its events, projects and last delivery, and its actions.

import { PencilIcon, SendIcon, TriangleAlertIcon } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import type { AutomationsReply, AutomationView } from "../api.ts"
import { AutomationIconAction, automationKindIcon } from "./AutomationFormParts.tsx"
import { SettingRow } from "./Rows.tsx"
import { agoText } from "./usage-model.ts"

const SMALL = "size-3.5"

function eventsText(webhook: AutomationView, all: number): string {
  const { events } = webhook
  if (events === "all" || events.length >= all) return "All events"
  return `${events.length} ${events.length === 1 ? "event" : "events"}`
}

function projectsText(webhook: AutomationView, reply: AutomationsReply): string | null {
  if (webhook.projects === "all") return null
  return webhook.projects
    .map((id) => reply.projects.find((project) => project.id === id)?.name ?? id)
    .join(", ")
}

function lastText(webhook: AutomationView, now: number): string {
  if (!webhook.on) return "Off"
  if (webhook.last === null) return "Not sent yet"
  const ago = agoText(webhook.last.at, now) ?? "just now"
  return `${webhook.kind === "url" ? "Sent" : "Ran"} ${ago}`
}

export function WebhookRow({
  webhook,
  reply,
  onTest,
  onEdit,
  onSwitch,
}: {
  webhook: AutomationView
  reply: AutomationsReply
  onTest: () => void
  onEdit: () => void
  onSwitch: (on: boolean) => void
}) {
  const now = Date.now()
  const limit = projectsText(webhook, reply)
  return (
    <div className={webhook.on ? "au-row" : "au-row off"}>
      <SettingRow
        testId={`webhook-${webhook.id}`}
        icon={automationKindIcon(webhook.kind)}
        label={
          <span className="au-target" title={webhook.target}>
            {webhook.target}
          </span>
        }
        hint={
          webhook.failing !== null && webhook.on ? (
            <span className="au-fail" role="status">
              <TriangleAlertIcon className={SMALL} aria-hidden="true" />
              {webhook.failing}
            </span>
          ) : (
            `${eventsText(webhook, reply.events.length)}${limit === null ? "" : ` · ${limit}`} · ${lastText(webhook, now)}`
          )
        }
      >
        <span className="au-acts">
          <AutomationIconAction label="Send a test event" onClick={onTest}>
            <SendIcon className={SMALL} aria-hidden="true" />
          </AutomationIconAction>
          <AutomationIconAction label="Edit" onClick={onEdit}>
            <PencilIcon className={SMALL} aria-hidden="true" />
          </AutomationIconAction>
          <Switch
            checked={webhook.on}
            aria-label={`Send to ${webhook.target}`}
            onCheckedChange={onSwitch}
          />
        </span>
      </SettingRow>
    </div>
  )
}
