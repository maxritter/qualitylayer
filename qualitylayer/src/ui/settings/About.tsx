// Settings › About: the version with whether an update is ready and when it was last looked for (the
// header's status), the update channel, the open factory catalogue and who built QualityLayer, what is new in
// that version from its release notes, where to find help and open an issue, and what leaves this
// computer. The App checks for updates every hour.

import {
  BookOpenIcon,
  FactoryIcon,
  FlaskConicalIcon,
  HardDriveIcon,
  LifeBuoyIcon,
  PackageCheckIcon,
  PackageIcon,
  RadioTowerIcon,
  RefreshCwIcon,
  RouteIcon,
  UserRoundIcon,
} from "lucide-react"
import { type ComponentProps, type ReactNode, useState } from "react"
import type { Advisories, UpdateChannel } from "../../core/config-values.ts"
import { issueUrl } from "../../core/feedback/issue.ts"
import { ADD_UPDATES_URL } from "../../core/licensing-client/links.ts"
import { sizeWords } from "../../core/size-words.ts"
import { compareVersions } from "../../core/update/versions.ts"
import type { Api, Release } from "../api.ts"
import { showFileInFolderLabel } from "../file-action-labels.ts"
import { useQuery } from "../hooks.ts"
import { untilWords } from "../licence-words.ts"
import { offersHostActions } from "../machines/framed.ts"
import { recentErrors } from "../report.ts"
import { tourLocation } from "../tour/location.ts"
import { pausedTour } from "../tour/session.ts"
import type { Updates } from "../Updates.tsx"
import { LeavesGroup } from "./AboutLeaves.tsx"
import { AboutReleaseNotes, describeUpdateStatus } from "./AboutReleaseNotes.tsx"
import { Choice, SettingRow, SettingsGroup } from "./Rows.tsx"
import { ServerPortGroup } from "./ServerPort.tsx"

export { checkedWords, whenWords } from "./AboutReleaseNotes.tsx"

export const DOCS_URL = "https://qualitylayer.dev/docs/"
const SOURCE_URL = "https://github.com/maxritter/qualitylayer"
const FACTORIES_URL = `${SOURCE_URL}/tree/main/factory`
const AUTHOR_URL = "https://maxritter.net"

/** What the channel row says it does: Beta also offers prereleases, and a newer stable replaces a beta. */
const CHANNEL_SAYS: Record<UpdateChannel, string> = {
  stable: "Stable releases only. Choose Beta to try new features before they ship.",
  beta: "You get betas first and move to each stable release when it is newer. If something breaks, report a problem below.",
}

const ICON = "size-[15px]"

/** What the QualityLayer home holds, measured once when the page opens, and the way to see it. */
function DiskUseRow({ api }: { api: Pick<Api, "diskUse" | "revealHome"> }) {
  const measured = useQuery(() => Promise.resolve().then(() => api.diskUse?.() ?? null), [])
  const [refused, setRefused] = useState<string | null>(null)
  const size = measured.data
  let hint: ReactNode
  if (refused !== null) hint = refused
  else if (measured.loading) hint = "Measuring…"
  else if (size === null || measured.error !== null) hint = "The size could not be measured."
  else
    hint = (
      <>
        {size.partial ? "At least " : ""}
        {sizeWords(size.bytes)} in <span className="font-mono text-[12.5px]">{size.path}</span>.
        Logs and run records are capped.
      </>
    )
  return (
    <SettingRow
      label="Disk use"
      testId="about-disk"
      hint={hint}
      icon={<HardDriveIcon className={ICON} />}
    >
      {offersHostActions() ? (
        <button
          type="button"
          className="q-btn"
          onClick={() => {
            setRefused(null)
            Promise.resolve()
              .then(() => api.revealHome?.())
              .catch((cause: unknown) =>
                setRefused(
                  cause instanceof Error ? cause.message : "The folder could not be opened.",
                ),
              )
          }}
        >
          {showFileInFolderLabel()}
        </button>
      ) : null}
    </SettingRow>
  )
}

/** The one open-source part, and who built QualityLayer. */
function SourceGroup() {
  return (
    <SettingsGroup
      testId="about-source"
      title="Source and author"
      end={
        <a className="q-link" href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
          Source on GitHub
        </a>
      }
    >
      <SettingRow
        label="Open factories"
        hint="The factory catalogue, open source under Apache-2.0."
        icon={<FactoryIcon className={ICON} />}
      >
        <a className="q-btn" href={FACTORIES_URL} target="_blank" rel="noopener noreferrer">
          Open catalogue
        </a>
      </SettingRow>
      <SettingRow
        label="Built by Max Ritter"
        hint="Independent engineer for AI-native products."
        icon={<UserRoundIcon className={ICON} />}
      >
        <a className="q-btn" href={AUTHOR_URL} target="_blank" rel="noopener noreferrer">
          About Max
        </a>
      </SettingRow>
    </SettingsGroup>
  )
}

