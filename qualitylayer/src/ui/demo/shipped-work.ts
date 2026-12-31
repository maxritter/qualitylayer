// Older shipped work of the example project. Only the Board lists it, so Home and the sidebar stay calm;
// a card still opens its task, written from the two sentences here (documents.ts).

const DAY = 86_400_000

type Work = {
  id: number
  title: string
  days: number
  problem: string
  summary: string
  label?: string
}

const WORK: readonly Work[] = [
  {
    id: 12,
    title: "Pay by bank transfer",
    days: 3,
    label: "2.4",
    problem: "Larger customers cannot pay by card.",
    summary:
      "An invoice can be paid by bank transfer, and the payment finds its invoice by itself.",
  },
  {
    id: 11,
    title: "Receipts in the customer’s language",
    days: 5,
    problem: "Every receipt is in English.",
    summary: "A receipt uses the language of the customer’s account.",
  },
  {
    id: 10,
    title: "Refund part of an order",
    days: 11,
    problem: "Support can only refund a whole order.",
    summary: "Support refunds single lines of an order, and the receipt shows what is left.",
  },
  {
    id: 9,
    title: "One invoice per subscription",
    days: 13,
    problem: "Two subscriptions on one account share an invoice nobody can split.",
    summary: "Each subscription has an invoice of its own.",
  },
  {
    id: 8,
    title: "Show failed payments first",
    days: 19,
    problem: "A failed payment disappears between the paid ones.",
    summary: "The list of payments starts with the failed ones.",
  },
  {
    id: 7,
    title: "Card expiry reminders",
    days: 24,
    problem: "Payments fail because a card expired without a word.",
    summary: "A customer gets an email a month before the card on file expires.",
  },
  {
    id: 6,
    title: "Company name on invoices",
    days: 41,
    problem: "Accounting teams send invoices back that name a person.",
    summary: "An invoice names the company of the account.",
  },
  {
    id: 5,
    title: "Export to accounting",
    days: 58,
    problem: "Invoices are typed into the accounting system by hand.",
    summary: "A month of invoices downloads as one file the accounting system reads.",
  },
  {
    id: 4,
    title: "Dark mode for receipts",
    days: 63,
    problem: "The receipt page stays white in dark mode.",
    summary: "The receipt page follows the theme of the browser.",
  },
]

/** When something went out, as a card and as a task's closing record have it. */
export function shippedOn(days: number) {
  const shippedAt = Date.now() - days * DAY
  return { shippedAt, shipped: new Date(shippedAt).toISOString().slice(0, 10) }
}

export const OLDER_WORK = WORK.map((work) => ({ ...work, task: `shipped-${work.id}` }))

export const isOlderWork = (task: string) => OLDER_WORK.some((work) => work.task === task)
