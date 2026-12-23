import { type FSWatcher, watch } from "node:fs"
import { clearTimeout, setTimeout } from "node:timers"

type Listener = (change: "source" | "closed") => void
type FolderWatch = {
  watcher: FSWatcher
  listeners: Set<Listener>
  timer?: ReturnType<typeof setTimeout>
}
const open = new Map<string, FolderWatch>()
const encoder = new TextEncoder()
const frames = {
  source: encoder.encode("event: source\ndata: {}\n\n"),
  ready: encoder.encode("retry: 1000\n: watching\n\n"),
}

function close(folder: string, entry: FolderWatch) {
  if (open.get(folder) === entry) open.delete(folder)
  clearTimeout(entry.timer)
  entry.watcher.close()
}

function subscribe(folder: string, listener: Listener) {
  let existing = open.get(folder)
  if (!existing) {
    const watcher = watch(folder, { recursive: true, persistent: false }, (_event, file) => {
      if (
        file &&
        !file.endsWith(".json") &&
        !file.endsWith(".md") &&
        file.split("/").at(-1)?.startsWith(".")
      )
        return
      clearTimeout(entry.timer)
      entry.timer = setTimeout(() => {
        for (const send of entry.listeners) send("source")
      }, 120)
    })
    const entry: FolderWatch = { watcher, listeners: new Set() }
    watcher.on("error", () => {
      close(folder, entry)
      for (const send of entry.listeners) send("closed")
    })
    open.set(folder, entry)
    existing = entry
  }
  const entry = existing
  entry.listeners.add(listener)
  return () => {
    entry.listeners.delete(listener)
    if (!entry.listeners.size) close(folder, entry)
  }
}

export function watchProductFolder(folder: string, signal: AbortSignal) {
  let cleanup: (() => void) | undefined
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        function stop() {
          cleanup?.()
          controller.close()
        }
        if (signal.aborted) {
          stop()
          return
        }
        const unsubscribe = subscribe(folder, (change) => {
          if (change === "closed") stop()
          else if ((controller.desiredSize ?? 0) > 0) controller.enqueue(frames.source)
        })
        cleanup = () => {
          unsubscribe()
          signal.removeEventListener("abort", stop)
        }
        signal.addEventListener("abort", stop, { once: true })
        controller.enqueue(frames.ready)
      },
      cancel() {
        cleanup?.()
      },
    }),
    {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Accel-Buffering": "no",
      },
    },
  )
}
