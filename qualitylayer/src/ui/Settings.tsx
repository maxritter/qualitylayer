// Global settings for this computer. The sidebar beside the page (SettingsNav) lists the sections;
// this is the one on show: its name, one lead line, and its groups of rows across the full width.

import { type ReactNode, useEffect, useMemo, useRef, useState } from "react"
import type { NativeAgent } from "../core/agents/ids.ts"
import type { SessionRow } from "../core/run/sessions-view.ts"
import { effectiveChannel } from "../core/update/channel.ts"
import { releaseOf } from "../core/update/versions.ts"
import type {
  ComponentBrowserApi,
  FactoryBrowserApi,
  MigrationStatusView,
} from "../factory-contracts.ts"
import type { Api, Config, Identity, Licence, SubagentModels } from "./api.ts"
import { pageOf } from "./Handover.tsx"
import { routeHash } from "./hooks.ts"
import { MachinesTab } from "./machines/MachinesPage.tsx"
import { type RunAdapter, useOptionalRuns } from "./run-context.tsx"
import { About } from "./settings/About.tsx"
import { AgentsTab } from "./settings/Agents.tsx"
import { AppearanceTab } from "./settings/Appearance.tsx"
import {
  ComponentTrustTab,
  PermissionsBack,
  type TrustScopeOption,
} from "./settings/ComponentTrust.tsx"
import { GitTab } from "./settings/Git.tsx"
import { InteractionTab, type LocalAdvisoryStatus } from "./settings/Interaction.tsx"
import { LicenceTab } from "./settings/Licence.tsx"
import { MemoryTab } from "./settings/Memory.tsx"
import { MigrationBanner } from "./settings/MigrationBanner.tsx"
import { ModelsTab } from "./settings/Models.tsx"
import { NotificationsTab } from "./settings/Notifications.tsx"
import { onReveal, settleReveal, showRow, takeReveal } from "./settings/reveal.ts"
import { SessionsTab } from "./settings/Sessions.tsx"
import { sectionOf } from "./settings/sections.ts"
import { SharingTab } from "./settings/sharing/Sharing.tsx"
import { UsageTab } from "./settings/Usage.tsx"
import { WebhooksTab } from "./settings/Webhooks.tsx"
import type { Updates } from "./Updates.tsx"

type Props = {
  config: Config
  /** The running version, for Machines before the update check has answered. */
  identity: Identity | null
  /** What Settings › Licence shows; null while it is read. */
  licence?: Licence | null
  /** Takes a new licence key the way setup does; rejects with the refusal's own words. */
  onLicenceKey?: (key: string) => Promise<void>
  /** The section on show; legacy aliases resolve cleanly, unknown names open General. */
  tab?: string
  initialModelsAgent?: NativeAgent
  /** Saves a patch. A save that can be refused answers with why (null when kept), so a page can say it in place. */
  onChange: (patch: unknown) => unknown
  /** The installed agents, for Models availability; null while loading. */
  subagents?: SubagentModels[] | null
  api?: Api
  factoryApi?: FactoryBrowserApi
  componentApi?: ComponentBrowserApi
  trustScopes?: readonly TrustScopeOption[]
  /** The checkout Permissions opens on (a Factory's Permissions action); the first one otherwise. */
  trustScope?: { projectId: string; checkoutId?: string }
  migrationStatus?: MigrationStatusView | null
  localAdvisoryStatus?: LocalAdvisoryStatus
  onRetryLocalAdvisories?: () => Promise<void>
  defaultFactory?: string
  onDefaultFactory?: (factoryId: string) => void
  initialMemoryProject?: { id: string; name: string }
  /** A lesson of that project, opened in Memory as a dialog. */
  initialMemoryLesson?: string
  /** This is the App's own window: the system shows notifications, so no browser prompt is offered. */
  inApp?: boolean
  /** The App's update, for About. */
  updates?: Updates
  /** The App's copy to the clipboard: it says it copied, or that it could not. */
  onCopy?: (text: string, note: string) => unknown
}

const NO_UPDATES: Updates = {
  info: null,
  line: null,
  sheet: null,
  restart: () => {},
  check: () => {},
  checking: false,
  checkStalled: false,
  openSheet: () => {},
}

type Body = Required<Pick<Props, "inApp" | "updates" | "onCopy">> &
  Props & {
    /** Every agent's plan limits, read the way the Conversation footer reads them. */
    loadLimits: RunAdapter["limits"]
    /** Opens a running session: its task, or its agent window. */
    openSession: (row: SessionRow) => void
    /** A section's own lead line when what it holds changes it (Usage with no agent on a plan); null hands it back. */
    onLead: (lead: string | null) => void
  }

const installedOf = (subagents: Props["subagents"]) =>
  subagents?.filter((entry) => entry.runnable).map((entry) => entry.agent)

