// What a page normally tells, and the person's word on each topic: the agent decides, always, or never.
import { CircleSlashIcon, type LucideIcon, PinIcon, SparklesIcon } from "lucide-react"
import type { PageSurface } from "../../core/factory/page-outline.ts"
import {
  PAGE_TOPICS,
  type TopicChoice,
  topicChoice,
  withTopic,
} from "../../core/factory/page-topics.ts"
import { Segmented } from "../Segmented.tsx"

const choice = (id: TopicChoice, label: string, Icon: LucideIcon, hint: string) => ({
  id,
  label,
  icon: <Icon aria-hidden="true" />,
  hint,
})
const CHOICES = [
  choice("auto", "Auto", SparklesIcon, "The agent shows it when the change has it"),
  choice("always", "Always", PinIcon, "On every page of this stage"),
  choice("never", "Leave out", CircleSlashIcon, "Never on the page"),
]

export function TopicList({
  text,
  surface,
  onChange,
}: {
  text: string
  surface: PageSurface
  onChange: (text: string) => void
}) {
  return (
    <ul className="fac-topics">
      {PAGE_TOPICS[surface].map((topic) => (
        <li key={topic.title}>
          <span>
            <b>{topic.title}</b>
            <small>{topic.hint}</small>
          </span>
          <Segmented
            size="sm"
            label={topic.title}
            value={topicChoice(text, surface, topic)}
            options={CHOICES}
            onChange={(choice) => onChange(withTopic(text, surface, topic, choice))}
          />
        </li>
      ))}
    </ul>
  )
}
