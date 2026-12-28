import {
  CheckIcon,
  ChevronDownIcon,
  CirclePlusIcon,
  ClipboardCheckIcon,
  ClockIcon,
  InfoIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import type { QuestionChoice } from "../../core/task/question.ts"
import { withoutRecommendationMarker } from "../../interaction/question-recommendations.ts"
import { InlineMarkdown } from "../reader/DocReader.tsx"
import { MermaidBlock } from "../reader/MermaidBlock.tsx"
import { FACT_KIND_WORDS, type FactKind, factKind } from "./fact-kind.ts"

/** The toggles of a multi-select question: which choices are on, and the way to turn one. */
export type ChoiceMulti = { on: number[]; toggle: (index: number) => void }

export type ChoiceRowData = {
  choice: QuestionChoice
  index: number
  key: number
  recommended: boolean
  facts: { term?: string; value: string }[]
  diagram: string | undefined
  artifact: string | undefined
  details: boolean
}

const FACT_ICON = {
  timing: ClockIcon,
  adds: CirclePlusIcon,
  why: InfoIcon,
  evidence: ClipboardCheckIcon,
} satisfies Record<FactKind, unknown>

const choiceLabel = (choice: Pick<QuestionChoice, "label" | "words">) =>
  choice.words === true && !choice.label.endsWith("…") ? `${choice.label}…` : choice.label

function rowClass(base: string, row: ChoiceRowData, open: boolean) {
  return [base, row.recommended ? "rec" : "", open ? "open" : ""]
    .join(" ")
    .replace(/ +/g, " ")
    .trim()
}

function FactMark({ kind }: { kind: FactKind }) {
  const Icon = FACT_ICON[kind]
  return (
    <span
      className="cl-fk"
      data-kind={kind}
      title={FACT_KIND_WORDS[kind]}
      role="img"
      aria-label={FACT_KIND_WORDS[kind]}
    >
      <Icon aria-hidden="true" />
    </span>
  )
}

export function ChoiceCopy({
  row,
  gist,
  markdown,
}: {
  row: ChoiceRowData
  gist: boolean
  markdown: boolean
}) {
  const first = row.choice.facts?.[0]
  const label = row.recommended
    ? choiceLabel({ ...row.choice, label: withoutRecommendationMarker(row.choice.label) })
    : choiceLabel(row.choice)
  return (
    <span className="cl-copy">
      {row.recommended ? <span className="cl-rec">Recommended</span> : null}
      <span className="cl-label">{markdown ? <InlineMarkdown text={label} /> : label}</span>
      {gist && first !== undefined ? (
        <span className="cl-gist">
          <InlineMarkdown text={first} />
        </span>
      ) : null}
    </span>
  )
}

function ChoiceFacts({ row, testId }: { row: ChoiceRowData; testId: string }) {
  if (row.facts.length === 0) return null
  return (
    <ul className="cl-facts" data-testid={`${testId}-facts`}>
      {row.facts.map((fact) => (
        <li key={fact.term === undefined ? fact.value : `${fact.term}:${fact.value}`}>
          <FactMark kind={factKind(fact.value, fact.term)} />
          <span>
            {fact.term !== undefined ? <b className="cl-term">{fact.term}: </b> : null}
            <InlineMarkdown text={fact.value} />
          </span>
        </li>
      ))}
    </ul>
  )
}

/** A flowchart written top to bottom, drawn left to right: under the facts the frame has the card's width. */
export function leftToRight(source: string): string {
  return source.replace(/^([^\S\r\n\u2028\u2029]*(?:flowchart|graph)\s+)(?:TB|TD)\b/im, "$1LR")
}

/**
 * A diagram as a thumbnail at the card's width: drawn left to right, scaled to fit whole, in a frame
 * reserved before it loads (Enlarge shows it full size). Nothing sits beside it, so a short list of
 * facts above never leaves a hole.
 */
export function Thumbnail({
  source,
  theme,
  testId,
}: {
  source: string
  theme: string
  testId: string
}) {
  const drawn = leftToRight(source)
  return (
    <div className="cl-dg" data-testid={`${testId}-diagram`}>
      <MermaidBlock key={`${theme}:${drawn}`} source={drawn} theme={theme} enlarge />
    </div>
  )
}

function ChoiceBody({
  row,
  id,
  theme,
  testId,
  screen,
  children,
}: {
  row: ChoiceRowData
  id: string
  theme: string
  testId: string
  screen: ((reference: string) => ReactNode) | undefined
  children?: ReactNode
}) {
  return (
    <div className="cl-body" id={id}>
      <ChoiceFacts row={row} testId={testId} />
      {row.diagram !== undefined ? (
        <Thumbnail source={row.diagram} theme={theme} testId={testId} />
      ) : null}
      {row.artifact !== undefined ? screen?.(row.artifact) : null}
      {children}
    </div>
  )
}

type SharedRowProps = {
  row: ChoiceRowData
  idPrefix: string
  theme: string
  testId: string
  disabled: boolean
  /** The agent asks it in its own window: the row is read here, and answered there. */
  readOnly?: boolean | undefined
  markdown: boolean
  isOpen: boolean
  screen: ((reference: string) => ReactNode) | undefined
  onFlip: () => void
  onChoose?: (index: number) => void
  multi?: ChoiceMulti | undefined
  chosen?: number | undefined
}

function MultiChoiceRow(props: SharedRowProps & { multi: ChoiceMulti }) {
  const { row, idPrefix, theme, testId, disabled, markdown, isOpen, screen, onFlip, multi } = props
  const common = {
    "data-testid": testId,
    "data-index": row.index,
    "data-recommended": row.recommended ? "true" : undefined,
  }
  const shortcut = row.key <= 9 ? String(row.key) : undefined
  const id = `${idPrefix}-choice-${row.index}`
  const on = multi.on.includes(row.index)
  return (
    <div className={rowClass("cl-row cl-multi", row, isOpen)}>
      <label className="cl-multi-pick" {...common} data-disabled={disabled || undefined}>
        <input
          type="checkbox"
          className="sr-only"
          checked={on}
          disabled={disabled}
          aria-keyshortcuts={shortcut}
          onChange={() => multi.toggle(row.index)}
        />
        <span className="cl-tick" aria-hidden="true">
          {on ? <CheckIcon /> : null}
        </span>
        <ChoiceCopy row={row} gist={row.details && !isOpen} markdown={markdown} />
        <span className="cl-key" aria-hidden="true">
          {row.key}
        </span>
      </label>
      {row.details ? (
        <button
          type="button"
          className="cl-chev-btn"
          aria-expanded={isOpen}
          aria-controls={id}
          aria-label={`Details of choice ${row.key}`}
          data-testid={`${testId}-head`}
          onClick={onFlip}
        >
          <ChevronDownIcon aria-hidden="true" />
        </button>
      ) : null}
      {isOpen ? (
        <ChoiceBody row={row} id={id} theme={theme} testId={testId} screen={screen} />
      ) : null}
    </div>
  )
}

export function InteractiveChoiceRow(props: SharedRowProps) {
  const {
    row,
    idPrefix,
    theme,
    testId,
    disabled,
    markdown,
    isOpen,
    screen,
    onFlip,
    onChoose,
    multi,
    chosen,
  } = props
  const { readOnly = false } = props
  if (!readOnly && multi !== undefined && row.choice.words !== true) {
    return <MultiChoiceRow {...props} multi={multi} />
  }
  const common = {
    "data-testid": testId,
    "data-index": row.index,
    "data-recommended": row.recommended ? "true" : undefined,
  }
  const shortcut = !readOnly && row.key <= 9 ? String(row.key) : undefined
  if (!row.details && readOnly)
    return (
      <div className={rowClass("cl-row cl-pick cl-read", row, false)} {...common}>
        <span className="cl-key">{row.key}</span>
        <ChoiceCopy row={row} gist={false} markdown={markdown} />
      </div>
    )
  if (!row.details) {
    return (
      <button
        type="button"
        className={rowClass("cl-row cl-pick", row, false)}
        disabled={disabled}
        aria-keyshortcuts={shortcut}
        aria-current={chosen === row.index ? "true" : undefined}
        onClick={() => onChoose?.(row.index)}
        {...common}
      >
        <span className="cl-key">{row.key}</span>
        <ChoiceCopy row={row} gist={false} markdown={markdown} />
        {chosen === row.index ? <CheckIcon className="cl-chosen" aria-hidden="true" /> : null}
      </button>
    )
  }
  const id = `${idPrefix}-choice-${row.index}`
  return (
    <div className={rowClass("cl-row", row, isOpen)} {...common}>
      <button
        type="button"
        className="cl-head"
        aria-expanded={isOpen}
        aria-controls={id}
        aria-keyshortcuts={shortcut}
        data-testid={`${testId}-head`}
        onClick={onFlip}
      >
        <span className="cl-key">{row.key}</span>
        <ChoiceCopy row={row} gist={!isOpen} markdown={markdown} />
        <span className="cl-chev" aria-hidden="true">
          <ChevronDownIcon />
        </span>
      </button>
      {isOpen ? (
        <ChoiceBody row={row} id={id} theme={theme} testId={testId} screen={screen}>
          {readOnly ? null : (
            <div className="cl-go">
              <button
                type="button"
                className={row.recommended ? "q-btn primary" : "q-btn"}
                disabled={disabled}
                data-testid={`${testId}-choose`}
                onClick={() => onChoose?.(row.index)}
              >
                <CheckIcon aria-hidden="true" />
                Choose this
              </button>
            </div>
          )}
        </ChoiceBody>
      ) : null}
    </div>
  )
}
