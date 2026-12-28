// The way to Settings › Sharing from a Share card.

import { routeHash } from "../../hooks.ts"
import { askReveal } from "../reveal.ts"

export const KEY_ROW = "ShipStatic key"

export function openSharing(row?: string): void {
  if (row !== undefined) askReveal("sharing", row)
  window.location.hash = routeHash({ view: "settings", tab: "sharing" })
}
