const two = (part: number): string => String(part).padStart(2, "0")

/** A moment as the hour and minute on this machine's clock: `14:32`. */
export function clockTime(at: number): string {
  const when = new Date(at)
  return `${two(when.getHours())}:${two(when.getMinutes())}`
}

/** The same with its second, `14:32:07`: two reviews can be opened within a minute. */
export const clockSecond = (at: number): string =>
  `${clockTime(at)}:${two(new Date(at).getSeconds())}`
