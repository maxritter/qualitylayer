// The part of the stand-in for ShipStatic that needs an account: who the key belongs to, its list of
// deployments in pages, and the deletion that is accepted first and done later.

export type Held = {
  deployment: string
  url: string
  files: number
  size: number
  status: "success" | "deleting"
  config: boolean
  password: boolean
  labels: string[]
  via: string
  created: number
  expires: number | null
  screenshot: string
}

export const refused = (status: number, error: string, message: string, headers = {}) =>
  Response.json({ error, message, status }, { status, headers })

const noToken = () => refused(401, "authentication_failed", "Invalid or missing token")
const notFound = () => refused(404, "not_found", "Deployment not found")

export function accountOf(key: string) {
  const held: Held[] = []
  /** What happens to an address whose deletion was accepted: at once, or when the test says so. */
  const set = { pageSize: 50, deletes: "at once" as "at once" | "later" }
  /** The deployments that are really gone. */
  let onGone: (deployment: string) => void = () => {}

  const signedIn = (request: Request) => request.headers.get("authorization") === `Bearer ${key}`

  function finish(deployment: string) {
    const at = held.findIndex((each) => each.deployment === deployment)
    if (at >= 0) held.splice(at, 1)
    onGone(deployment)
  }

  function list(url: URL): Response {
    const from = Number(url.searchParams.get("cursor") ?? 0)
    const next = from + set.pageSize
    return Response.json({
      deployments: held.toReversed().slice(from, next),
      cursor: next < held.length ? String(next) : null,
    })
  }

  function one(method: string, name: string): Response {
    const found = held.find(({ deployment }) => deployment === name)
    if (!found) return notFound()
    if (method === "GET") return Response.json(found)
    found.status = "deleting"
    if (set.deletes === "at once") finish(name)
    return Response.json({ deployment: name, status: "deleting" }, { status: 202 })
  }

  /** The answer of a route that needs an account; null for any other. */
  function answer(request: Request, url: URL, [resource, name]: string[]): Response | null {
    const { method } = request
    if (resource !== "account" && !(resource === "deployments" && method !== "POST")) return null
    if (!signedIn(request)) return noToken()
    if (resource === "account")
      return Response.json({
        account: "a1",
        email: "anna@example.com",
        plan: "free",
        hint: key.slice(-4),
      })
    return name === undefined ? list(url) : one(method, decodeURIComponent(name))
  }

  return {
    held,
    set,
    signedIn,
    noToken,
    answer,
    finish,
    whenGone: (tell: (deployment: string) => void) => {
      onGone = tell
    },
  }
}
