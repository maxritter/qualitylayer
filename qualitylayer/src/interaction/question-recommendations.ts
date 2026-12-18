type Recommended = { recommended: number; recommendedChoices?: number[]; multi?: true }

/** Old questions keep their scalar recommendation; only explicit multi sets expand it. */
export function recommendedIndices(question: Recommended): number[] {
  return question.multi && question.recommendedChoices
    ? [...question.recommendedChoices]
    : [question.recommended]
}

export function recommendedLabel(question: Recommended & { choices: { label: string }[] }): string {
  return recommendedIndices(question)
    .map((i) => question.choices[i]?.label ?? "")
    .join(" + ")
}

const RECOMMENDATION_MARKER = "(recommended)"

export function withoutRecommendationMarker(label: string): string {
  let text = label.trim()
  while (text.toLowerCase().startsWith(RECOMMENDATION_MARKER)) {
    text = text.slice(RECOMMENDATION_MARKER.length).trimStart()
  }
  while (text.toLowerCase().endsWith(RECOMMENDATION_MARKER)) {
    text = text.slice(0, text.length - RECOMMENDATION_MARKER.length).trimEnd()
  }
  return text
}
