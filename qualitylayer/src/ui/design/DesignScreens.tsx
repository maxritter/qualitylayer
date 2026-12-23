// The design's screens in flow order: a list beside the screen, or a picker in the bar when the room
// is too narrow for both. One screen is no choice, so neither shows.

import { FrameIcon } from "lucide-react"
import type { DesignScreen } from "../../core/design/schema.ts"
import { FieldSelect } from "../kit/FieldSelect.tsx"

type Props = {
  screens: readonly DesignScreen[]
  /** The screen in view, or the one it is a state of. */
  current: DesignScreen
  onPick: (id: string) => void
}

export function ScreenList({ screens, current, onPick }: Props) {
  if (screens.length < 2) return null
  return (
    <nav className="ql-des-screens" aria-label="Screens">
      {screens.map((screen) => (
        <button
          key={screen.id}
          type="button"
          aria-current={screen.id === current.id ? "true" : undefined}
          title={screen.name}
          onClick={() => onPick(screen.id)}
        >
          <FrameIcon aria-hidden="true" />
          <span>{screen.name}</span>
        </button>
      ))}
    </nav>
  )
}

export function ScreenPicker({ screens, current, onPick }: Props) {
  if (screens.length < 2) return null
  const listed = screens.some((screen) => screen.id === current.id)
  const options = listed ? screens : [current, ...screens]
  return (
    <div className="ql-des-picker">
      <FieldSelect
        label="Screen"
        icon={<FrameIcon aria-hidden="true" />}
        value={current.id}
        testId="design-screen-picker"
        options={options.map(({ id, name }) => ({ value: id, label: name }))}
        onChange={onPick}
      />
    </div>
  )
}