/** Where to read the docs, the tour, and a prefilled GitHub issue with basic App and OS details. */
function HelpGroup({ api }: { api?: Pick<Api, "feedbackPreview"> }) {
  const paused = pausedTour()
  const details = useQuery(
    () =>
      Promise.resolve()
        .then(() =>
          api === undefined
            ? undefined
            : api.feedbackPreview({ page: "Settings › About", errors: recentErrors() }),
        )
        .catch(() => undefined),
    [],
  )
  const issue = issueUrl({
    kind: "bug",
    title: "",
    description: "",
    ...(details.data ? { diagnostics: details.data } : {}),
  })
  return (
    <SettingsGroup testId="about-help" title="Help">
      <SettingRow
        label="Documentation"
        hint="qualitylayer.dev/docs"
        icon={<BookOpenIcon className={ICON} />}
      >
        <a className="q-btn" href={DOCS_URL} target="_blank" rel="noopener noreferrer">
          Open docs
        </a>
      </SettingRow>
      <SettingRow
        label="App tour"
        hint="Explore the Board, planned changes, Chat, artifacts and Settings."
        icon={<RouteIcon className={ICON} />}
      >
        <button
          type="button"
          className="q-btn"
          onClick={() =>
            window.location.assign(tourLocation(window.location, true, paused?.at ?? 0))
          }
        >
          {paused ? "Continue tour" : "Replay tour"}
        </button>
      </SettingRow>
      <SettingRow
        label="Something wrong or a wish?"
        icon={<LifeBuoyIcon className={ICON} />}
        hint="Opens a prefilled GitHub issue in your browser; opening it sends GitHub your App, OS and agent versions, the page and the error count. Every issue is read; there is no promise when or whether it ships."
      >
        <a
          className="q-btn"
          href={issue}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="about-open-issue"
        >
          Open issue
        </a>
      </SettingRow>
    </SettingsGroup>
  )
}

export function About({
  api,
  advisories,
  updates,
  channel,
  onChannel,
  server,
}: {
  api?: Api
  /** Where dependency checks look (Settings › General), which decides what they send. */
  advisories: Advisories
  updates: Updates
  /** The channel updates are offered on: the person's choice, or the one the install belongs to. */
  channel: UpdateChannel
  onChannel: (channel: UpdateChannel) => void
  /** What the Server group needs of the page: the port setting and how to save, copy and tell the App's window. */
  server?: Omit<ComponentProps<typeof ServerPortGroup>, "api">
}) {
  const { info } = updates
  const releases = useQuery<Release[]>(
    () => Promise.resolve().then(() => (api === undefined ? [] : api.releases())),
    [channel, info?.available],
  )
  const all = releases.data ?? []
  const running = info?.current ?? ""
  const localRelease = /^(\d+\.\d+\.\d+(?:-beta\.\d+)?)\.\d+$/.exec(running)?.[1]
  const ready = info !== null && info.available !== null
  const shown = ready ? (info.available as string) : running
  const notes = all.find((r) => r.version === shown)?.notes ?? (ready ? info.notes : null)
  const earlier = all.filter((release) => compareVersions(release.version, shown) < 0)
  const { line, button } = describeUpdateStatus(updates, localRelease)
  const primaryUpdate = ready && info?.managed && info.state === "ready"

  return (
    <div className="q-sgs">
      <SettingsGroup
        testId="about-version"
        title={`QualityLayer ${running}`}
        end={<span data-testid="about-line">{line}</span>}
      >
        <SettingRow
          label="Check for updates"
          hint="QualityLayer checks every hour, downloads in the background and asks before it restarts."
          icon={<RefreshCwIcon className={ICON} />}
        >
          {button !== null ? (
            <button
              type="button"
              className={primaryUpdate ? "q-btn primary" : "q-btn"}
              disabled={button.busy === true}
              onClick={button.onClick}
            >
              {button.label}
            </button>
          ) : undefined}
        </SettingRow>
        {info?.withheld !== undefined ? (
          <SettingRow
            testId="about-withheld"
            label={`Version ${info.withheld.version} is out`}
            hint={`Your updates ended on ${untilWords(info.withheld.until)}.`}
            icon={<PackageIcon className={ICON} />}
          >
            <a className="q-btn" href={ADD_UPDATES_URL} target="_blank" rel="noopener noreferrer">
              Add a year of updates
            </a>
          </SettingRow>
        ) : null}
        <SettingRow
          label="Update channel"
          hint={<span data-testid="about-channel-says">{CHANNEL_SAYS[channel]}</span>}
          icon={<RadioTowerIcon className={ICON} />}
        >
          <Choice
            label="Update channel"
            value={channel}
            options={[
              { id: "stable", name: "Stable", icon: <PackageCheckIcon className="size-[13px]" /> },
              { id: "beta", name: "Beta", icon: <FlaskConicalIcon className="size-[13px]" /> },
            ]}
            onChange={onChannel}
            testId="about-channel"
          />
        </SettingRow>
        {api?.diskUse !== undefined ? <DiskUseRow api={api} /> : null}
      </SettingsGroup>

      <SourceGroup />

      <AboutReleaseNotes
        shown={shown}
        notes={notes}
        loading={releases.loading}
        error={releases.error}
        earlier={earlier}
      />

      <HelpGroup api={api} />

      <LeavesGroup advisories={advisories} />

      {api?.serverPort !== undefined && api.restartServer !== undefined && server !== undefined ? (
        <ServerPortGroup
          api={{ serverPort: api.serverPort, restartServer: api.restartServer }}
          {...server}
        />
      ) : null}
    </div>
  )
}
