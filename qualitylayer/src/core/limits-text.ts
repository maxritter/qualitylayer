// The text of the Known limits sections: pure, so the pages and the App read it as it is.

export type Limit = {
  /** The card the limit belongs to, like T14; null for the change as a whole. */
  for: string | null
  text: string
  at: number
}
