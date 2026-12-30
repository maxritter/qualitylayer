import { cn } from "cn"
import type { KeyboardEvent, Ref, TextareaHTMLAttributes } from "react"

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange"> & {
  value: string
  onValue: (text: string) => void
  /** One line of words that may wrap: Enter adds no line and a paste loses its breaks. */
  oneLine?: boolean
  fieldRef?: Ref<HTMLTextAreaElement>
}

/** Each line break, with the spaces around it, as one space. */
const inOneLine = (text: string): string =>
  text.replace(/\s+/g, (space) => (space.includes("\n") ? " " : space))

/** A text field as tall as its words: the same words, unseen in the same cell, give it its height. */
export function GrowField({
  value,
  onValue,
  oneLine = false,
  fieldRef,
  className,
  ...field
}: Props) {
  const keepOneLine = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault()
  }
  return (
    <div className={cn("cpr-grow", className)} data-words={value}>
      <textarea
        {...field}
        ref={fieldRef}
        rows={1}
        value={value}
        onKeyDown={oneLine ? keepOneLine : undefined}
        onChange={({ target }) => onValue(oneLine ? inOneLine(target.value) : target.value)}
      />
    </div>
  )
}
