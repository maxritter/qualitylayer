// Where the task's agent asks in its own window, the page says who asks and where to answer, and names
// the questions. It draws no choices: whatever looks like an answer here would be taken for one. The
// pictures the answers are about open on request, because a terminal cannot show them.

import type { Question } from "../../core/task/question.ts"
import { routeHash } from "../hooks-route.ts"
import { AgentMark } from "../kit/marks/AgentMark.tsx"
import { agentInfo } from "../model.ts"
import { InlineMarkdown } from "../reader/DocReader.tsx"
import { Thumbnail } from "./ChoiceListRows.tsx"
import { QuestionScreen, questionScreens } from "./QuestionScreen.tsx"
import "./asked-there.css"

type Shown = Pick<Parameters<typeof QuestionScreen>[0], "task" | "onOpen">

function Pictures({ question, theme, shown }: { question: Question; theme: string; shown: Shown }) {
  const drawn = question.choices.filter(({ artifact, diagram }) => artifact ?? diagram)
  const screens = questionScreens(question)
  if (drawn.length + screens.length === 0) return null
  return (
    <details>
      <summary>Show the pictures</summary>
      {screens.map((reference) => (
        <QuestionScreen key={reference} reference={reference} {...shown} />
      ))}
      {drawn.map(({ label, artifact, diagram }) => (
        <figure key={label}>
          <figcaption>{label}</figcaption>
          {artifact ? <QuestionScreen reference={artifact} {...shown} /> : null}
          {diagram ? <Thumbnail source={diagram} theme={theme} testId="asked-there" /> : null}
        </figure>
      ))}
    </details>
  )
}

export function AskedThere({
  agent,
  questions,
  theme,
  ...shown
}: {
  agent: string | undefined
  questions: Question[]
  theme: string
} & Shown) {
  const { name } = agentInfo(agent)
  const many = questions.length > 1
  const title = `${name} asks you ${many ? `${questions.length} questions` : "a question"}`
  return (
    <section className="at" aria-label={title} data-testid="asked-there" tabIndex={-1}>
      <header>
        <AgentMark agent={agent} size={22} />
        <div>
          <h2>{title}</h2>
          <p>Answer in the window where {name} runs. This page goes on by itself.</p>
        </div>
      </header>
      <ol data-many={many || undefined}>
        {questions.map((question) => (
          <li key={question.id} data-question-id={question.id}>
            <InlineMarkdown text={question.question} />
            <Pictures question={question} theme={theme} shown={shown} />
          </li>
        ))}
      </ol>
      <footer>
        Rather answer in the App? Choose it for your next tasks in{" "}
        <a className="q-link" href={routeHash({ view: "settings", tab: "general" })}>
          Settings › General
        </a>
        .
      </footer>
    </section>
  )
}
