import type { Ctx } from "../ctx.ts"

/**
 * Why Setup cannot finish, in the person's words: what happened, what to do (`code` in backticks), and
 * the installer's own words for Details.
 */
export type SetupProblem = { title: string; move: string; detail: string }

const KEPT = "Your projects and settings are kept."

/** The refusals whose words never vary, tried in this order. */
const FIXED_PROBLEMS: readonly (readonly [RegExp, Omit<SetupProblem, "detail">])[] = [
  [
    /^Refusing changes: .+ configuration resolves outside isolated HOME/,
    {
      title: "An agent keeps its settings outside your home folder",
      move: "QualityLayer only changes files inside `~`. Move that agent’s settings folder inside it, then check again.",
    },
  ],
  [
    /^Cannot verify native configuration/,
    {
      title: "QualityLayer couldn’t check where your agents keep their settings",
      move: "Make sure `HOME` is your home folder, then check again.",
    },
  ],
  [
    /^no usable HOME$/,
    {
      title: "QualityLayer can’t find your home folder",
      move: "Set `HOME` to your home folder, then open QualityLayer again.",
    },
  ],
  [
    /installation manifest|the manifest is unsafe/,
    {
      title: "QualityLayer’s install record can’t be used",
      move: "Setup left it as it is. Copy the details below and send them to support.",
    },
  ],
  [
    /holds no QualityLayer App/,
    {
      title: "The QualityLayer App looks incomplete",
      move: "Download it again from qualitylayer.dev, then open it.",
    },
  ],
  [
    /^Setup runs from the QualityLayer App/,
    {
      title: "Setup has to run from the QualityLayer App",
      move: "Open the QualityLayer App, then try again.",
    },
  ],
  [
    /QualityLayer installation|qualitylayer-install\.lock/,
    {
      title: "Another QualityLayer setup is still running",
      move: "Wait for it to finish, then try again.",
    },
  ],
]

/** One known install refusal or failure, said in plain words. */
function knownProblem(ctx: Ctx, raw: string): Omit<SetupProblem, "detail"> | null {
  const outside = /^(?:path is outside HOME|cannot verify path inside HOME): (.+)$/.exec(raw)
  if (outside) {
    const set = ctx.env.get("QUALITYLAYER_HOME")
    return {
      title: "QualityLayer can’t be installed in this folder",
      move:
        set !== undefined && set !== ""
          ? `It has to be inside your home folder, and \`QUALITYLAYER_HOME\` points to \`${set}\`. Unset it or point it inside \`~\`, then check again.`
          : `It has to be inside your home folder, and \`${outside[1]}\` is outside it. Move it inside \`~\`, then check again.`,
    }
  }
  const variable = /^Refusing changes: (\w+) is outside isolated HOME/.exec(raw)
  if (variable)
    return {
      title: "QualityLayer can’t be installed with this setting",
      move: `\`${variable[1]}\` points outside your home folder. Unset it or point it inside \`~\`, then check again.`,
    }
  const fixed = FIXED_PROBLEMS.find(([pattern]) => pattern.test(raw))
  if (fixed) return fixed[1]
  const denied = /^(?:EACCES|EPERM): [^,]+, \w+ '(.+)'/.exec(raw)?.[1]
  if (denied !== undefined) {
    const home = ctx.env.get("HOME") ?? ""
    const path =
      home !== "" && denied.startsWith(`${home}/`) ? `~${denied.slice(home.length)}` : denied
    return {
      title: "QualityLayer can’t change a folder",
      move: `You don’t have permission to change \`${path}\` or the folder it’s in. Give your user write access to it, then try again.`,
    }
  }
  return downloadProblem(raw)
}

/**
 * A download that arrived damaged (its checksum, signature or size is wrong) says so: the connection is
 * not the cause, so it is never told to check it. Only a network failure asks for that.
 */
function downloadProblem(raw: string): Omit<SetupProblem, "detail"> | null {
  if (
    /checksum|SHA-?256\w* (?:differs|mismatch)|not signed by QualityLayer|failed integrity|byte budget/i.test(
      raw,
    )
  )
    return {
      title: "Setup couldn’t finish: a download was damaged",
      move: `${KEPT} Nothing from it was installed. Try again to download it fresh.`,
    }
  if (/timed out|time budget|ETIMEDOUT/i.test(raw))
    return {
      title: "Setup couldn’t finish: a download timed out",
      move: `${KEPT} Check your connection, then try again.`,
    }
  if (/fetch failed|ECONN\w*|ENOTFOUND|EAI_AGAIN|network|unable to connect|cannot reach/i.test(raw))
    return {
      title: "Setup couldn’t finish: a download failed",
      move: `${KEPT} Check your connection, then try again.`,
    }
  if (/download/i.test(raw) && /HTTP \d{3}/.test(raw))
    return {
      title: "Setup couldn’t finish: a download wasn’t available",
      move: `${KEPT} Try again in a few minutes; if it stops here again, copy the details below for support.`,
    }
  return null
}

/** Any install refusal or failure in plain words, with the raw text kept for Details. */
export function plainSetupProblem(ctx: Ctx, raw: string): SetupProblem {
  return {
    ...(knownProblem(ctx, raw) ?? {
      title: "Setup couldn’t finish",
      move: `${KEPT} Try again; if it stops here again, copy the details below for support.`,
    }),
    detail: raw,
  }
}
