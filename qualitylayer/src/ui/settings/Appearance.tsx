// Settings › Appearance: the theme gallery, Text (the installed App's zoom and its font),
// how tall the sidebar's task rows are, and the agent's terminal with a live sample (App Model:
// settings-appearance). The terminal's controls are the dock's own (agent-window/Appearance.tsx),
// laid out in this page's rows.

import {
  AArrowUpIcon,
  ALargeSmallIcon,
  AlignJustifyIcon,
  ArrowUpToLineIcon,
  BoldIcon,
  BotMessageSquareIcon,
  BoxIcon,
  EqualIcon,
  FeatherIcon,
  FilmIcon,
  MonitorCogIcon,
  MoonIcon,
  MoveHorizontalIcon,
  MoveVerticalIcon,
  PanelTopIcon,
  RectangleHorizontalIcon,
  Rows3Icon,
  SquareTerminalIcon,
  SunIcon,
  SunMoonIcon,
  SwatchBookIcon,
  TextCursorIcon,
  TypeIcon,
  WandSparklesIcon,
} from "lucide-react"
import { type ReactNode, useEffect } from "react"
import {
  type AgentView,
  type Animations,
  animationsOf,
  defaultAgentView,
  TEXT_SIZES,
  type TextSize,
  type Theme,
  textSizeOf,
  themeOf,
  type UiFont,
  uiFontOf,
} from "../../core/config-values.ts"
import {
  type RowComponent,
  SavedNote,
  type TerminalAppearanceState,
  TerminalControls,
  useTerminalAppearance,
} from "../agent-window/Appearance.tsx"
import {
  DEFAULT_TERMINAL_APPEARANCE,
  fontFamilyOf,
  type TerminalAppearance,
} from "../agent-window/appearance.ts"
import { loadBrowserTerminalFonts } from "../agent-window/fonts.ts"
import type { Config } from "../api.ts"
import { onMac } from "../kit/command-keys.ts"
import { PREF, usePref } from "../prefs.ts"
import { ROW_HEIGHTS, type RowsHeight } from "../sidebar/ViewMenu.tsx"
import { ThemeGallery } from "../themes/Gallery.tsx"
import { Choice, Recommended, SettingRow, SettingsGroup, SettingsMore } from "./Rows.tsx"
import "./appearance.css"

const ICON = "size-[13px]"
/** A Settings row's own icon: 15 px, before its label (DESIGN.md › Icons). */
const ROW = "size-[15px]"

const THEME_CARDS: { id: Theme; name: string; icon: ReactNode }[] = [
  { id: "system", name: "System", icon: <SunMoonIcon className={ICON} /> },
  { id: "light", name: "Light", icon: <SunIcon className={ICON} /> },
  { id: "dark", name: "Dark", icon: <MoonIcon className={ICON} /> },
]

/** Text size as five steps, each led by an A that grows with it. */
const SIZE_OPTIONS = TEXT_SIZES.map((size, at) => ({
  id: String(size) as `${TextSize}`,
  name: `${size} %`,
  icon: (
    <span className="q-ts-a" style={{ fontSize: `${Math.round(9 + at * 2.5)}px` }}>
      A
    </span>
  ),
}))

/** The fonts, each drawn in its own face; the families match globals.css's data-font rules. */
const FONT_OPTIONS: { id: UiFont; name: string; font: string }[] = [
  { id: "geist", name: "Geist", font: '"Geist", ui-sans-serif, system-ui, sans-serif' },
  {
    id: "system",
    name: "System",
    font: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
  },
  {
    id: "atkinson",
    name: "Atkinson Hyperlegible",
    font: '"Atkinson Hyperlegible Next", "Geist", ui-sans-serif, system-ui, sans-serif',
  },
]

