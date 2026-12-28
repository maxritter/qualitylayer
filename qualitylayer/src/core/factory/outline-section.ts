// One section of a page outline, and the group it can stand in.
export type OutlineSection = {
  title: string
  /** 1-based lines in the file: the heading, and the last line that belongs to the section. */
  line: number
  end: number
  /** `needed`, or the author's words after `only if`; null when the section is always written. */
  onlyIf: string | null
  /** The agent leaves it off the page. */
  leaveOut: boolean
  /** The group it stands in; null before the first one. */
  group: OutlineGroup | null
  /** The QualityLayer part this section stands for, by its id. */
  part: string | null
  /** A building block whose prompt describes the section. */
  block: string | null
  hint: string
}

/** `# Operations`: a heading over the sections that follow it, on the page alone. */
export type OutlineGroup = {
  title: string
  line: number
  hint: string
}

export type OutlineProblem = { line: number; message: string }

export function sectionAt(title: string, line: number): OutlineSection {
  return {
    title,
    line,
    end: line,
    onlyIf: null,
    leaveOut: false,
    group: null,
    part: null,
    block: null,
    hint: "",
  }
}
