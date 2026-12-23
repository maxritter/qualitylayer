// The Plan's file keeps the name agents work with; a person reads what the section answers.

/** A section of the Plan or the result by the name a person reads. */
export const sectionWords = (title: string): string =>
  title === "Done means" ? "How we prove it" : title
