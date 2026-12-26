import { Radio as RadioPrimitive } from "@base-ui/react/radio"
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group"
import { useId } from "react"

function RadioGroup<Value>({ ...props }: RadioGroupPrimitive.Props<Value>) {
  // With a name, Base UI keeps each hidden input beside its item, not at the window's corner.
  const name = useId()
  return <RadioGroupPrimitive data-slot="radio-group" name={name} {...props} />
}

/** An item is a native button with the radio role; its hidden form input sits after it. */
function RadioGroupItem({ ...props }: RadioPrimitive.Root.Props) {
  return (
    <RadioPrimitive.Root
      data-slot="radio-group-item"
      nativeButton
      render={<button type="button" />}
      {...props}
    />
  )
}

export { RadioGroup, RadioGroupItem }
