// The 5-field UTC cron engine of factory automations: what an expression means and when it is due next.

export type ParsedUtcCron = {
  minutes: ReadonlySet<number>
  hours: ReadonlySet<number>
  daysOfMonth: ReadonlySet<number>
  months: ReadonlySet<number>
  daysOfWeek: ReadonlySet<number>
  domWildcard: boolean
  dowWildcard: boolean
}

type CronField = { set: Set<number>; wildcard: boolean }
type CronFields = [
  minutes: CronField,
  hours: CronField,
  daysOfMonth: CronField,
  months: CronField,
  daysOfWeek: CronField,
]

/**
 * The values each field takes: minute, hour, day of month, month, day of week. Day of week accepts
 * 0-7 with both 0 and 7 meaning Sunday, in ranges, lists and steps alike.
 */
const FIELD_RANGES = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
] as const

function parseCronRangeBounds(
  rangePart: string,
  min: number,
  max: number,
): { lo: number; hi: number; wildcard: boolean } | null {
  if (rangePart === "*") return { lo: min, hi: max, wildcard: true }
  if (rangePart.includes("-")) {
    const [loRaw, hiRaw] = rangePart.split("-")
    const lo = Number(loRaw)
    const hi = Number(hiRaw)
    const valid = isIntegerWithin(lo, min, max) && isIntegerWithin(hi, min, max) && lo <= hi
    return valid ? { lo, hi, wildcard: false } : null
  }
  const single = Number(rangePart)
  return isIntegerWithin(single, min, max) ? { lo: single, hi: single, wildcard: false } : null
}

function isIntegerWithin(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max
}

function parseCronField(expr: string, min: number, max: number): CronField | null {
  const trimmed = expr.trim()
  if (!trimmed) return null
  const set = new Set<number>()
  let wildcard = false
  for (const part of trimmed.split(",")) {
    const [rangePart, stepPart] = part.split("/")
    const step = stepPart === undefined ? 1 : Number(stepPart)
    if (rangePart === undefined || !Number.isInteger(step) || step <= 0) return null
    const bounds = parseCronRangeBounds(rangePart, min, max)
    if (!bounds) return null
    if (bounds.wildcard) wildcard = true
    for (let v = bounds.lo; v <= bounds.hi; v += step) set.add(v)
  }
  return set.size > 0 ? { set, wildcard } : null
}

/** Parse a standard 5-field UTC cron expression (`min hour dom month dow`). */
export function parseUtcCron(expr: string): ParsedUtcCron | null {
  const fields = expr.trim().split(/\s+/)
  if (fields.length !== FIELD_RANGES.length) return null
  const parsed = FIELD_RANGES.flatMap(
    ([min, max], index) => parseCronField(fields[index] ?? "", min, max) ?? [],
  )
  // A field that does not parse leaves the list short.
  if (parsed.length !== FIELD_RANGES.length) return null
  const [minutes, hours, daysOfMonth, months, dow] = parsed as CronFields
  return {
    minutes: minutes.set,
    hours: hours.set,
    daysOfMonth: daysOfMonth.set,
    months: months.set,
    daysOfWeek: new Set([...dow.set].map((day) => (day === 7 ? 0 : day))),
    domWildcard: daysOfMonth.wildcard,
    dowWildcard: dow.wildcard,
  }
}

function matchesCronDay(cron: ParsedUtcCron, date: Date): boolean {
  const domMatch = cron.daysOfMonth.has(date.getUTCDate())
  const dowMatch = cron.daysOfWeek.has(date.getUTCDay())
  if (cron.domWildcard && cron.dowWildcard) return true
  if (cron.domWildcard) return dowMatch
  if (cron.dowWildcard) return domMatch
  return domMatch || dowMatch
}

export function matchesCronMinute(cron: ParsedUtcCron, date: Date): boolean {
  const hmMatch =
    cron.minutes.has(date.getUTCMinutes()) &&
    cron.hours.has(date.getUTCHours()) &&
    cron.months.has(date.getUTCMonth() + 1)
  return hmMatch && matchesCronDay(cron, date)
}

export const MINUTE_MS = 60_000
const MAX_CRON_SEARCH_MINUTES = 366 * 24 * 60

/** Compute the next UTC occurrence strictly after `afterUtcMs`. */
export function nextUtcOccurrence(cronExpr: string, afterUtcMs: number): number | null {
  const cron = parseUtcCron(cronExpr)
  if (!cron) return null
  const startMinute = Math.floor(afterUtcMs / MINUTE_MS) * MINUTE_MS + MINUTE_MS
  for (let i = 0; i < MAX_CRON_SEARCH_MINUTES; i++) {
    const candidateMs = startMinute + i * MINUTE_MS
    if (matchesCronMinute(cron, new Date(candidateMs))) return candidateMs
  }
  return null
}

const isNumber = (field: string): boolean => /^\d+$/.test(field)
const twoDigits = (field: string): string => field.padStart(2, "0")

/** The three schedules people use in words; every other one as it is written. */
export function humanCronSchedule(cronUtc: string): string {
  const parts = cronUtc.trim().split(/\s+/)
  const [min = "", hr = "", ...days] = parts
  const everyDay = parts.length === 5 && days.every((field) => field === "*")
  if (!everyDay) return cronUtc
  const everyHour = hr === "*"
  if (everyHour && min.startsWith("*/")) return `Every ${min.slice(2)} minutes`
  if (everyHour && isNumber(min)) return `Hourly at :${twoDigits(min)} UTC`
  if (isNumber(min) && isNumber(hr)) return `Daily at ${twoDigits(hr)}:${twoDigits(min)} UTC`
  return cronUtc
}
