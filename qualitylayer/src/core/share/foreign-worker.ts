import { parentPort } from "node:worker_threads"
import { JOBS, type Jobs } from "./foreign-jobs.ts"

if (!parentPort) throw new Error("Somebody else's page is only read in a worker.")
const port = parentPort

// The time a page may take begins now, and not while a busy computer was still loading this.
port.postMessage({ ready: true })

/** One job at a time, asked for by name. What it throws goes back as a failure of that job. */
port.on("message", async ({ job, input }: { job: keyof Jobs; input: never[] }) => {
  const run = JOBS[job] as (...input: never[]) => unknown
  try {
    port.postMessage({ done: await run(...input) })
  } catch {
    port.postMessage({ failed: true })
  }
})