/** Text size (the installed App's window zoom) and the App's font. A browser tab keeps its own zoom. */
function TextGroup({
  config,
  inApp,
  onChange,
}: {
  config: Config
  inApp: boolean
  onChange: (patch: unknown) => void
}) {
  // ⌘ on the Mac and Ctrl elsewhere, as the App's own keys draw it (command-keys.ts).
  const key = onMac() ? "⌘" : "Ctrl"
  return (
    <SettingsGroup title="Text" testId="text">
      <SettingRow
        label="Text size"
        icon={<ALargeSmallIcon className={ROW} />}
        hint={
          inApp
            ? `Scales the whole App. ${key}\u00a0+ and ${key}\u00a0− anywhere; ${key}\u00a00 resets.`
            : "Sets the App window. This browser tab uses its own zoom."
        }
      >
        <Choice<`${TextSize}`>
          label="Text size"
          value={`${textSizeOf(config.textSize)}`}
          onChange={(size) => onChange({ textSize: Number(size) })}
          options={SIZE_OPTIONS}
        />
      </SettingRow>
      <SettingRow
        label="Font"
        icon={<TypeIcon className={ROW} />}
        hint="Atkinson Hyperlegible tells I, l and 1 apart."
      >
        <Choice<UiFont>
          label="Font"
          value={uiFontOf(config.uiFont)}
          onChange={(uiFont) => onChange({ uiFont })}
          options={FONT_OPTIONS.map((option) => ({
            ...option,
            icon: <span className="q-ts-ag">Ag</span>,
          }))}
        />
      </SettingRow>
    </SettingsGroup>
  )
}

/** Three lines drawn with the terminal's own font, size, spacing and colours, so a change is seen as it is made. */
function TerminalSample({ value }: { value: TerminalAppearance }) {
  useEffect(() => {
    // The terminal's bundled font, so the sample is drawn in it; without it the system's monospace stands in.
    loadBrowserTerminalFonts().catch(() => {})
  }, [])
  return (
    <div
      className="q-tl-sample"
      data-palette={value.palette}
      role="img"
      aria-label="Sample of the agent terminal"
      style={{
        fontFamily: fontFamilyOf(value),
        fontSize: `${value.fontSize}px`,
        fontWeight: value.fontWeight,
        letterSpacing: `${value.letterSpacing * 0.5}px`,
        lineHeight: value.lineHeight,
      }}
    >
      <div>
        <span className="q-tl-p">❯</span> npm test -- tests/gateway/meter.test.ts
      </div>
      <div>
        <span className="q-tl-ok">✓</span> 14 passed <span className="q-tl-dim">· 2.1 s</span>
      </div>
      <div>
        <span className="q-tl-p">❯</span>{" "}
        <i className={value.cursorBlink ? "q-tl-cur blink" : "q-tl-cur"} />
      </div>
    </div>
  )
}

/** Each terminal row's meaning as its leading icon (the App Model's term.* and text.font meanings). */
const TERMINAL_ICONS: Record<string, ReactNode> = {
  "Font size": <AArrowUpIcon className={ROW} />,
  Font: <TypeIcon className={ROW} />,
  Weight: <BoldIcon className={ROW} />,
  "Letter spacing": <MoveHorizontalIcon className={ROW} />,
  "Line spacing": <MoveVerticalIcon className={ROW} />,
  Colours: <SwatchBookIcon className={ROW} />,
  "Blinking cursor": <TextCursorIcon className={ROW} />,
  "Use WebGL": <BoxIcon className={ROW} />,
  Scrollback: <ArrowUpToLineIcon className={ROW} />,
}

/** The rows that are a switch: it stays at the right of the row at phone width too. */
const TERMINAL_SWITCHES = ["Blinking cursor", "Use WebGL"]

const TerminalRow: RowComponent = ({ label, description, children }) => (
  <SettingRow
    label={label}
    hint={description}
    icon={TERMINAL_ICONS[label]}
    stay={TERMINAL_SWITCHES.includes(label)}
  >
    {children}
  </SettingRow>
)

/** How many settings of the terminal differ from what a new window starts with. */
function changedFromDefault(value: TerminalAppearance): number {
  return (Object.keys(DEFAULT_TERMINAL_APPEARANCE) as (keyof TerminalAppearance)[]).filter(
    (key) => value[key] !== DEFAULT_TERMINAL_APPEARANCE[key],
  ).length
}

