// All links and the ShipStatic key in the demo. The address says what is there, for looking at each
// state: `?sharing=key-0`, `key-3`, `key-300`; `&sharing-says=slow`, `busy`, `offline`, `some` or `key`.
// Without it there is no key and the links are those anyone makes.

import type { SharedLink, ShareReason } from "../../core/share/types.ts"
import { json } from "./fetch-json.ts"
import { demoLinks, farLink } from "./share-link-world.ts"

const KEY = "••••••••••••3a9f"
const DEMO_WORDS = ["harbour", "moon", "tide"]

export const refusedShare = (reason: ShareReason, message: string, more: object = {}) =>
  json({ ok: false, error: { code: "share_refused", reason, message, ...more } }, 422)

type Says = "slow" | "busy" | "offline" | "some" | "key" | null
type Body = () => Promise<Record<string, unknown>>
type World = { key: string | null; here: SharedLink[]; far: SharedLink[]; deletes: number }

const wrongKey = () =>
  refusedShare(
    "key",
    "ShipStatic does not accept this key. Copy it again from your ShipStatic account.",
  )

function keyAnswer(world: World, says: Says, method: string, typed: unknown): Response {
  const asks = method === "PUT" || method === "POST"
  const good = typeof typed === "string" && typed.startsWith("ship-")
  if (asks && (says === "key" || (method === "PUT" && !good))) return wrongKey()
  if (method === "PUT") world.key = `••••••••••••${String(typed).slice(-4)}`
  if (method === "DELETE") world.key = null
  const noEnd = world.here.filter(({ deletable, ends }) => deletable && ends === null).length
  return json({ ok: true, key: world.key, noEnd })
}

/** Why this deletion does not go through, as the address asks for. */
const REFUSALS = new Map<string, (deletes: number) => Response | null>(
  Object.entries({
    key: () =>
      refusedShare("key", "ShipStatic no longer accepts your key, so the link still works."),
    offline: () =>
      refusedShare("offline", "ShipStatic did not answer, so the link still works. Try again."),
    some: (deletes) =>
      deletes % 3 === 0
        ? refusedShare("refused", "ShipStatic refused it, so the link still works.")
        : null,
    busy: (deletes) =>
      deletes > 2
        ? refusedShare("busy", "ShipStatic asks to wait. Try again in 2 minutes.", {
            retryAfter: 120,
          })
        : null,
  }),
)

async function remove(world: World, says: Says, id: unknown): Promise<Response> {
  await new Promise((done) => setTimeout(done, 250))
  world.deletes++
  const refuse = REFUSALS.get(says ?? "")
  const refusal = typeof refuse === "function" ? refuse(world.deletes) : null
  if (refusal !== null) return refusal
  if (says === "slow") {
    world.here = world.here.map((link) => (link.id === id ? { ...link, deleting: true } : link))
    return json({ ok: true, gone: false })
  }
  const stays = (link: SharedLink) => link.id !== id
  world.here = world.here.filter(stays)
  world.far = world.far.filter(stays)
  return json({ ok: true, gone: true })
}

type Route = (at: { world: World; says: Says; url: URL; method: string; body: Body }) => unknown

const ROUTES: Record<string, Route> = {
  key: async ({ world, says, method, body }) => keyAnswer(world, says, method, (await body()).key),
  "key/test": ({ world, says }) => keyAnswer(world, says, "POST", undefined),
  links: ({ world }) => json({ ok: true, key: world.key !== null, links: world.here }),
  "links/far": ({ world, says }) =>
    says === "offline"
      ? refusedShare("offline", "ShipStatic did not answer.")
      : json({ ok: true, links: world.key === null ? [] : world.far }),
  "links/changed": ({ world, url }) => {
    const pages = url.searchParams.getAll("of")
    const old = world.here.filter(({ page }) => pages.includes(page) && page.endsWith("2"))
    return json({ ok: true, changed: old.map(({ id }) => id) })
  },
  "links/password": () => json({ ok: true, password: DEMO_WORDS.join("-") }),
  "links/delete": async ({ world, says, body }) => remove(world, says, (await body()).id),
}

export function createDemoLinks(search: string) {
  const asked = new URLSearchParams(search)
  const count = /^key-(\d+)$/.exec(asked.get("sharing") ?? "")?.[1]
  const says = asked.get("sharing-says") as Says
  const keyed = count !== undefined
  const world: World = {
    key: keyed ? KEY : null,
    here: demoLinks(keyed ? Number(count) : 3, keyed),
    far: Number(count) > 10 ? [1, 2, 3].map(farLink) : [],
    deletes: 0,
  }
  return {
    hasKey: () => world.key !== null,
    has: (id: string) => world.here.some((link) => link.id === id && !link.deleting),
    deleting: (page: string) =>
      world.here.filter((link) => link.page === page && link.deleting).map(({ id }) => id),
    add: (link: SharedLink) => {
      world.here = [link, ...world.here]
    },
    async answer(url: URL, method: string, body: Body): Promise<Response | null> {
      const route = ROUTES[url.pathname.replace(/^\/api\/share\//, "")]
      const said = await route?.({ world, says, url, method, body })
      return said instanceof Response ? said : null
    },
  }
}
