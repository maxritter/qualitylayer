// The Plan's file keeps the name agents work with; a person reads what the section answers.

/** What a person reads over a Plan's Done means. */
export const AGREED_HEADING = "What it must do"

const READ_AS: Readonly<Record<string, string>> = {
  "Done means": AGREED_HEADING,
  Out: "Not part of it",
}

/** A section of the Plan or the result by the name a person reads. */
export const sectionWords = (title: string): string => READ_AS[title] ?? title