function AgentTerminal({ appearance }: { appearance: TerminalAppearanceState }) {
  return (
    <SettingsGroup
      title="Agent terminal"
      testId="agent-appearance"
      end={
        <Recommended changed={changedFromDefault(appearance.value)} onReset={appearance.reset} />
      }
    >
      <TerminalSample value={appearance.value} />
      {/* Font size and Colours are what people change; the seven tuning rows and the footnote fold (Max, 31 October 2026). */}
      <TerminalControls
        appearance={appearance}
        Row={TerminalRow}
        fold={(rows) => (
          <SettingsMore summary="More terminal settings">
            {rows}
            <p className="q-sg-foot">
              Applies to every terminal on this device. WebGL falls back on its own when it fails.
            </p>
          </SettingsMore>
        )}
      />
      <SavedNote saved={appearance.saved} />
    </SettingsGroup>
  )
}

export function AppearanceTab({
  config,
  inApp = false,
  onChange,
}: {
  config: Config
  /** The installed App's own window, whose zoom Text size sets. */
  inApp?: boolean
  onChange: (patch: unknown) => void
}) {
  const [rows, setRows] = usePref<RowsHeight>(PREF.rows, "detailed", ROW_HEIGHTS)
  const appearance = useTerminalAppearance()
  return (
    <div className="q-sgs">
      <SettingsGroup title="Theme" testId="theme">
        <SettingRow
          label="Mode"
          icon={<SunMoonIcon className={ROW} />}
          hint="Light and dark each remember your theme."
        >
          <Choice
            label="Mode"
            options={THEME_CARDS}
            value={themeOf(config.theme)}
            onChange={(theme) => onChange({ theme })}
          />
        </SettingRow>
        <ThemeGallery choice={themeOf(config.theme)} onMode={(theme) => onChange({ theme })} />
      </SettingsGroup>
      <TextGroup config={config} inApp={inApp} onChange={onChange} />
      <SettingsGroup title="Motion" testId="motion">
        <SettingRow
          label="Animations"
          icon={<FilmIcon className={ROW} />}
          hint="Follow system matches your computer’s Reduce motion setting. Reduced keeps short fades and a small sparkle."
        >
          <Choice<Animations>
            label="Animations"
            value={animationsOf(config.animations)}
            onChange={(animations) => onChange({ animations })}
            options={[
              { id: "system", name: "Follow system", icon: <MonitorCogIcon className={ICON} /> },
              { id: "full", name: "Full", icon: <WandSparklesIcon className={ICON} /> },
              { id: "reduced", name: "Reduced", icon: <FeatherIcon className={ICON} /> },
            ]}
          />
        </SettingRow>
      </SettingsGroup>
      {/* How a new agent session opens, beside the terminal's own look (moved from Agents, Max, 5 November 2026). */}
      <SettingsGroup title="Agent sessions" testId="agent-sessions">
        <SettingRow
          label="Show agent sessions as"
          hint="For new sessions. Each session's switch changes only its own window."
          icon={<PanelTopIcon className={ROW} />}
        >
          <Choice<AgentView>
            label="Show agent sessions as"
            value={defaultAgentView(config)}
            onChange={(agentView) => onChange({ agentView })}
            options={[
              {
                id: "conversation",
                name: "Conversation",
                icon: <BotMessageSquareIcon className={ICON} />,
              },
              { id: "terminal", name: "Terminal", icon: <SquareTerminalIcon className={ICON} /> },
            ]}
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title="Sidebar" testId="sidebar-rows">
        <SettingRow
          label="Task rows"
          icon={<Rows3Icon className={ROW} />}
          hint="Detailed adds the branch, the pull request and the agent."
        >
          <Choice<RowsHeight>
            label="Task rows"
            value={rows}
            onChange={setRows}
            options={[
              { id: "detailed", name: "Detailed", icon: <AlignJustifyIcon className={ICON} /> },
              { id: "two", name: "Two lines", icon: <EqualIcon className={ICON} /> },
              { id: "one", name: "One line", icon: <RectangleHorizontalIcon className={ICON} /> },
            ]}
          />
        </SettingRow>
      </SettingsGroup>
      <AgentTerminal appearance={appearance} />
    </div>
  )
}
