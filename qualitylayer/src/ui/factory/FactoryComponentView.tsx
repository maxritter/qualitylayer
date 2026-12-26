// A component of the repository: what it is, and its own example drawn light or dark.
import { BlocksIcon, EyeIcon, MoonIcon, SunIcon } from "lucide-react"
import { type ReactElement, useEffect, useState } from "react"
import type {
  ComponentBrowserApi,
  ComponentDescriptor,
  ComponentScope,
  ComponentSectionView,
} from "../../factory-contracts.ts"
import { renderPreview } from "../components-protocol/index.ts"
import { errorWords } from "./factory-format.ts"

/** The theme the example is drawn in, and whether the person picked it. */
export type PreviewTheme = { shown: "light" | "dark"; picked: boolean }
type RenderComponent = (section: ComponentSectionView) => ReactElement | null

/** The component's own example, drawn by the server; read again when the component changes. */
function useExamplePreview(
  componentsApi: ComponentBrowserApi,
  scope: ComponentScope,
  component: ComponentDescriptor,
) {
  const [section, setSection] = useState<ComponentSectionView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let active = true
    if (!component.render) {
      setSection(null)
      setError(null)
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    componentsApi
      .get(scope, component.ref)
      .then((info) => componentsApi.preview(scope, component.ref, info.example ?? {}))
      .then((view) => {
        if (!active) return
        setSection(view)
        setLoading(false)
      })
      .catch((err) => {
        if (!active) return
        setError(errorWords(err, "Could not load example preview."))
        setLoading(false)
      })
    return () => {
      active = false
    }
  }, [componentsApi, scope, component])

  return { section, error, loading }
}

const THEMES = [
  ["light", "Light", SunIcon],
  ["dark", "Dark", MoonIcon],
] as const

function ThemeSwitch({
  shown,
  onTheme,
}: {
  shown: PreviewTheme["shown"]
  onTheme: (theme: PreviewTheme) => void
}) {
  return (
    <fieldset className="fac-mode-pill" aria-label="Component preview theme">
      {THEMES.map(([theme, label, Icon]) => (
        <button
          key={theme}
          type="button"
          className="fac-mode-btn"
          aria-pressed={shown === theme}
          onClick={() => onTheme({ shown: theme, picked: true })}
        >
          <Icon size={12} aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
    </fieldset>
  )
}

/** The page's own drawing first, until the person picks a theme for the preview. */
function drawSection(
  section: ComponentSectionView,
  theme: PreviewTheme,
  renderComponent: RenderComponent | undefined,
): ReactElement | null | undefined {
  const inTheme = () => renderPreview(section, { theme: theme.shown })
  const onPage = () => renderComponent?.(section)
  return theme.picked ? (inTheme() ?? onPage()) : (onPage() ?? inTheme())
}

export function FactoryComponentView({
  component,
  scope,
  componentsApi,
  renderComponent,
  theme,
  onTheme,
}: {
  component: ComponentDescriptor
  scope: ComponentScope
  componentsApi: ComponentBrowserApi
  renderComponent?: RenderComponent
  theme: PreviewTheme
  onTheme: (theme: PreviewTheme) => void
}) {
  const { section, error, loading } = useExamplePreview(componentsApi, scope, component)
  const drawn = section ? drawSection(section, theme, renderComponent) : null
  return (
    <>
      <div className="fac-yaml-bar">
        <BlocksIcon size={14} aria-hidden="true" />
        <code>{component.ref}</code>
        <span className="fac-src-chip">{component.kind}</span>
        <span className="fac-src-chip" data-tone={component.valid ? "ok" : "danger"}>
          {component.valid ? "Valid" : "Invalid"}
        </span>
        <div className="fac-card-end">
          <ThemeSwitch shown={theme.shown} onTheme={onTheme} />
        </div>
      </div>

      <div className="fac-pane" style={{ gap: 10 }}>
        <h2 style={{ margin: 0, fontSize: 15 }}>{component.title}</h2>
        {component.description ? <p className="fac-pane-lead">{component.description}</p> : null}
        <dl className="fac-kv">
          <dt>Origin</dt>
          <dd>{component.origin}</dd>
          <dt>Trust</dt>
          <dd>{component.trust}</dd>
          <dt>License</dt>
          <dd>{component.license}</dd>
          <dt>Digest</dt>
          <dd>
            <code>{component.digest.slice(0, 12)}</code>
          </dd>
        </dl>
      </div>

      {component.render ? (
        <div className="fac-preview-box" data-testid="component-example-preview">
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              marginBottom: 8,
              fontSize: 12.5,
              fontWeight: 600,
            }}
          >
            <EyeIcon size={14} aria-hidden="true" />
            <span>Example data preview ({theme.shown})</span>
          </div>
          {error ? <div className="fac-error">{error}</div> : null}
          {loading ? <p className="fac-note">Rendering example.json…</p> : null}
          <div className="fac-preview-surface" data-theme={theme.shown}>
            {drawn ?? <PreviewText section={section} />}
          </div>
        </div>
      ) : null}
    </>
  )
}

/** The example in words, where nothing here can draw it. */
function PreviewText({ section }: { section: ComponentSectionView | null }) {
  return section ? (
    <pre className="fac-diff-pre">{section.fallbackMarkdown || "(empty preview)"}</pre>
  ) : (
    <p className="fac-note">No example preview available.</p>
  )
}
