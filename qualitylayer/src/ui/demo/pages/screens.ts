// The two screens of the double-charges task on their own, as `source/build.ts` writes them: the designs its Plan
// rests on, the pictures on its question cards and the pages of the Support admin artifact.

import { hasWaitLimit } from "../task/told.ts"
import { withParts } from "../versions.ts"
import orderPayments from "./double-charges/order-payments.html" with { type: "text" }
import paymentPending from "./double-charges/payment-pending.html" with { type: "text" }
import { limited, unlimited } from "./wait-limit.ts"

/** Bun's types call an imported page a bundle; read as text it is a string. */
const told = (page: unknown) => (): string => (hasWaitLimit() ? limited : unlimited)(String(page))

export const SCREENS = {
  "order-payments.html": () => withParts(told(orderPayments)()),
  "payment-pending.html": told(paymentPending),
}
