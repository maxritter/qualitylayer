// What stands on the screen and which version it is said to be, in any order of an agent's writes, the
// person's edits, reads, redraws and late answers. A page has three texts; a frame shows the version it
// was loaded with and what the person typed in it since, whether or not that was saved.

import { afterAll, afterEach, expect, test } from "bun:test"
import { sha256 } from "../../src/core/share/bundle.ts"
import { mixedVersion, shownVersion, versionMark } from "../../src/core/stop/page-stamp.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { useDrawnPage } = await import("../../src/ui/steps/stop/use-drawn-page.ts")
const { useBlankPage } = await import("../../src/ui/steps/stop/use-blank-page.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

type Texts = readonly string[]
const served = (texts: Texts) => {
  const html = JSON.stringify(texts)
  return `${html}${versionMark(sha256(html))}`
}
const textsOf = (html: string): Texts => JSON.parse(html.replace(/<!--.*$/, ""))
const put = (texts: Texts, at: number, words: string) => texts.with(at, words)

/** The same numbers for the same seed, so a failure can be played again. */
function dice(seed: number) {
  let state = seed + 1
  return (sides: number) => {
    state = (state * 48_271) % 2_147_483_647
    return state % sides
  }
}

async function play(seed: number, steps: number) {
  const roll = dice(seed)
  const START = ["a", "b", "c"]
  let disk: Texts = START
  let undo: { back: Texts; at: Texts } | null = null
  let busy = false
  let signal = 0
  let count = 0
  let said: string | null | undefined
  const versions = new Map<string, Texts>()
  /** Each read holds the page as it was when it was asked for, or as it is when the answer comes. */
  const reads: { answer: (html: string) => void; early: string | null }[] = []
  /** Saves on their way back to the App. */
  const answers: (() => void)[] = []
  const frames = new Map<number, Texts>()
  /** The last version each frame showed as it is. */
  const stood = new Map<number, string>()
  /** The person asked for the version that is being laid out. */
  let asked = false
  function serve() {
    const html = served(disk)
    versions.set(String(shownVersion(html)), disk)
    return html
  }
  const host = {
    load: () =>
      new Promise<string>((answer) =>
        reads.push({ answer, early: roll(2) === 0 ? serve() : null }),
      ),
  }
  const hook = rtl.renderHook(
    ({ at }: { at: string }) => {
      const page = useDrawnPage({ host, file: "p.html", signal: at, isReading: () => busy })
      useBlankPage(page.shown, page.retry, (version) => {
        said = version
      })
      return page
    },
    { initialProps: { at: "0" } },
  )
  const page = () => hook.result.current
  const answerRead = () =>
    rtl.act(async () => {
      const read = reads.shift()
      read?.answer(read.early ?? serve())
    })
  const laidOut = () => rtl.act(() => page().promote(page().next?.n ?? -1))
  /** What stands in the frame of the version shown. */
  const screen = (): Texts => {
    const { shown } = page()
    if (shown === null) return []
    return frames.get(shown.n) ?? textsOf(shown.drawn ?? shown.html)
  }
  const steady = () => {
    const { shown } = page()
    if (shown === null) return
    if (!frames.has(shown.n)) frames.set(shown.n, textsOf(shown.drawn ?? shown.html))
    // A save that is still on its way is not on record yet; its answer settles what the screen is.
    if (answers.length > 0 || said === null || said === undefined) return
    const trace = `seed ${seed}, after ${count} steps`
    if (shown.mixed) expect([trace, said]).toEqual([trace, mixedVersion(stood.get(shown.n) ?? "")])
    else {
      stood.set(shown.n, said)
      expect([trace, screen()]).toEqual([trace, versions.get(said) as Texts])
    }
  }
  await answerRead()
  steady()

  /** Takes the person's last change back, where nobody wrote since; the frame is drawn again. */
  const personUndoes = () => {
    if (undo === null || disk !== undo.at || answers.length > 0) return
    disk = undo.back
    undo = null
    const back = serve()
    answers.push(() => {
      asked = true
      page().adopt(back, { redraw: true, frame: page().shown?.n })
    })
  }
  const agentWrites = () => {
    disk = roll(4) === 0 ? START : put(disk, roll(3), `agent ${count}`)
    signal += 1
    hook.rerender({ at: String(signal) })
  }
  const personTypes = () => {
    const { shown } = page()
    if (shown === null || answers.length > 0) return
    busy = true
    const at = roll(3)
    const was = screen()[at] as string
    const words = `mine ${count}`
    frames.set(shown.n, put(screen(), at, words))
    // The server changes the text only where it still reads as it did in the frame.
    if (disk[at] !== was) {
      answers.push(() => page().unsaved(shown.n))
      return
    }
    const from = String(shownVersion(serve()))
    undo = { back: disk, at: put(disk, at, words) }
    disk = undo.at
    const own = served(disk)
    versions.set(String(shownVersion(own)), disk)
    if (roll(4) === 0) disk = put(disk, roll(3), `between ${count}`)
    const back = serve()
    answers.push(() =>
      page().adopt(back, { redraw: false, from: back === own ? from : null, frame: shown.n }),
    )
  }
  const moves = [
    agentWrites,
    personTypes,
    personTypes,
    personUndoes,
    answerRead,
    answerRead,
    laidOut,
    () => rtl.act(() => answers.shift()?.()),
    () => rtl.act(() => answers.shift()?.()),
    () => {
      asked ||= page().newer !== null
      rtl.act(() => page().showNewer())
    },
    () => {
      busy = roll(2) === 0
    },
  ]
  for (count = 1; count <= steps; count++) {
    const before = page().shown?.n
    await moves[roll(moves.length)]?.()
    // A frame is loaded with the version as it is when it is put there.
    const { shown, next } = page()
    if (shown !== null && shown.n !== before) {
      frames.set(shown.n, textsOf(shown.drawn ?? shown.html))
      if (before !== undefined && busy) expect([seed, count, asked]).toEqual([seed, count, true])
    }
    if (next === null) asked = false
    steady()
  }
  // Left alone, the screen shows what is on the disk.
  busy = false
  while (answers.length > 0) rtl.act(() => answers.shift()?.())
  signal += 1
  hook.rerender({ at: String(signal) })
  while (reads.length > 0) await answerRead()
  for (let turn = 0; turn < 3; turn++) {
    rtl.act(() => page().showNewer())
    const before = page().shown?.n
    laidOut()
    const { shown } = page()
    if (shown !== null && shown.n !== before) frames.set(shown.n, textsOf(shown.html))
  }
  expect([seed, screen()]).toEqual([seed, disk])
  hook.unmount()
}

test("the screen is always the version it is said to be, or said to be mixed", async () => {
  for (let seed = 1; seed <= 400; seed++) await play(seed, 30)
}, 60_000)
