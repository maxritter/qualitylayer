// The real scanners on generated fixtures: QualityLayer's OpenGrep rules find each planted flaw and
// none of the safe twins, zizmor marks a schema-broken workflow not checked, and a secret in a task's
// records is removed. Runs only with QUALITYLAYER_TEST_SCANNERS_HOME pointing at a QualityLayer home
// whose tools are installed (`qualitylayer quality setup`); the dependency scan also needs
// QUALITYLAYER_TEST_NETWORK=1 (osv.dev). Fixtures are written at run time so no lockfile, vulnerable
// sample or secret-shaped string is committed.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { randomBytes } from "node:crypto"
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { REDACTED, redactSecretsIn } from "../../src/core/code-quality/scanners/redact.ts"
import { SCANNER_IDS } from "../../src/core/code-quality/scanners/registry.ts"
import { scanChanges } from "../../src/core/code-quality/scanners/scan.ts"
import { scannerPath } from "../../src/core/code-quality/scanners/setup.ts"
import { realCtx } from "../../src/ctx.ts"

const home = process.env.QUALITYLAYER_TEST_SCANNERS_HOME
const network = process.env.QUALITYLAYER_TEST_NETWORK === "1"
const real = home ? describe : describe.skip

const B62 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
const token = (n: number) => [...randomBytes(n)].map((b) => B62[b % 62]).join("")

const JS = `const express = require("express")
const { exec, execFile } = require("child_process")
const fs = require("fs")
const path = require("path")
const db = require("./db")
const app = express()
// VULN-1 shell
app.get("/ls", (req, res) => { exec(\`ls \${req.query.dir}\`, (e, out) => res.send(out)) })
// VULN-2 sql
app.get("/user/:id", async (req, res) => { res.json(await db.query("SELECT * FROM users WHERE id = " + req.params.id)) })
// VULN-3 path
app.get("/file", (req, res) => { fs.readFile(path.join(__dirname, "files", req.query.name), (e, d) => res.send(d)) })
// VULN-4 url
app.post("/preview", async (req, res) => { const r = await fetch(req.body.url); res.json(await r.json()) })
// VULN-5 html
app.get("/hello", (req, res) => { res.send(\`<h1>Hello \${req.query.name}</h1>\`) })
// VULN-6 code
app.post("/calc", (req, res) => { res.json(eval(req.body.expr)) })
// SAFE-1 constant
app.get("/uptime", (req, res) => { exec("uptime", (e, out) => res.send(out)) })
// SAFE-2 parameterized
app.get("/u2/:id", async (req, res) => { res.json(await db.query("SELECT * FROM users WHERE id = $1", [req.params.id])) })
// SAFE-3 argument array
app.get("/ls2", (req, res) => { execFile("ls", ["--", req.query.dir], (e, out) => res.send(out)) })
// SAFE-4 number
app.get("/u3/:id", async (req, res) => { res.json(await db.query("SELECT * FROM users WHERE id = " + parseInt(req.params.id, 10))) })
// SAFE-5 basename
app.get("/file2", (req, res) => { fs.readFile(path.join(__dirname, "files", path.basename(req.query.name)), (e, d) => res.send(d)) })
`

const PY = `import os, pickle, sqlite3, subprocess
import requests
from flask import Flask, request
app = Flask(__name__)
db = sqlite3.connect(":memory:")
@app.route("/ls")
def ls():  # VULN-7 shell
    return subprocess.check_output("ls " + request.args["dir"], shell=True)
@app.route("/user")
def user():  # VULN-8 sql
    return str(db.execute(f"SELECT * FROM users WHERE id = {request.args['id']}").fetchall())
@app.route("/load", methods=["POST"])
def load():  # VULN-9 deserialize
    return str(pickle.loads(request.data))
@app.route("/u2")
def u2():  # SAFE-6 parameterized
    return str(db.execute("SELECT * FROM users WHERE id = ?", (request.args["id"],)).fetchall())
@app.route("/ls2")
def ls2():  # SAFE-7 argument list
    return subprocess.check_output(["ls", "--", request.args["dir"]])
`

let root = ""
let ctx = realCtx()

