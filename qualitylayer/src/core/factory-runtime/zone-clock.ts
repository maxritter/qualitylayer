// What the clocks of a time zone show at a moment, and the moment they show a time, also in the two nights
// a year when they change.

export const MINUTE_MS = 60_000
export const DAY_MS = 24 * 60 * MINUTE_MS

/** What a wall clock shows, counted as if it were UTC. */
export type Wall = number

const clocks = new Map<string, Intl.DateTimeFormat>()

function clockOf(zone: string): Intl.DateTimeFormat {
  const known = clocks.get(zone)
  if (known) return known
  const fields = { year: "numeric", month: "numeric", day: "numeric" } as const
  const clock = new Intl.DateTimeFormat("en-US", {
    ...fields,
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
    calendar: "gregory",
    numberingSystem: "latn",
    timeZone: zone,
  })
  clocks.set(zone, clock)
  return clock
}

const minuteOf = (at: number): number => Math.floor(at / MINUTE_MS) * MINUTE_MS

/** What the clocks of `zone` show at `at`, to the minute. */
export function wallAt(at: number, zone: string): Wall {
  if (zone === "UTC") return minuteOf(at)
  const shown = Object.fromEntries(
    clockOf(zone)
      .formatToParts(at)
      .map(({ type, value }) => [type, Number(value)]),
  )
  const { year = 0, month = 1, day, hour, minute } = shown
  return Date.UTC(year, month - 1, day, hour, minute)
}

const offsetAt = (at: number, zone: string): number => wallAt(at, zone) - minuteOf(at)

/** The first minute after `from` at which the zone's clocks stand as far from UTC as at `to`. */
function changeBetween(from: number, to: number, zone: string): number {
  const after = offsetAt(to, zone)
  let [low, high] = [minuteOf(from), minuteOf(to)]
  while (high - low > MINUTE_MS) {
    const middle = minuteOf((low + high) / 2)
    if (offsetAt(middle, zone) === after) high = middle
    else low = middle
  }
  return high
}

/**
 * When the zone's clocks show `wall`: the first time when they show it twice, and when they skip it the
 * moment they go on.
 */
export function instantOf(wall: Wall, zone: string): number {
  if (zone === "UTC") return wall
  const [from, to] = [wall - DAY_MS, wall + DAY_MS]
  const possible = [wall - offsetAt(from, zone), wall - offsetAt(to, zone)].filter(
    (at) => wallAt(at, zone) === wall,
  )
  return possible.length > 0 ? Math.min(...possible) : changeBetween(from, to, zone)
}
