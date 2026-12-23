import type { LiveRow } from "../../core/interaction-shell/status.ts"

/** What a waiting agent asks, for Home and the sidebar: a command is named as a kind, not spelled out. */
export const needsLine = (live: Pick<LiveRow, "state" | "line">): string =>
  live.state === "needs" && /\brun\s+\S+/i.test(live.line)
    ? "Needs you · command approval"
    : live.line
