// Reusable multi-way icon-segment controls for declared factory `parameters`.
// Shared between Factory Studio Inspector (WS3) and New Task dialog (WS4).
import { RotateCcwIcon } from "lucide-react"
import type { ReactElement } from "react"
import { ownValue } from "../../core/own-value.ts"
import type { FactoryParameterDef } from "../../factory-contracts.ts"
import { Switch } from "../components/ui/switch.tsx"
import { iconByName } from "./factory-icons.ts"
import { orderedChoices, paramLabel, visibleParameter } from "./standard-config.ts"
import "./factory.css"

export type FactoryParamsControlsProps = {
  parameters: Readonly<Record<string, FactoryParameterDef>>
  values: Readonly<Record<string, string | boolean | number>>
  onChange: (id: string, value: string | boolean | number) => void
  scope?: "task" | "preset" | "all"
  disabled?: boolean
}

function humanizeId(id: string): string {
  return id
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .replace(/^./, (ch) => ch.toUpperCase())
}

export function FactoryParamsControls({
  parameters,
  values,
  onChange,
  scope = "all",
  disabled = false,
}: FactoryParamsControlsProps): ReactElement | null {
  const entries = Object.entries(parameters).filter(
    ([, def]) => visibleParameter(def) && (scope === "all" || def.scope === scope),
  )
  if (entries.length === 0) return null

  return (
    <div className="fac-params" data-testid="factory-params-controls">
      {entries.map(([id, def]) => (
        <ParamRow
          key={id}
          id={id}
          def={def}
          current={ownValue(values, id) ?? def.default}
          disabled={disabled || Boolean(def.locked)}
          onChange={(value) => onChange(id, value)}
        />
      ))}
    </div>
  )
}

type ParamValue = string | boolean | number
type ControlProps<Def extends FactoryParameterDef = FactoryParameterDef> = {
  def: Def
  label: string
  current: ParamValue
  disabled: boolean
  onChange: (value: ParamValue) => void
}
type DefOf<Type extends FactoryParameterDef["type"]> = Extract<FactoryParameterDef, { type: Type }>

/** One parameter: its name, the way back to its default, and the control its type asks for. */
function ParamRow({
  id,
  def,
  current,
  disabled,
  onChange,
}: Omit<ControlProps, "label"> & { id: string }) {
  // A factory's own words first: Bugfix asks for its root cause, not for a Plan.
  const label = def.label ?? paramLabel(def)
  return (
    <div className="fac-param-row" data-param-id={id}>
      <div className="fac-param-head">
        <span className="fac-param-label" title={id}>
          {label}
        </span>
        {current !== def.default && !disabled ? (
          <button
            type="button"
            className="fac-param-reset"
            onClick={() => onChange(def.default)}
            title={`Reset ${label} to default`}
            aria-label={`Reset ${label} to default`}
          >
            <RotateCcwIcon size={12} aria-hidden="true" />
            <span>Reset</span>
          </button>
        ) : null}
      </div>
      <ParamControl
        def={def}
        label={label}
        current={current}
        disabled={disabled}
        onChange={onChange}
      />
      {def.description ? <p className="fac-param-desc">{def.description}</p> : null}
    </div>
  )
}

function ParamControl({ def, ...rest }: ControlProps) {
  switch (def.type) {
    case "enum":
      return <ChoiceControl def={def} {...rest} />
    case "boolean":
      return <SwitchControl def={def} {...rest} />
    case "number":
      return <NumberControl def={def} {...rest} />
    default:
      return <TextControl def={def} {...rest} />
  }
}

function ChoiceControl({ def, label, current, disabled, onChange }: ControlProps<DefOf<"enum">>) {
  return (
    <fieldset className="fac-seg" aria-label={label} disabled={disabled}>
      {orderedChoices(def).map((choice) => {
        const Icon = choice.icon ? iconByName(choice.icon) : null
        return (
          <button
            key={choice.value}
            type="button"
            aria-pressed={current === choice.value}
            disabled={disabled}
            className="fac-seg-btn"
            title={choice.description}
            onClick={() => onChange(choice.value)}
          >
            {Icon ? <Icon size={13} aria-hidden="true" /> : null}
            <span>{choice.label ?? humanizeId(choice.value)}</span>
          </button>
        )
      })}
    </fieldset>
  )
}

function SwitchControl({ label, current, disabled, onChange }: ControlProps<DefOf<"boolean">>) {
  return (
    <div className="fac-param-bool">
      <Switch
        checked={Boolean(current)}
        disabled={disabled}
        aria-label={label}
        onCheckedChange={(next) => onChange(next)}
      />
      <span className="fac-param-bool-text">{current ? "On" : "Off"}</span>
    </div>
  )
}

function NumberControl({ def, label, current, disabled, onChange }: ControlProps<DefOf<"number">>) {
  return (
    <input
      type="number"
      className="fac-input"
      aria-label={label}
      disabled={disabled}
      min={def.min}
      max={def.max}
      step={def.step}
      value={typeof current === "number" ? current : Number(def.default)}
      onChange={(e) => {
        const parsed = Number(e.target.value)
        if (Number.isFinite(parsed)) onChange(parsed)
      }}
    />
  )
}

function TextControl({ def, label, current, disabled, onChange }: ControlProps<DefOf<"string">>) {
  return (
    <input
      type="text"
      className="fac-input"
      aria-label={label}
      disabled={disabled}
      maxLength={def.maxLength}
      pattern={def.pattern}
      value={typeof current === "string" ? current : String(def.default)}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}
