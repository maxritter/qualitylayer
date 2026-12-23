// QualityLayer's own set-up question, by id and words. It decides nothing about the change, so no list
// of what was decided with the person holds it. Import-free: the App reads it too.

export const PLACE_QUESTION_ID = "answer-place"
export const PLACE_QUESTION = "Where do you want to answer and approve?"

/** Whether an answered question, or a row of an older Plan that keeps only the words, is that one. */
export const isPlaceQuestion = (asked: { id?: string; question: string }): boolean =>
  asked.id === PLACE_QUESTION_ID || asked.question === PLACE_QUESTION
