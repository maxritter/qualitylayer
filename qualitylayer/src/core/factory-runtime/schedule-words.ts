// A schedule in the words people use: "Fridays at 15:00, Berlin time". One without such words is shown as
// it is written.

import { CRON_SHORT, type ParsedCron, parseCron } from "./cron.ts"

const DAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"]
const MONTHS = Array.from({ length: 12 }, (_, month) =>
  new Date(Date.UTC(2000, month)).toLocaleString("en-GB", { month: "long", timeZone: "UTC" }),
)
/** More times or days than this are no sentence any more. */
const NAMED_MAX = 4

const and = new Intl.ListFormat("en-GB", { type: "conjunction" })
const ordinals = new Intl.PluralRules("en-GB", { type: "ordinal" })
const SUFFIX: Readonly<Record<string, string>> = { one: "st", two: "nd", few: "rd" }
const ordinal = (day: number): string => `${day}${SUFFIX[ordinals.select(day)] ?? "th"}`
const twoDigits = (value: number): string => String(value).padStart(2, "0")

/** "Berlin time" for Europe/Berlin; a zone without a city stays as it is. */
export function zoneWords(zone: string): string {
  const city = zone.split("/").at(-1)?.replaceAll("_", " ") ?? zone
  return zone.includes("/") && !zone.startsWith("Etc/") ? `${city} time` : city
}

/** A moment as the clocks of that zone show it: "Fri 8 Jan at 15:00". */
export const timeWords = (at: number, timeZone: string): string =>
  new Date(at)
    .toLocaleString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone,
    })
    .replace(",", "")

function weekdayWords(days: readonly number[]): string | null {
  if (days.length === 7) return "Every day"
  const sorted = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
  const same = (other: string) => sorted.join() === other
  if (same("1,2,3,4,5")) return "Weekdays"
  if (same("6,0")) return "Weekends"
  if (days.length > NAMED_MAX) return null
  return and.format(sorted.map((day) => DAYS[day] ?? ""))
}

/** Its days in words; null when there are too many or both kinds of day count. */
function dayWords(cron: ParsedCron): string | null {
  // Two named kinds of day add up, however many days either of them names (cron.ts).
  if (!cron.domWildcard && !cron.dowWildcard) return null
  const [dates, months] = [[...cron.daysOfMonth], [...cron.months]]
  const everyMonth = months.length === 12
  if (dates.length === 31 && !everyMonth) return null
  if (dates.length === 31) return weekdayWords([...cron.daysOfWeek])
  if (
    cron.daysOfWeek.size < 7 ||
    dates.length > NAMED_MAX ||
    (!everyMonth && months.length > NAMED_MAX)
  )
    return null
  const inMonths = everyMonth ? "every month" : and.format(months.map((at) => MONTHS[at - 1] ?? ""))
  return `On the ${and.format(dates.map(ordinal))} of ${inMonths}`
}

/** "Every 5 minutes" or "Hourly at :13": the same in every time zone that is whole hours away. */
function withinHours(expr: string, cron: ParsedCron, inZone: string): string | null {
  const [minute = "", hour, ...days] = (CRON_SHORT[expr] ?? expr).split(/\s+/)
  if (hour !== "*" || days.some((field) => field !== "*")) return null
  const step = Number(minute === "*" ? 1 : /^\*\/(\d+)$/.exec(minute)?.[1])
  if (step === 1) return "Every minute"
  if (step > 1 && 60 % step === 0) return `Every ${step} minutes`
  const [only, ...more] = cron.minutes
  return more.length === 0 ? `Hourly at :${twoDigits(only ?? 0)}${inZone}` : null
}

/** Without a `zone` in the few words of a card or a list: "Mondays, 07:00". */
export function scheduleWords(written: string, zone?: string): string {
  const expr = written.trim().toLowerCase()
  const cron = parseCron(expr)
  if (!cron) return written
  const [at, inZone] = zone === undefined ? [", ", ""] : [" at ", `, ${zoneWords(zone)}`]
  const often = withinHours(expr, cron, inZone)
  if (often) return often
  const days = dayWords(cron)
  const times = [...cron.hours].flatMap((hour) =>
    [...cron.minutes].map((minute) => `${twoDigits(hour)}:${twoDigits(minute)}`),
  )
  return days === null || times.length > NAMED_MAX
    ? `${written}${inZone}`
    : `${days}${at}${and.format(times)}${inZone}`
}
