// The one row under the step tabs: whose turn it is, the state in bold, one sentence, and the
// step's actions: at most one main button (optionally split, with a menu), a secondary, and
// "Comments · N" when there are comments. An amber band when it is your turn, neutral otherwise.
// On a finished step it says what happened and links to where the task is now.

import { cn } from "cn"
import {
  createContext,
  Fragment,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
export type StepAction = {
  label: string
  onClick: () => void
  disabled?: boolean
  /** Why it is disabled, or what it does. */
  title?: string
}

export type MenuEntry = {
  label: string
  hint?: string
  onSelect: () => void
  disabled?: boolean
  /** A rule above the entry. */
  separate?: boolean
}

export type StepMain = StepAction & {
  menu?: MenuEntry[]
  /** The button itself opens the menu: it does nothing on its own until the person picks an entry. */
  opensMenu?: boolean
  /**
   * The button does what it says on a click, but ⌘↵ only opens the menu: an action with side
   * effects outside the App (a push, a pull request) is never started by a key pressed anywhere.
   */
  keyOpensMenu?: boolean
}

const editable = (target: EventTarget | null): boolean => {
  const el = target as HTMLElement | null
  return (
    el !== null && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))
  )
}

/** A dialog or sheet is open, or the key came from inside one: the page behind it is not the one being answered. */
const behindDialog = (target: EventTarget | null): boolean =>
  (target instanceof Element && target.closest('[role="dialog"], [role="alertdialog"]') !== null) ||
  document.querySelector('[role="dialog"][data-open], [role="alertdialog"][data-open]') !== null

/** Something on the page has to be finished first: the shortcut rests with the button. */
export const MainShortcutWaits = createContext(false)

/** ⌘↵ and Ctrl+Enter run the main button, unless a field is being typed in, a dialog is open or it is disabled. */
export function useMainShortcut(main: StepAction | undefined) {
  const waits = useContext(MainShortcutWaits)
  const latest = useRef(main)
  latest.current = waits ? undefined : main
  useEffect(() => {
    const on = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.defaultPrevented)
        return
      if (editable(event.target) || behindDialog(event.target)) return
      const current = latest.current
      if (current === undefined || current.disabled === true) return
      event.preventDefault()
      current.onClick()
    }
    window.addEventListener("keydown", on)
    return () => window.removeEventListener("keydown", on)
  }, [])
}

function ActionButton({
  action,
  kind,
  extra,
}: {
  action: StepAction
  kind: "primary" | "quiet" | "plain"
  extra?: string
}) {
  return (
    <button
      type="button"
      className={cn("q-btn", kind !== "plain" && kind, extra)}
      disabled={action.disabled}
      title={action.title}
      onClick={action.onClick}
      data-testid={kind === "primary" ? "step-main" : undefined}
    >
      {action.label}
    </button>
  )
}

function SplitMainButton({
  main,
  primaryAction,
  menu,
  menuOpen,
  setMenuOpen,
}: {
  main: StepMain
  primaryAction: StepAction
  menu: readonly MenuEntry[]
  menuOpen: boolean
  setMenuOpen: (open: boolean) => void
}) {
  return (
    <span className="q-split">
      <ActionButton action={primaryAction} kind="primary" />
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              className="q-btn primary"
              aria-label="More ways to approve"
              disabled={main.disabled}
            />
          }
        >
          <span className="q-caret" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-[340px]">
          {menu.map((entry) => (
            <Fragment key={entry.label}>
              {entry.separate === true ? <DropdownMenuSeparator /> : null}
              <DropdownMenuItem
                disabled={entry.disabled}
                onClick={entry.onSelect}
                className="grid gap-0 px-2.5 py-2"
              >
                <b className="text-[13px] font-medium">{entry.label}</b>
                {entry.hint !== undefined ? (
                  <span className="text-xs text-muted-foreground">{entry.hint}</span>
                ) : null}
              </DropdownMenuItem>
            </Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}

/**
 * A step's buttons: other controls first, the secondary, "Comments · N", then at most one main
 * button (split, with a menu, when it has one). ⌘↵ runs the main button, or opens its menu.
 */
export function StepButtons({
  actions,
  main,
  secondary,
  comments,
}: {
  actions?: ReactNode
  main?: StepMain | undefined
  secondary?: StepAction | null | undefined
  comments?: { count: number; onClick: () => void; open?: boolean } | null | undefined
}) {
  // A main button that only opens its menu: it opens it for ⌘↵ too, and sends nothing itself.
  const [menuOpen, setMenuOpen] = useState(false)
  const menu = main?.menu
  const hasMenu = menu !== undefined && menu.length > 0
  const opens = main?.opensMenu === true && hasMenu
  const primaryAction =
    main !== undefined && opens ? { ...main, onClick: () => setMenuOpen(true) } : main
  const shortcutAction =
    main !== undefined && main.keyOpensMenu === true && hasMenu
      ? { ...main, onClick: () => setMenuOpen(true) }
      : primaryAction
  useMainShortcut(shortcutAction)
  return (
    <>
      {actions}
      {secondary ? <ActionButton action={secondary} kind="quiet" /> : null}
      {comments ? (
        <button
          type="button"
          className="q-btn quiet"
          aria-expanded={comments.open}
          onClick={comments.onClick}
          data-testid="comments-button"
        >
          Feedback · {comments.count}
        </button>
      ) : null}
      {main === undefined ? null : hasMenu && primaryAction !== undefined ? (
        <SplitMainButton
          main={main}
          primaryAction={primaryAction}
          menu={menu}
          menuOpen={menuOpen}
          setMenuOpen={setMenuOpen}
        />
      ) : (
        <ActionButton action={main} kind="primary" />
      )}
    </>
  )
}
