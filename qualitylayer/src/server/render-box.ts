import type { TargetBox } from "./render-capture.ts"
import type { ShotSpec, UrlShotSpec } from "./render-diagnostics.ts"
import type { EvalFn } from "./render-probes.ts"
import { CONTENT_END_SCRIPT, decodeAssetsScript, targetBoxScript } from "./render-scripts.ts"

/** The part of the page its picture shows, once every image in it is decoded. */
export async function resolveCaptureBox(
  evaluate: EvalFn,
  spec: ShotSpec,
  capture: UrlShotSpec | undefined,
  deadline: number,
): Promise<TargetBox> {
  const boxExpression = targetBoxScript(spec.width, spec.section ?? "", capture?.crop ?? "")
  const initial = await evaluate<TargetBox | "hidden" | "ambiguous" | null>(boxExpression)
  if (initial === "ambiguous")
    throw new Error("More than one section matches. Choose a unique section ID.")
  if (initial === "hidden")
    throw new Error(`the artifact's part "${spec.section}" is hidden and could not be shown`)
  if (initial === null) {
    throw new Error(
      capture
        ? `crop selector ${capture.crop} unavailable`
        : `the artifact has no part "${spec.section}"`,
    )
  }
  const assets = await evaluate<boolean>(
    decodeAssetsScript(
      spec.section ?? "",
      Math.max(1, deadline - Date.now()),
      capture === undefined,
    ),
  )
  if (!assets) {
    throw new Error(
      "A visible artifact image could not be decoded before the picture; no capture was recorded",
    )
  }
  const box = await evaluate<TargetBox | "hidden" | "ambiguous" | null>(boxExpression)
  if (box === null || box === "hidden" || box === "ambiguous")
    throw new Error("The selected artifact part changed before its picture")
  if ((spec.section || capture?.crop) && (box.x < -0.5 || box.y < -0.5)) {
    throw new Error(
      "The selected part begins outside the page; use a wider viewport or fix its position instead of recording a clipped picture",
    )
  }
  // A picture of the running product ends with its content, not with the empty rest of the window.
  const whole = capture && !capture.crop && capture.height === undefined && !spec.section
  const end = whole ? await evaluate<number>(CONTENT_END_SCRIPT) : 0
  return end > 0 ? { ...box, h: Math.min(box.h, Math.max(240, Math.ceil(end) + 32)) } : box
}
