// The pages of the local artifact in the website's pictures: the two screens of the payments task, and the list
// of what waits for the bank in the same look.

import { SCREENS } from "./pages/screens.ts"

const WAITING = [
  ["7740", "Mia Sommer", "€45.00", "18 min"],
  ["7742", "Paul Krause", "€212.00", "17 min"],
  ["7745", "Lea Hoffmann", "€31.90", "15 min"],
  ["7751", "Omar Said", "€89.00", "11 min"],
  ["7758", "Nora Lind", "€64.50", "6 min"],
]

const waitingPage = (): string =>
  SCREENS["order-payments.html"]().replace(
    /<body>[\s\S]*<\/body>/,
    `<body><main class="w"><div class="acme"><div class="in-app"><div class="hd title"><div><b>Waiting for the bank</b><span class="dim">It has been down for 18 minutes. Nothing is sent until it is back.</span></div><span class="pill open">Payment pending</span></div><table class="table"><thead><tr><th>Order</th><th>Customer</th><th>Amount</th><th>Waits for</th></tr></thead><tbody>${WAITING.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table></div></div></main></body>`,
  )

export function websiteArtifact(page = "index.html"): string {
  if (page === "verify.html") return waitingPage()
  return SCREENS[page === "index.html" ? "order-payments.html" : "payment-pending.html"]()
}
