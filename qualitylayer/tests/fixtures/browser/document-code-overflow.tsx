import { createElement, useState } from "react"
import { createRoot } from "react-dom/client"
import { DocReader } from "../../../src/ui/reader/DocReader.tsx"

type Case = { surface: "plan" | "verify" | "reader"; width: number }
const markdown = `A recorded terminal line, kept as it was printed.\n\n\`\`\`text\nSTART ${"a synthetic long terminal field ".repeat(16)} END-OF-LINE\nsecond line\n\`\`\``
const fixture = window as typeof window & { setDocumentCodeCase(value: Case): void }
function Fixture() {
  const [value, setValue] = useState<Case>({ surface: "plan", width: 560 })
  fixture.setDocumentCodeCase = setValue
  return (
    <main style={{ display: "flex", padding: 24, overflow: "hidden" }}>
      <section
        data-testid="code-column"
        data-case={JSON.stringify(value)}
        style={{ width: value.width, minWidth: 0 }}
      >
        {value.surface === "reader" ? (
          <DocReader markdown={markdown} theme="light" loadArtifact={async () => ""} unfolded />
        ) : (
          <div className="sp-doc bd-bands">
            <div className="stop-document">
              <DocReader
                bare
                unfolded
                markdown={markdown}
                theme="light"
                loadArtifact={async () => ""}
              />
            </div>
          </div>
        )}
      </section>
    </main>
  )
}
createRoot(document.getElementById("root") as HTMLElement).render(createElement(Fixture))