beforeAll(async () => {
  if (!home) return
  root = await realpath(await mkdtemp(join(tmpdir(), "scanner-real-")))
  // The records redaction lists the task folder's files through git.
  Bun.spawnSync(["git", "init", "-q", root])
  ctx = realCtx({ env: { HOME: dirname(home), QUALITYLAYER_HOME: home }, cwd: root })
  await mkdir(join(root, "app"), { recursive: true })
  await mkdir(join(root, ".github", "workflows"), { recursive: true })
  await mkdir(join(root, "records"), { recursive: true })
  await writeFile(join(root, "app", "server.js"), JS)
  await writeFile(
    join(root, "app", "db.js"),
    "exports.query = async (sql, params) => [sql, params]\n",
  )
  await writeFile(join(root, "app", "views.py"), PY)
  await writeFile(
    join(root, ".github", "workflows", "triage.yml"),
    `name: triage\non:\n  issues:\n    types: [opened]\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: |\n          echo "\${{ github.event.issue.title }}"\n`,
  )
  await writeFile(
    join(root, ".github", "workflows", "broken.yml"),
    "name: broken\non: push\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hi\n        timeout-minutes: abc\n",
  )
  // A token shape without a checksum: Betterleaks rejects a GitHub token whose CRC does not match.
  await writeFile(join(root, "config.env"), `ANTHROPIC_API_KEY=sk-ant-api03-${token(93)}AA\n`)
  await writeFile(
    join(root, "records", "it1-oracle.txt"),
    `$ deploy\nusing key sk-ant-api03-${token(93)}AA\nok\n`,
  )
  await writeFile(
    join(root, "package-lock.json"),
    JSON.stringify({
      name: "fixture",
      version: "1.0.0",
      lockfileVersion: 3,
      requires: true,
      packages: {
        "": { name: "fixture", version: "1.0.0", dependencies: { lodash: "4.17.15" } },
        "node_modules/lodash": {
          version: "4.17.15",
          resolved: "https://registry.npmjs.org/lodash/-/lodash-4.17.15.tgz",
        },
      },
    }),
  )
})
afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true })
})

const markerAbove = (text: string, line: number) =>
  text
    .split("\n")
    .slice(0, line)
    .reverse()
    .map((l) => /(VULN|SAFE)-\d+/.exec(l)?.[0])
    .find(Boolean)

real("the installed scanners on generated fixtures", () => {
  test("every scanner is installed in the test home", () => {
    for (const id of SCANNER_IDS)
      expect(scannerPath({ ...ctx, home: home as string }, id)).not.toBeNull()
  })

  test("QualityLayer's rules find each planted flaw in the same file and none of the safe twins", async () => {
    const [code] = await scanChanges(ctx, root, ["app/server.js", "app/views.py"], {
      only: ["code"],
    })
    expect(code?.state).toBe("findings")
    const texts = { "app/server.js": JS, "app/views.py": PY } as Record<string, string>
    const marks = new Set(code?.findings.map((f) => markerAbove(texts[f.path] ?? "", f.line)))
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9]) expect(marks).toContain(`VULN-${n}`)
    expect([...marks].filter((m) => m?.startsWith("SAFE"))).toEqual([])
  })

  test("a workflow GitHub's schema rejects is not checked; an injection in another is found", async () => {
    const [workflows] = await scanChanges(
      ctx,
      root,
      [".github/workflows/triage.yml", ".github/workflows/broken.yml"],
      { only: ["workflows"] },
    )
    expect(workflows?.findings.some((f) => f.rule.includes("template-injection"))).toBe(true)
    expect(workflows?.notChecked.map((n) => n.path)).toContain(".github/workflows/broken.yml")
  })

  test("a token in a changed file is found; one in the task's records is removed in place", async () => {
    const [secrets] = await scanChanges(ctx, root, ["config.env"], { only: ["secrets"] })
    expect(secrets?.findings.length).toBe(1)
    // A records folder linked to a folder outside: its secret is never rewritten there.
    const outside = await realpath(await mkdtemp(join(tmpdir(), "scanner-real-outside-")))
    const kept = `key sk-ant-api03-${token(93)}AA\n`
    await writeFile(join(outside, "note.txt"), kept)
    await symlink(outside, join(root, "records", "linked"))
    const removed = await redactSecretsIn(ctx, root, "records")
    expect(removed.length).toBe(1)
    const text = await readFile(join(root, "records", "it1-oracle.txt"), "utf8")
    expect(text).toBe(`$ deploy\n${REDACTED}\nok\n`)
    expect(await readFile(join(outside, "note.txt"), "utf8")).toBe(kept)
    await rm(outside, { recursive: true, force: true })
  })

  ;(network ? test : test.skip)(
    "a lockfile pinning lodash 4.17.15 has advisories at osv.dev",
    async () => {
      const [dependencies] = await scanChanges(ctx, root, ["package-lock.json"], {
        only: ["dependencies"],
      })
      expect(dependencies?.state).toBe("findings")
    },
  )
})
