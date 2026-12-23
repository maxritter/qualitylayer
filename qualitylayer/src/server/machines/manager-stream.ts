// The live event stream of a connected machine's server.

import { request as httpRequest } from "node:http"
import type { Link, MachineStreamEvent, MachineStreamHandle } from "./manager-link.ts"

function dispatchSseFrame(frame: string, onEvent: (event: MachineStreamEvent) => void): void {
  let eventName = ""
  const dataLines: string[] = []
  for (const line of frame.split("\n")) {
    if (line === "" || line.startsWith(":")) continue
    if (line.startsWith("event:")) {
      eventName = line.slice(6).replace(/^ /, "").trim()
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).replace(/^ /, ""))
    }
  }
  if (dataLines.length > 0) {
    onEvent({ event: eventName || "message", data: dataLines.join("\n") })
  }
}

/** Cuts a text stream into its blank-line separated frames, whatever chunks they arrive in. */
function sseFrameReader(onFrame: (frame: string) => void): (chunk: string) => void {
  let buffer = ""
  return (chunk) => {
    const frames = (buffer + chunk.replace(/\r\n/g, "\n")).split("\n\n")
    buffer = frames.pop() ?? ""
    for (const frame of frames) onFrame(frame)
  }
}

/** Open an authenticated SSE stream to a connected machine's server. */
export function streamMachine(
  link: Pick<Link, "end" | "machineHost" | "key">,
  path: string,
  onEvent: (event: MachineStreamEvent) => void,
  onEnd?: () => void,
): MachineStreamHandle {
  let closed = false
  let ended = false
  let responseStream: { destroy(): void } | null = null
  const finish = (notify: boolean) => {
    if (ended) return
    ended = true
    if (notify) onEnd?.()
  }

  const req = httpRequest(
    {
      ...("socket" in link.end ? { socketPath: link.end.socket } : link.end),
      path,
      method: "GET",
      headers: {
        host: link.machineHost,
        "x-qualitylayer-token": link.key,
        accept: "text/event-stream",
      },
    },
    (res) => {
      responseStream = res
      if (closed) {
        res.destroy()
        return
      }
      if (res.statusCode !== 200) {
        res.resume()
        finish(true)
        return
      }
      const read = sseFrameReader((frame) => dispatchSseFrame(frame, onEvent))
      res.setEncoding("utf8")
      res.on("data", (chunk: string) => {
        if (!closed) read(chunk)
      })
      res.on("end", () => finish(!closed))
      res.on("close", () => finish(!closed))
      res.on("error", () => finish(!closed))
    },
  )
  req.on("error", () => finish(!closed))
  req.end()

  return {
    close(notifyEnd = false) {
      if (closed) return
      closed = true
      responseStream?.destroy()
      req.destroy()
      finish(notifyEnd)
    },
  }
}
