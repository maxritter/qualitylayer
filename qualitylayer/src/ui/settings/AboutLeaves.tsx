// Settings › About, What leaves this computer: every connection QualityLayer makes or starts, one line
// each with when. A new outside address in the code gets its row here and in the docs' privacy table.

import {
  BotIcon,
  DownloadIcon,
  EyeOffIcon,
  FlagIcon,
  GitPullRequestIcon,
  KeyRoundIcon,
  MonitorIcon,
  RefreshCwIcon,
  ShareIcon,
  ShieldCheckIcon,
  WebhookIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import type { Advisories } from "../../core/config-values.ts"
import { SettingRow, SettingsGroup } from "./Rows.tsx"

export const PRIVACY_URL = "https://qualitylayer.dev/docs/reference/files#privacy"

const ICON = "size-[15px]"

type Leaving = { label: string; hint: string; when: string; icon: ReactNode }

const ADVISORIES: Record<Advisories, Pick<Leaving, "hint" | "when">> = {
  online: {
    hint: "To osv.dev: the package names and versions of a changed lockfile.",
    when: "When a check reads a lockfile",
  },
  local: {
    hint: "No package names are sent. The advisory database comes from Google's servers and is read here.",
    when: "Download only",
  },
}

const leaving = (advisories: Advisories): Leaving[] => [
  {
    label: "Your agents",
    hint: "To each agent's own provider: your requests and what the agent reads. Its models and plan limits come from there.",
    when: "While you use them",
    icon: <BotIcon className={ICON} />,
  },
  {
    label: "Git and tickets",
    hint: "To GitHub, GitLab, Bitbucket or Jira, with your own sign-in: commits, pull requests and comments.",
    when: "When a task uses them",
    icon: <GitPullRequestIcon className={ICON} />,
  },
  {
    label: "Dependency advisories",
    ...ADVISORIES[advisories],
    icon: <ShieldCheckIcon className={ICON} />,
  },
  {
    label: "Licence check",
    hint: "To qualitylayer.dev and Polar: your licence key, a code for this computer and its name.",
    when: "Once a day",
    icon: <KeyRoundIcon className={ICON} />,
  },
  {
    label: "Update checks",
    hint: "To qualitylayer.dev and GitHub: the App's version and update channel.",
    when: "Once an hour",
    icon: <RefreshCwIcon className={ICON} />,
  },
  {
    label: "Tool downloads",
    hint: "The code scanners come from GitHub, your project's Qlty linters and the agents you install from their makers.",
    when: "In Setup and after updates",
    icon: <DownloadIcon className={ICON} />,
  },
  {
    label: "Shared links",
    hint: "To ShipStatic: the page you share, for about 3 days or as long as you choose with your own key.",
    when: "Only when you make a link",
    icon: <ShareIcon className={ICON} />,
  },
  {
    label: "Webhooks",
    hint: "To the addresses you add: task events with their titles and questions.",
    when: "Only if you add one",
    icon: <WebhookIcon className={ICON} />,
  },
  {
    label: "Your machines",
    hint: "Over SSH: the tasks and sessions you run there.",
    when: "Only if you add one",
    icon: <MonitorIcon className={ICON} />,
  },
  {
    label: "Issues you open",
    hint: "To GitHub, in the link: App, OS and agent versions, the page, the error count and what you write.",
    when: "When you open the link",
    icon: <FlagIcon className={ICON} />,
  },
  {
    label: "Usage events",
    hint: "QualityLayer sends none.",
    when: "None",
    icon: <EyeOffIcon className={ICON} />,
  },
]

/** The labels of the rows, for the search. */
export const LEAVES_LABELS: readonly string[] = leaving("online").map((row) => row.label)

export function LeavesGroup({ advisories }: { advisories: Advisories }) {
  return (
    <SettingsGroup
      testId="privacy-disclosure"
      title="What leaves this computer"
      end={
        <a className="q-link" href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">
          Privacy
        </a>
      }
    >
      {leaving(advisories).map(({ label, hint, when, icon }) => (
        <SettingRow key={label} label={label} icon={icon} hint={hint}>
          <span className="q-sr-value">{when}</span>
        </SettingRow>
      ))}
    </SettingsGroup>
  )
}
