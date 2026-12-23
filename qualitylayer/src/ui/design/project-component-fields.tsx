import { type ReactNode, useId, useState } from "react"
import { Input } from "../components/ui/input.tsx"
import { Switch } from "../components/ui/switch.tsx"
import {
  type ComponentPartProps,
  DesignButton,
  isDisabled,
  linked,
  listOf,
  numberOf,
  positioned,
  print,
  sequence,
} from "./project-component-parts.tsx"

export function ProjectField({ part, play, fidelity, press }: ComponentPartProps) {
  const { props, state, component } = part
  const kind = component?.shadcn
  const id = useId()
  const label = print(props.label)
  const value = print(props.value)
  const placeholder = print(props.placeholder)
  const common = {
    id,
    "aria-label": label || placeholder || component?.name,
    "aria-invalid": state === "error" || undefined,
    className: "ql-pc-field",
    disabled: isDisabled(part) || undefined,
    readOnly: !play || undefined,
    onClick: play ? undefined : () => press(),
  }
  const options = listOf(props.options)
  if (value && !options.includes(value)) options.unshift(value)
  let control: ReactNode
  switch (kind) {
    case "Textarea":
      control = <textarea {...common} defaultValue={value} placeholder={placeholder} rows={3} />
      break
    case "Select":
      control = (
        <select
          {...common}
          defaultValue={value}
          size={state === "open" && options.length ? Math.min(options.length + 1, 5) : undefined}
        >
          <option value="" disabled>
            {placeholder || "Select"}
          </option>
          {positioned(options, "option").map(({ item: option, key }) => (
            <option key={key}>{option}</option>
          ))}
        </select>
      )
      break
    case "Combobox":
      control = (
        <>
          <Input
            {...common}
            list={`${id}-options`}
            defaultValue={value}
            placeholder={placeholder}
          />
          <datalist id={`${id}-options`}>
            {positioned(options, "option").map(({ item: option, key }) => (
              <option key={key} value={option} />
            ))}
          </datalist>
          {(state === "open" || props.open === true) && (
            <ul className="ql-pc-options">
              {positioned(options, "option").map(({ item: option, key }) => (
                <li key={key}>{option}</li>
              ))}
            </ul>
          )}
        </>
      )
      break
    case "InputOTP": {
      const length = Math.round(numberOf(props.length, 6, 1, 12))
      control = <Otp {...common} length={length} value={value} />
      break
    }
    default:
      control = <Input {...common} defaultValue={value} placeholder={placeholder} />
  }

  return (
    <div className="ql-pc-fields">
      {label && <label htmlFor={id}>{label}</label>}
      {fidelity === "low" && !play ? <span className="ql-des-bar-line" /> : control}
    </div>
  )
}

function Otp({
  value,
  length,
  ...props
}: React.ComponentProps<typeof Input> & { value: string; length: number }) {
  const [digits, setDigits] = useState(value.slice(0, length))
  return (
    <div className="ql-pc-otp">
      <Input
        {...props}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={length}
        value={digits}
        onChange={(event) => setDigits(event.target.value.replace(/\D/g, ""))}
      />
      <div className="ql-pc-otp-slots" aria-hidden="true">
        {sequence(length).map((digit) => (
          <span key={digit}>{digits[digit - 1]}</span>
        ))}
      </div>
    </div>
  )
}

export function ProjectChoice({ part, play, press }: ComponentPartProps) {
  const { props, component } = part
  const label = print(props.label, component?.name)
  const id = useId()
  const disabled = isDisabled(part) || !play
  switch (component?.shadcn) {
    case "RadioGroup":
      return (
        <fieldset className="ql-pc-fields" disabled={disabled}>
          {label && <legend>{label}</legend>}
          {positioned(listOf(props.options), "option").map(({ item: option, key }) => (
            <label key={key} className="ql-pc-choice">
              <input
                type="radio"
                name={id}
                value={option}
                defaultChecked={option === props.value}
              />
              {option}
            </label>
          ))}
        </fieldset>
      )
    case "Switch":
      return (
        <div className="ql-pc-choice">
          <Switch
            className="ql-pc-switch"
            id={id}
            defaultChecked={props.checked === true}
            disabled={disabled}
          />
          <label htmlFor={id}>{label}</label>
        </div>
      )
    case "Slider":
      return (
        <label className="ql-pc-fields">
          {label}
          <input
            type="range"
            min={0}
            max={100}
            defaultValue={numberOf(props.value, 50, 0, 100)}
            disabled={disabled}
          />
        </label>
      )
    default:
      return (
        <label className="ql-pc-choice">
          <input
            type="checkbox"
            defaultChecked={props.checked === true}
            disabled={disabled}
            onChange={() => {
              if (part.link) press()
            }}
          />
          {label}
        </label>
      )
  }
}

export function ProjectToggle(input: ComponentPartProps) {
  const { part, play, press } = input
  const { props, component, variant } = part
  const [value, setValue] = useState(print(props.value))
  const [pressed, setPressed] = useState(props.pressed === true)
  if (component?.shadcn === "Toggle") {
    return (
      <DesignButton
        label={print(props.label)}
        variant={pressed ? "secondary" : variant === "outline" ? "outline" : "ghost"}
        disabled={isDisabled(part)}
        selected={pressed}
        onClick={() => {
          if (play) setPressed(!pressed)
          press()
        }}
        link={linked(input)}
      />
    )
  }
  return (
    <div className="ql-pc-row">
      {positioned(listOf(props.items), "items").map(({ item, key }) => (
        <DesignButton
          key={key}
          label={item}
          selected={value === item}
          variant={value === item ? "secondary" : "outline"}
          disabled={isDisabled(part)}
          onClick={() => {
            if (play) setValue(item)
            press(key, item)
          }}
          link={linked(input, key)}
        />
      ))}
    </div>
  )
}
