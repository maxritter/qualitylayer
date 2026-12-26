// Settings › Webhooks: the note that sends inbound schedules and triggers to a factory's Automations tab.

import { CalendarClockIcon } from "lucide-react"
import { useEffect, useState } from "react"
import type { FactoryBrowserApi } from "../../factory-contracts.ts"
import type { Api } from "../api.ts"
import { routeHash } from "../hooks.ts"

export type WatcherLink = { href: string; label: "Open watcher" | "Set up a watcher" }

/**
 * Where the inbound note leads: the Automations tab of the first automation factory found, the
 * current project's first; with none, the Factories directory of that project to set one up. It
 * never stands in another blueprint for a watcher.
 */
export async function findWatcher(
  factories: Pick<FactoryBrowserApi, "list">,
  projectIds: readonly string[],
): Promise<WatcherLink> {
  for (const project of projectIds) {
    try {
      const { factories: found } = await factories.list(project)
      const watcher = found.find(
        (entry) => entry.kind === "automation" && entry.valid !== false && !entry.builtIn,
      )
      if (watcher !== undefined)
        return {
          href: routeHash({
            view: "factories",
            factoryId: watcher.id,
            project,
            tab: "automations",
          }),
          label: "Open watcher",
        }
    } catch {
      // A project that cannot be read is skipped; the next one may hold the watcher.
    }
  }
  const first = projectIds[0]
  return {
    href: routeHash(
      first === undefined ? { view: "factories" } : { view: "factories", scope: first },
    ),
    label: "Set up a watcher",
  }
}

/** The projects to look in, the current one first. */
function useProjectIds(api: Api | undefined, current: string): string[] | null {
  const [ids, setIds] = useState<string[] | null>(null)
  useEffect(() => {
    let live = true
    Promise.resolve()
      .then(() => api?.projects() ?? [])
      .then(
        (projects) => {
          const all = projects.map((project) => project.id)
          if (live)
            setIds(all.includes(current) ? [current, ...all.filter((id) => id !== current)] : all)
        },
        () => live && setIds([]),
      )
    return () => {
      live = false
    }
  }, [api, current])
  return ids
}

export function InboundAutomationsNote({
  api,
  factories,
  current,
}: {
  api: Api | undefined
  factories: Pick<FactoryBrowserApi, "list">
  current: string
}) {
  const ids = useProjectIds(api, current)
  const [link, setLink] = useState<WatcherLink | null>(null)
  useEffect(() => {
    if (ids === null) return
    let live = true
    void findWatcher(factories, ids).then((found) => live && setLink(found))
    return () => {
      live = false
    }
  }, [factories, ids])
  return (
    <div className="q-moved" data-testid="webhooks-inbound-note">
      <CalendarClockIcon className="size-[15px] shrink-0" aria-hidden="true" />
      <span className="q-moved-text">
        Outbound events only. Inbound schedules and triggers live in{" "}
        <code>Factories › Automations</code>.
      </span>
      {link !== null ? (
        <span className="q-moved-actions">
          <a className="q-btn" href={link.href} data-testid="webhooks-watcher-link">
            {link.label}
          </a>
        </span>
      ) : null}
    </div>
  )
}
