import { billingRequest } from "./billing";

/** What can be bought. The server knows the products; the page never names one. */
export type CheckoutPlan = "once" | "updates" | "team-monthly" | "team-yearly";

/** Asks for a checkout and opens it at Polar. `updates` needs a signed-in billing account. */
export async function openCheckout(plan: CheckoutPlan, seats?: number): Promise<void> {
  const { url } = await billingRequest<{ url: string }>("create-checkout", seats === undefined ? { plan } : { plan, seats });
  const target = new URL(url);
  // This site's own address is the made-up checkout of local development.
  if (target.protocol !== "https:" && target.origin !== window.location.origin) throw new Error("The checkout is unavailable. Please try again.");
  window.location.assign(target.href);
}
