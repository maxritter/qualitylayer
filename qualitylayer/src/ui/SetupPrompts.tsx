import { HandIcon, ShieldAlertIcon } from "lucide-react"
import { useId } from "react"
import type { SetupPrompts } from "./setup-flow.ts"
import { Mark } from "./setup-parts.tsx"
import "./run/launch-choice.css"

const CHOICES = [
  {
    value: "bypass",
    title: "Run without prompts",
    icon: ShieldAlertIcon,
    line: "Agents edit files and run commands without asking. Claude Code and Codex do so outside QualityLayer too.",
  },
  {
    value: "own",
    title: "Keep their prompts",
    icon: HandIcon,
    line: "Each agent asks as its own settings say.",
  },
] as const

/** The two choices, as Setup asks them and Settings › Agents keeps them. */
export function PromptsChoice({
  value,
  disabled = false,
  onChange,
}: {
  /** null: a level from an older release that is neither. */
  value: SetupPrompts | null
  disabled?: boolean
  onChange: (value: SetupPrompts) => void
}) {
  const id = useId()
  return (
    <div className="q-launch-where q-onb-prompts" role="radiogroup" aria-label="Permission prompts">
      {CHOICES.map((choice) => (
        <label
          key={choice.value}
          className="q-launch-where-card"
          data-on={value === choice.value || undefined}
          data-off={disabled || undefined}
        >
          <input
            type="radio"
            name={id}
            value={choice.value}
            checked={value === choice.value}
            disabled={disabled}
            aria-labelledby={`${id}-${choice.value}-title`}
            aria-describedby={`${id}-${choice.value}-line`}
            onChange={() => onChange(choice.value)}
          />
          <span className="q-launch-where-dot" aria-hidden="true" />
          <span className="q-launch-where-text">
            <b>
              <choice.icon className="q-launch-where-ic" size={14} aria-hidden="true" />
              <span id={`${id}-${choice.value}-title`}>{choice.title}</span>
            </b>
            <small id={`${id}-${choice.value}-line`}>{choice.line}</small>
          </span>
        </label>
      ))}
    </div>
  )
}

/** Asked once, on a first start: whether agents run without permission prompts, the default. Drawn as a start card's two choices. */
export function PromptsStep({
  value,
  onChange,
}: {
  value: SetupPrompts
  onChange: (value: SetupPrompts) => void
}) {
  return (
    <div className="q-onb-st" data-testid="prompts-step">
      <Mark state="ok" />
      <span className="t">Permission prompts</span>
      <span className="r">Change any time in Settings › Agents</span>
      <div className="d">
        <PromptsChoice value={value} onChange={onChange} />
      </div>
    </div>
  )
}
