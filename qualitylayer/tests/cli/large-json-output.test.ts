import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { join } from "node:path"
import { BINARY, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

// A successful process exit must not hide an incomplete large pipe write.
const consumerSource = `
const raw = await Bun.stdin.bytes()
try {
  const envelope = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw))
  process.stdout.write(JSON.stringify({ bytes: raw.length, envelope }))
} catch (error) {
  console.error(String(error))
  process.exitCode = 2
}
`

async function inspectThroughPipe(repo: TmpRepo, name: string, json = true) {
  const producer = Bun.spawn(
    [BINARY, "artifact", "inspect", name, "--project", ...(json ? ["--json"] : [])],
    { cwd: repo.repo, env: repo.env, stdin: "ignore", stdout: "pipe", stderr: "pipe" },
  )
  const consumer = Bun.spawn([process.execPath, "-e", consumerSource], {
    cwd: repo.repo,
    env: repo.env,
    stdin: producer.stdout,
    stdout: "pipe",
    stderr: "pipe",
  })
  const [producerExit, consumerExit, stdout, producerStderr, consumerStderr] = await Promise.all([
    producer.exited,
    consumer.exited,
    new Response(consumer.stdout).text(),
    new Response(producer.stderr).text(),
    new Response(consumer.stderr).text(),
  ])
  return { producerExit, consumerExit, stdout, producerStderr, consumerStderr }
}

test("compiled artifact inspect pipes complete large Unicode JSON with its file and revision", async () => {
  const repo = await tmpRepo()
  try {
    const html = `<!doctype html><html lang="de"><head><title>Große Prüfung 🧪</title></head><body>${'Grüße 東京 🧪 "quoted" \\ escaped\n'.repeat(32_000)}<p>END 🏁</p></body></html>`
    const source = join(repo.root, "large.html")
    await Bun.write(source, html)
    const pushed = await repo.run([
      "artifact",
      "push",
      "large",
      "--project",
      "--from",
      source,
      "--if-match",
      "0",
    ])
    expect(pushed.code, pushed.stdout).toBe(0)
    const expectedRevision = createHash("sha256").update(html).digest("hex")
    expect(pushed.json.revision).toBe(expectedRevision)

    const piped = await inspectThroughPipe(repo, "large")
    expect(piped.producerExit, piped.producerStderr).toBe(0)
    expect(piped.consumerExit, piped.consumerStderr).toBe(0)
    const received = JSON.parse(piped.stdout)
    const expected = {
      ok: true,
      file: "docs/artifacts/large.html",
      revision: expectedRevision,
      html,
      meta: {
        title: "Große Prüfung 🧪",
        purpose: "",
        changed: null,
        sections: [],
        width: null,
        group: null,
        groupFolded: false,
      },
      authoring:
        "Read `qualitylayer artifact guide` once per artifact assignment before the first artifact or edit; reuse it across revisions. For a requested audit, read `qualitylayer artifact guide review` once.",
      tokens: { state: "n/a", reason: "no design file" },
      adoption_revision: expectedRevision,
    }
    expect(received.bytes).toBeGreaterThan(1024 * 1024)
    expect(received.envelope).toEqual(expected)
    expect(received.bytes).toBe(Buffer.byteLength(`${JSON.stringify(expected)}\n`))
    expect(piped.producerStderr).toBe("")
    expect(piped.consumerStderr).toBe("")
  } finally {
    repo.cleanup()
  }
})

test("a successful JSON consumer does not hide a failed inspect producer", async () => {
  const repo = await tmpRepo()
  try {
    const piped = await inspectThroughPipe(repo, "missing")
    expect(piped.producerExit).toBe(1)
    expect(piped.consumerExit, piped.consumerStderr).toBe(0)
    expect(JSON.parse(piped.stdout).envelope).toMatchObject({
      ok: false,
      error: { code: "bad_args" },
    })
  } finally {
    repo.cleanup()
  }
})

test("a JSON consumer failure remains visible beside a successful text producer", async () => {
  const repo = await tmpRepo()
  try {
    const created = await repo.run(["artifact", "new", "small", "--project"])
    expect(created.code, created.stdout).toBe(0)
    const piped = await inspectThroughPipe(repo, "small", false)
    expect(piped.producerExit, piped.producerStderr).toBe(0)
    expect(piped.consumerExit).toBe(2)
    expect(piped.stdout).toBe("")
    expect(piped.consumerStderr).toContain("SyntaxError")
  } finally {
    repo.cleanup()
  }
})