/** What each section shows: the groups of its page, from what the page was given. */
const BODIES: Record<string, (body: Body) => ReactNode> = {
  general: (body) => (
    <InteractionTab
      config={body.config}
      onChange={body.onChange}
      api={body.api}
      factoryApi={body.factoryApi}
      projectId={body.trustScopes?.[0]?.projectId}
      defaultFactory={body.defaultFactory}
      onDefaultFactory={body.onDefaultFactory}
      localAdvisoryStatus={body.localAdvisoryStatus}
      onRetryLocalAdvisories={body.onRetryLocalAdvisories}
    />
  ),
  agents: (body) => (
    <AgentsTab config={body.config} api={body.api} onChange={body.onChange} onCopy={body.onCopy} />
  ),
  models: (body) => (
    <ModelsTab
      config={body.config}
      api={body.api}
      onChange={body.onChange}
      initialAgent={body.initialModelsAgent}
      projectId={body.trustScopes?.[0]?.projectId}
      available={installedOf(body.subagents)}
      onAgent={(agent) => {
        window.location.hash = routeHash({ view: "settings", tab: "models", modelAgent: agent })
      }}
    />
  ),
  usage: (body) => (
    <UsageTab
      config={body.config}
      onChange={body.onChange}
      installed={installedOf(body.subagents)}
      loadLimits={body.loadLimits}
      api={body.api}
      onLead={body.onLead}
    />
  ),
  sessions: (body) => (
    <SessionsTab
      config={body.config}
      onChange={body.onChange}
      api={body.api}
      onOpen={body.openSession}
    />
  ),
  machines: (body) => (
    <MachinesTab
      api={body.api}
      version={releaseOf(body.updates.info?.current ?? body.identity?.version ?? "")}
    />
  ),
  notifications: (body) => (
    <NotificationsTab config={body.config} inApp={body.inApp} onChange={body.onChange} />
  ),
  source: (body) => <GitTab config={body.config} api={body.api} onChange={body.onChange} />,
  sharing: () => <SharingTab />,
  permissions: (body) => (
    <ComponentTrustTab
      componentApi={body.componentApi ?? body.factoryApi?.components}
      scopes={body.trustScopes}
      requested={body.trustScope}
      onCopy={body.onCopy}
    />
  ),
  webhooks: (body) => (
    <WebhooksTab
      api={body.api}
      onCopy={body.onCopy}
      {...(body.factoryApi ? { factoryApi: body.factoryApi } : {})}
    />
  ),
  appearance: (body) => (
    <AppearanceTab config={body.config} inApp={body.inApp} onChange={body.onChange} />
  ),
  memory: (body) => (
    <MemoryTab
      api={body.api?.memory}
      initialMemoryProject={body.initialMemoryProject}
      initialMemoryLesson={body.initialMemoryLesson}
    />
  ),
  licence: (body) => (
    <LicenceTab licence={body.licence ?? null} onCopy={body.onCopy} onKey={body.onLicenceKey} />
  ),
  about: (body) => (
    <About
      api={body.api}
      advisories={body.config.securityScans.advisories}
      updates={body.updates}
      channel={effectiveChannel(body.config.updates.channel, body.updates.info?.current ?? "")}
      onChannel={(channel) => body.onChange({ updates: { channel } })}
      server={{
        setting: body.config.cockpit.port,
        onSave: body.onChange,
        onCopy: body.onCopy,
        inApp: body.inApp,
      }}
    />
  ),
}

/** Without the App around the page, the clipboard is written directly. */
const writeClipboard = (text: string) => navigator.clipboard.writeText(text)

export function Settings({
  inApp = pageOf().inApp,
  updates = NO_UPDATES,
  onCopy = writeClipboard,
  ...props
}: Props) {
  const section = sectionOf(props.tab)
  const [lead, onLead] = useState<string | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const runs = useOptionalRuns()
  // Opening Usage is an explicit ask: the plan limits are refreshed, not read from the last reading.
  const readLimits = runs?.adapter.limits
  const loadLimits = useMemo(() => readLimits, [readLimits])
  const openSession = (row: SessionRow) => {
    runs?.select(row.run)
    if (row.taskId !== null)
      window.location.hash = routeHash({ view: "task", id: row.taskId, doc: null })
  }
  // A row the sidebar's search found is brought into view: at once when it is in this section, or
  // when this section has rendered. A request the person moved past is dropped.
  useEffect(() => {
    let stop: (() => void) | undefined
    const reveal = (take: typeof takeReveal) => {
      const row = take(section.id)
      if (row === null || body.current === null) return
      stop?.()
      stop = showRow(body.current, row)
    }
    reveal(settleReveal)
    const off = onReveal(() => reveal(takeReveal))
    return () => {
      off()
      stop?.()
    }
  }, [section.id])

  return (
    <main
      className="min-h-0 flex-1 overflow-auto"
      aria-labelledby="settings-title"
      data-testid="settings"
      data-scroll-root
    >
      <div className="st-page">
        {section.id === "permissions" ? <PermissionsBack /> : null}
        <h1 id="settings-title">{section.label}</h1>
        <p data-testid="settings-lead">{(section.id === "usage" ? lead : null) ?? section.lead}</p>
      </div>
      <div className="q-sbody" ref={body} data-tab={section.id}>
        <MigrationBanner
          factoryApi={props.factoryApi}
          initialStatus={props.migrationStatus}
          projectId={props.trustScopes?.[0]?.projectId}
        />
        {BODIES[section.id]?.({
          ...props,
          inApp,
          updates,
          onCopy,
          loadLimits,
          openSession,
          onLead,
        })}
      </div>
    </main>
  )
}
