// The only two places a share talks to: ShipStatic's API and a page it serves. The address a person
// pastes is never requested as it is: its one label is taken out and the address built again, so no
// port, sign-in, other host or look-alike letter in it can lead anywhere else.

import type { Ctx, Http } from "../../ctx.ts"
import { addressOverride } from "../install/address-policy.ts"
import { sharedPageUrl } from "./link.ts"

export { sharedPageUrl }

export const SHIP_API = "https://api.shipstatic.com"

/** Test builds only: a local server that stands in for ShipStatic. Shipped builds ignore it. */
const STAND_IN = "QUALITYLAYER_SHIPSTATIC_URL"

function standIn(ctx: Ctx): string | null {
  const named = addressOverride(ctx.env, STAND_IN)
  return named !== undefined && /^http:\/\/127\.0\.0\.1:\d+$/.test(named) ? named : null
}

/** `fetch` for these two places; anything else is refused before a request is made. */
export function shipFetch(ctx: Ctx): Http["fetch"] {
  const local = standIn(ctx)
  return (url, init) => {
    const { origin, hostname, pathname, search } = new URL(url)
    if (origin !== SHIP_API && sharedPageUrl(url) === null)
      return Promise.reject(new Error("This is not a ShipStatic address."))
    const at = local === null ? url : `${local}/${hostname.split(".")[0]}${pathname}${search}`
    return ctx.http.fetch(at, init)
  }
}
