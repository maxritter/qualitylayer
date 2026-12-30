/** A moment as the hour and minute on this machine's clock: `14:32`. */
export function clockTime(at: number): string {
  const when = new Date(at)
  return `${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`
}
