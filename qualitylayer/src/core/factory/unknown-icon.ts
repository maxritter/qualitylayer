import { ICON_NAMES } from "./icon-names.ts"
import { near } from "./near-name.ts"

/** What to say about an icon name the App has no drawing for. */
export function unknownIcon(name: string): string {
  const meant = near(name, ICON_NAMES, 2)
  return meant === undefined
    ? `"${name}" is not in the icon set. Some that are: shield, flag, target, bug, database, terminal.`
    : `"${name}" is not in the icon set. Did you mean "icon: ${meant}"?`
}
