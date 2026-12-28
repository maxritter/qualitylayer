// The controls at the right end of a row: a chosen value that opens its choices, a switch, a field.
import { CheckIcon, ChevronDownIcon, SlidersHorizontalIcon } from "lucide-react"
import { type ReactNode, useId, useState } from "react"
import type { FactoryParameterDef } from "../../../factory-contracts.ts"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.tsx"
import { Switch } from "../../components/ui/switch.tsx"
import { iconByName } from "../factory-icons.ts"
import { orderedChoices, type ParamValue } from "../standard-config.ts"
import { choiceSays, rowName } from "./panel-words.ts"
import { fieldProblem, typedValue } from "./typed-value.ts"

export type Option = { id: string; label: string; icon: ReactNode; says?: string | undefined }

export const PlaceWords = ({ label, says }: { label: string; says?: string | undefined }) => (
  <span className="fac-pan-option">
    {label}
    {says ? <small>{says}</small> : null}
  </span>
)

/** The chosen value; its menu says what each choice leads to before it is made. */
export function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: readonly Option[]
  onChange: (id: string) => void
}) {
  const chosen = options.find(({ id }) => id === value)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="fac-pan-pick"
        aria-label={`${label}: ${chosen?.label ?? value}`}
      >
        {chosen?.icon}
        <span>{chosen?.label ?? value}</span>
        <ChevronDownIcon size={13} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={label}>
        {options.map(({ id, label: words, icon, says }) => (
          <DropdownMenuItem key={id} onClick={() => (id === value ? undefined : onChange(id))}>
            {icon}
            <PlaceWords label={words} says={says} />
            {id === value ? <CheckIcon className="ml-auto" aria-label="In use" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

type TypedDef = Extract<FactoryParameterDef, { type: "string" | "number" }>

/** Text or a number counts once the field is left, or with Enter; what does not fit says why and stays. */
function Typed({
  def,
  label,
  value,
  onChange,
}: {
  def: TypedDef
  label: string
  value: ParamValue | undefined
  onChange: (value: ParamValue) => void
}) {
  const id = useId()
  const saved = String(value ?? "")
  const [typed, setTyped] = useState<{ text: string; over: string } | null>(null)
  const text = typed?.over === saved ? typed.text : saved
  const problem = fieldProblem(def, text)
  const commit = () => {
    if (problem === null && text !== saved) onChange(typedValue(def, text))
  }
  return (
    <span className="fac-pan-typed">
      <input
        className="fac-input"
        type="text"
        inputMode={def.type === "number" ? "decimal" : "text"}
        aria-label={label}
        aria-invalid={problem !== null}
        aria-describedby={problem === null ? undefined : id}
        value={text}
        onChange={(event) => setTyped({ text: event.target.value, over: saved })}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit()
          if (event.key === "Escape") setTyped(null)
        }}
      />
      {problem === null ? null : (
        <span id={id} role="alert">
          {problem}
        </span>
      )}
    </span>
  )
}

const choices = (def: FactoryParameterDef): Option[] =>
  orderedChoices(def).map(({ value, label, icon }) => {
    const Icon = icon ? iconByName(icon) : SlidersHorizontalIcon
    return {
      id: value,
      label: label ?? value,
      icon: <Icon aria-hidden="true" />,
      says: choiceSays(def, value),
    }
  })

export function ParamControl({
  def,
  value,
  onChange,
}: {
  def: FactoryParameterDef
  value: ParamValue | undefined
  onChange: (value: ParamValue) => void
}) {
  const label = rowName(def)
  if (def.type === "boolean")
    return <Switch checked={value === true} aria-label={label} onCheckedChange={onChange} />
  if (def.type === "enum")
    return <Choice label={label} value={String(value)} options={choices(def)} onChange={onChange} />
  return <Typed def={def} label={label} value={value} onChange={onChange} />
}
