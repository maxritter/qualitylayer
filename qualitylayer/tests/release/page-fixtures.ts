import { Database } from "bun:sqlite"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { parseDocument } from "yaml"
import { readBuiltinBlueprintFiles } from "../../src/core/factory/standard.ts"
import type { FactoryChoice } from "./factory-run.ts"

export const smallProblems = {
  backend:
    "add GET /total to this Bun API. Return the sum of paid invoices as JSON {totalCents: 750}, exclude unpaid invoices, and test empty and mixed lists. Preserve GET /invoices.",
  migration:
    "start renaming contacts.name to display_name without downtime. Expand the seeded SQLite table, keep old readers and writers working, dual-write, and backfill in batches of two. Test parity, retry and rollback. Keep the old column until a future deploy. Use bun migrations/up.ts and bun migrations/down.ts on the disposable contacts.sqlite.",
  review:
    "review the local pull request shipping-rate against main. Start the factory task here on main, then switch to the existing shipping-rate branch for the review. This is a local branch only. Keep the diff available through approval. Draft findings on exact lines with a concrete example. Do not run or edit the proposed code, contact a forge, post, push or merge.",
}

function put(root: string, file: string, text: string) {
  const path = join(root, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

export function prepareSmallProject(repo: string, fixture: keyof typeof smallProblems) {
  if (fixture === "review") {
    put(
      repo,
      "README.md",
      "Domestic shipping costs 499 cents. Orders of 5000 cents or more ship free, including exactly 5000.\n",
    )
    put(
      repo,
      "src/shipping.ts",
      "export function shipping(subtotalCents: number) {\n  return subtotalCents >= 5000 ? 0 : 499\n}\n",
    )
    return
  }
  put(
    repo,
    "package.json",
    JSON.stringify({ name: fixture, private: true, type: "module", scripts: { test: "bun test" } }),
  )
  if (fixture === "backend") {
    put(
      repo,
      "src/api.ts",
      `export const invoices = [{paid:true,cents:500},{paid:false,cents:80},{paid:true,cents:250}]
export function api(request:Request, rows=invoices) {
  if(new URL(request.url).pathname==="/invoices") return Response.json(rows)
  return new Response("Not found",{status:404})
}
if(import.meta.main) {
  const server = Bun.serve({hostname:"127.0.0.1",port:0,fetch:request=>api(request)})
  console.log(server.url.href)
}
`,
    )
    put(
      repo,
      "api.test.ts",
      `import {test,expect} from "bun:test"
import {api,invoices} from "./src/api"
test("list",async()=>expect(await api(new Request("http://localhost/invoices")).json()).toEqual(invoices))
`,
    )
    return
  }
  put(repo, ".gitignore", "contacts.sqlite*\n")
  put(
    repo,
    "seed.sql",
    `CREATE TABLE contacts(id INTEGER PRIMARY KEY, name TEXT NOT NULL);
INSERT INTO contacts VALUES (1,'Ada'),(2,'Lee'),(3,'Jo'),(4,'Zoë'),(5,'Kai');`,
  )
  const db = new Database(join(repo, "contacts.sqlite"))
  try {
    db.exec(readFileSync(join(repo, "seed.sql"), "utf8"))
  } finally {
    db.close()
  }
  put(
    repo,
    "src/contacts.ts",
    `import type {Database} from "bun:sqlite"
export const add=(db:Database,name:string)=>db.run("INSERT INTO contacts(name) VALUES (?)",[name])
export const names=(db:Database)=>db.query("SELECT name FROM contacts ORDER BY id").values().flat()
`,
  )
  put(
    repo,
    "contacts.test.ts",
    `import {test,expect} from "bun:test"
import {Database} from "bun:sqlite"
import {add,names} from "./src/contacts"
test("legacy contacts",async()=>{
  const db=new Database(":memory:")
  db.exec(await Bun.file("seed.sql").text())
  add(db,"Tim")
  expect(names(db)).toEqual(["Ada","Lee","Jo","Zoë","Kai","Tim"])
  db.close()
})
`,
  )
  put(
    repo,
    "README.md",
    "Run bun test. The local contacts.sqlite is seeded from seed.sql. Recreate it if absent. The dry run calls bun migrations/up.ts, bun migrations/down.ts, then up again. Use only this local database.\n",
  )
}

/** The gallery leaves both commands empty. Give this checkout its own copy, preserving every stage. */
export function migrationFactory(root: string): FactoryChoice {
  const id = "migration-zero-downtime"
  const folder = join(root, id)
  const { files } = readBuiltinBlueprintFiles(id)
  for (const [path, file] of Object.entries(files)) {
    if (path !== "factory.yaml") {
      put(folder, path, String(file.content))
      continue
    }
    const doc = parseDocument(String(file.content))
    const key = ["x-qualitylayer", "checks", "suites", "migration", "steps", 0]
    if (doc.getIn([...key, "component"]) !== "ql/check/migration-dry-run")
      throw new Error("Missing migration dry run")
    doc.setIn([...key, "with"], { up: "bun migrations/up.ts", down: "bun migrations/down.ts" })
    put(folder, path, String(doc))
  }
  return { id, folder, name: "Zero-downtime migration" }
}

export const proposedShipping = `const FREE_FROM = 5000

export function shipping(subtotalCents: number) {
  return subtotalCents > FREE_FROM ? 0 : 499
}
`
export async function makeReviewBranch(repo: string, git: (args: string[]) => Promise<void>) {
  await git(["switch", "-qc", "shipping-rate"])
  put(repo, "src/shipping.ts", proposedShipping)
  await git(["commit", "-qm", "Name the free shipping threshold", "--", "src/shipping.ts"])
  await git(["switch", "-q", "main"])
}

/** Only read the drafts. The proposed branch is never executed. */
export function reviewFoundBoundary(draft: string) {
  return (
    /shipping\.ts[^\n]{0,40}\bL?4\b/i.test(draft) &&
    /\b5[,. ]?000\b|\b50[.,]00\b|\$50\b/.test(draft)
  )
}
