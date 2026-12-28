// What a Plan or a result page normally tells, as topics a person can settle for a factory, a repository or
// themselves. A page that settles none leaves each one to the agent. A settled topic is an ordinary section
// of the outline, so it can be written by hand too: `## Release and way back (leave out)`.

import { parsePageOutline } from "./page-outline.ts"
import { type PageSurface, titleKey } from "./page-parts.ts"

export type PageTopic = { title: string; hint: string }
/** `auto`: the agent shows it when the change has it. */
export type TopicChoice = "auto" | "always" | "never"

export const PAGE_TOPICS: Record<PageSurface, readonly PageTopic[]> = {
  plan: [
    {
      title: "Screens and output",
      hint: "Everything that will look, read or count differently, today beside after.",
    },
    {
      title: "How the parts connect",
      hint: "A diagram of the parts this touches, with what is new or changed marked.",
    },
    {
      title: "One run, step by step",
      hint: "A sequence diagram of one real case, and what happens when a step fails.",
    },
    {
      title: "Data and interfaces",
      hint: "Stored data, requests and answers that change, with real names, fields and an example.",
    },
    {
      title: "Decisions and alternatives",
      hint: "What was chosen and by whom, beside the strongest other way and what each costs.",
    },
    {
      title: "What stays and what is left out",
      hint: "What ships first, what keeps working as today, and what comes later or not at all.",
    },
    {
      title: "Release and way back",
      hint: "The order of the steps, what has to be there first, how to go back and what to watch.",
    },
    {
      title: "How we know it was worth it",
      hint: "The number or behaviour that should change, and what it is today.",
    },
  ],
  build: [],
  verify: [
    {
      title: "Screens as built",
      hint: "Screenshots or output recorded while testing, each with what it shows, before beside after.",
    },
    {
      title: "How it works now",
      hint: "A simple diagram of the built parts, with what this change touched marked.",
    },
    {
      title: "Checked",
      hint: "One table: the tests, the run in the real product, code health, security and each review, with results.",
    },
    {
      title: "Agents and models",
      hint: "Which agents and models built the change and which reviewed it.",
    },
    {
      title: "Where to look",
      hint: "The size in source and in tests, and the few files worth reading closely.",
    },
    {
      title: "For the reviewer",
      hint: "Choices somebody may see differently, known limits, and what has to be merged first.",
    },
    {
      title: "Different from the Plan",
      hint: "What the Plan showed, what was built, and why.",
    },
    {
      title: "Before and after in numbers",
      hint: "What was measured, against which limit or earlier value.",
    },
  ],
}

export const topicOf = (title: string, surface: PageSurface): PageTopic | undefined =>
  PAGE_TOPICS[surface].find((topic) => titleKey(topic.title) === titleKey(title))

const sectionOf = (text: string, surface: PageSurface, { title }: PageTopic) =>
  parsePageOutline(text, surface).sections.find(
    (section) => titleKey(section.title) === titleKey(title),
  )

export function topicChoice(text: string, surface: PageSurface, topic: PageTopic): TopicChoice {
  const section = sectionOf(text, surface, topic)
  if (section === undefined) return "auto"
  return section.leaveOut ? "never" : "always"
}

const headingOf = ({ title }: PageTopic, choice: TopicChoice) =>
  `## ${title}${choice === "never" ? " (leave out)" : ""}`

/** Where a new topic goes: after the ones already settled, before the factory's own sections and groups. */
function placeFor(text: string, surface: PageSurface): number {
  const next = parsePageOutline(text, surface).sections.find(
    (section) => topicOf(section.title, surface) === undefined,
  )
  return (next?.group?.line ?? next?.line ?? text.split("\n").length + 1) - 1
}

/** The outline with one topic settled another way; everything else in it stays as written. */
export function withTopic(
  text: string,
  surface: PageSurface,
  topic: PageTopic,
  choice: TopicChoice,
): string {
  const lines = text.trimEnd().split("\n")
  const section = sectionOf(text, surface, topic)
  if (section === undefined) {
    if (choice === "auto") return text
    const at = placeFor(text.trimEnd(), surface)
    const words = [headingOf(topic, choice), "", topic.hint, ""]
    lines.splice(at, 0, ...(at >= lines.length ? ["", ...words] : words))
  } else if (choice === "auto") {
    const blank = lines[section.end]?.trim() === "" ? 1 : 0
    lines.splice(section.line - 1, section.end - section.line + 1 + blank)
  } else lines[section.line - 1] = headingOf(topic, choice)
  return `${lines.join("\n").trimEnd()}\n`
}
