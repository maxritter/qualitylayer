/** Every text of at most `longest` pieces from `pieces`, the empty one first. */
export function* everyText(pieces: readonly string[], longest: number): Generator<string> {
  let row = [""]
  yield ""
  for (let length = 1; length <= longest; length++) {
    row = row.flatMap((text) => pieces.map((piece) => text + piece))
    yield* row
  }
}
