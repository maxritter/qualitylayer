// The port the local server listens on: what counts as one, how the person's choice is read from
// text, and what the page says when the server could not have the port it wanted. Pure: the
// settings, the command line and Settings › Server all use it. Where the server looks for a free
// port and how it restarts is server/server-port.ts.

export const PORT_MIN = 1024
export const PORT_MAX = 65535
/** The environment variable that sets the port for one server process, over the setting. */
export const PORT_ENV = "QUALITYLAYER_PORT"
/** How many ports from the wanted one the server tries before it gives up. */
export const PORT_TRIES = 20

export const PORT_PROBLEM = `Use a whole number from ${PORT_MIN} to ${PORT_MAX}.`

/** A whole number a person may choose: from 1024 to 65535. */
export function isPort(value: unknown): value is number {
  return (
    typeof value === "number" && Number.isInteger(value) && value >= PORT_MIN && value <= PORT_MAX
  )
}

/** The port in a text that is all digits (spaces around it are fine); null for anything else. */
export function parsePort(text: string | undefined): number | null {
  const typed = text?.trim() ?? ""
  if (!/^\d+$/.test(typed)) return null
  const port = Number(typed)
  return isPort(port) ? port : null
}

/** What the server says of itself: the port in use, the one it wanted, and where that came from. */
export type ServerPortView = {
  /** The port it listens on now. */
  port: number
  /** The first port it tried: `serve --port`, else QUALITYLAYER_PORT, else the setting (WSL starts elsewhere). */
  wanted: number
  from: "flag" | "environment" | "setting"
  /** The environment's value when it is not a port: it was ignored. */
  ignored: string | null
}

/** "41888 was taken, so it uses 41889." or null when the server has the port it wanted. */
export function fellBackWords(wanted: number, port: number): string | null {
  return wanted === port ? null : `${wanted} was taken, so it uses ${port}.`
}
