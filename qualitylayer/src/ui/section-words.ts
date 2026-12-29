// The Plan's file keeps the name agents work with; a person reads what the section answers.

/** What a person reads over a Plan's Done means. */
export const AGREED_HEADING = "What it must do"

/** A section of the Plan or the result by the name a person reads. */
export const sectionWords = (title: string): string =>
  title === "Done means" ? AGREED_HEADING : title
