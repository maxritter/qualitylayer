import { toast } from "sonner"
import type { Outcome } from "./use-publish.ts"

const isWeb = (url: string) => /^https?:\/\//i.test(url)

/** What the click did, said once the sheet is gone. */
export function announce({ done, url, number }: Outcome) {
  toast.success(number === null ? "Pull request created" : `Pull request #${number} created`, {
    description: done
      .filter(({ step }) => step !== "create")
      .map(({ words }) => words)
      .join(" · "),
    ...(url !== null && isWeb(url)
      ? {
          action: {
            label: "View pull request",
            onClick: () => window.open(url, "_blank", "noopener,noreferrer"),
          },
        }
      : {}),
  })
  const note = done.map(({ note }) => note).find(Boolean)
  if (note) toast.warning(note)
}
