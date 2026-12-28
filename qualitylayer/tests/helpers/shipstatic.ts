// A local server that answers the way ShipStatic does, without an account and with the one key it
// knows: the 201 with every field it sends, the password page on every path, 303 with the cookie, 404
// once a link ended or was deleted and 429 with Retry-After. What it was sent is kept, so a test can
// say what did not leave. Its shapes are those of @shipstatic/ship 3.15.1.

import { createHash, randomBytes } from "node:crypto"
import { accountOf, refused } from "./shipstatic-account.ts"

type Site = { files: Map<string, Uint8Array>; password?: string }
export type SentRequest = { method: string; path: string; headers: Headers; fields: string[] }

const GATE = `<!doctype html><title>Password required</title><form method="POST"><div class="field"><input type="password" name="password" required /></div></form>`
const WRONG = GATE.replace("</div>", '<p id="pw-err" role="alert">Incorrect password</p></div>')
const html = (body: string, status: number, headers: Record<string, string> = {}) =>
  new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "x-robots-tag": "noindex", ...headers },
  })

/** ShipStatic's own rule: the end of the UTC day three days on, and twelve hours more. */
export const publicExpiry = (now: number): number => {
  const day = 86_400
  const at = Math.floor(now / 1000) + 3 * day
  return at - (at % day) + day + 12 * 3600
}

const DAY = 86_400

export function shipstatic() {
  const sites = new Map<string, Site>()
  const key = `ship-${randomBytes(16).toString("hex")}`
  const account = accountOf(key)
  account.whenGone((deployment) => void sites.delete(deployment.split(".")[0] ?? ""))
  const requests: SentRequest[] = []
  /** What the next request to the API or to a page gets instead. */
  const next: { api?: () => Response | Promise<Response>; page?: () => Response } = {}

  async function deploy(request: Request, seen: SentRequest): Promise<Response> {
    const form = await request.formData()
    seen.fields.push(...form.keys())
    const [password, ttl] = [form.get("password"), form.get("ttl")]
    const own = request.headers.has("authorization")
    if (own && !account.signedIn(request)) return account.noToken()
    if (!own && ttl !== null) return refused(401, "authentication_failed", "A ttl needs an account")
    if (ttl !== null && !(Number(ttl) >= 1 && Number(ttl) <= 365 * DAY))
      return refused(400, "validation_failed", "TTL must be between 1 and 31536000 seconds")
    if (typeof password === "string" && (password.length < 6 || password.length > 128))
      return refused(400, "validation_failed", "Password must be between 6 and 128 characters")
    const files = new Map<string, Uint8Array>()
    for (const file of form.getAll("files[]"))
      if (typeof file !== "string") files.set(file.name, new Uint8Array(await file.arrayBuffer()))
    const name = `quiet-page-${randomBytes(4).toString("hex")}`
    sites.set(name, { files, ...(typeof password === "string" ? { password } : {}) })
    const now = Date.now()
    const created = Math.floor(now / 1000)
    const labels = form.get("labels")
    const made = {
      deployment: `${name}.shipstatic.com`,
      url: `https://${name}.shipstatic.com`,
      files: files.size + 2,
      size: [...files.values()].reduce((sum, bytes) => sum + bytes.length, 0),
      status: "success" as const,
      config: false,
      password: typeof password === "string",
      labels: typeof labels === "string" ? (JSON.parse(labels) as string[]) : [],
      via: "sdk",
      created,
      expires: own ? (ttl === null ? null : created + Number(ttl)) : publicExpiry(now),
      screenshot: `https://screenshots.shipstatic.com/${name}/${randomBytes(8).toString("hex")}`,
    }
    if (own) account.held.push(made)
    const claim = `https://my.shipstatic.com/claim/${randomBytes(16).toString("hex")}`
    return Response.json(own ? made : { ...made, claim }, { status: 201 })
  }

  const cookieOf = (password: string) =>
    `__ship_unlock=${createHash("sha256").update(password).digest("hex")}`

  async function visit(request: Request, name: string, path: string): Promise<Response> {
    const site = sites.get(name)
    if (!site) return html("<title>Not found</title>", 404)
    const { password } = site
    if (password !== undefined && !request.headers.get("cookie")?.includes(cookieOf(password))) {
      if (request.method !== "POST")
        return html(GATE, 401, { "cache-control": "private, no-store" })
      const given = new URLSearchParams(await request.text()).get("password")
      if (given !== password) return html(WRONG, 401)
      return new Response(null, {
        status: 303,
        headers: {
          location: `https://${name}.shipstatic.com/${path}`,
          "set-cookie": `${cookieOf(password)}; Path=/; HttpOnly; Secure; SameSite=Lax`,
        },
      })
    }
    const file = site.files.get(path === "" ? "index.html" : path)
    return file ? html(new TextDecoder().decode(file), 200) : html("<title>Not found</title>", 404)
  }

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    maxRequestBodySize: 64 * 1024 * 1024,
    async fetch(request) {
      const url = new URL(request.url)
      const { pathname } = url
      const [, name = "", ...rest] = pathname.split("/")
      const seen = { method: request.method, path: pathname, headers: request.headers, fields: [] }
      requests.push(seen)
      if (name !== "api") {
        const instead = next.page
        delete next.page
        return instead ? instead() : visit(request, name, rest.join("/"))
      }
      if (rest[0] === "limits")
        return Response.json({
          maxFileSize: 20_971_520,
          maxFilesCount: 500,
          maxTotalSize: 52_428_800,
          blockedExtensions: ["exe", "msi", "bat"],
        })
      const instead = next.api
      delete next.api
      if (instead) return instead()
      return account.answer(request, url, rest) ?? deploy(request, seen)
    },
  })
  const url = `http://127.0.0.1:${server.port}`
  return {
    url,
    /** For a command's or a context's environment. */
    env: { QUALITYLAYER_SHIPSTATIC_URL: url },
    /** The one key it accepts, and what that account holds. */
    key,
    account,
    sites,
    requests,
    next,
    /** The page as it was put online. */
    pageOf: (link: string) => {
      const files = sites.get(new URL(link).hostname.split(".")[0] ?? "")?.files
      return new TextDecoder().decode(files?.get("index.html"))
    },
    stop: () => server.stop(true),
  }
}
