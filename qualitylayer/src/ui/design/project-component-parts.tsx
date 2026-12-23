import {
  Activity,
  Archive,
  ArrowLeft,
  ArrowRight,
  Bell,
  Calendar,
  CalendarCheck,
  Camera,
  ChartLine,
  Check,
  CircleHelp,
  Clock,
  Database,
  Download,
  Eye,
  FileCode,
  FileText,
  Forward,
  Heart,
  History,
  House,
  Inbox,
  Link,
  ListChecks,
  ListFilter,
  Lock,
  Luggage,
  Mail,
  Map as MapIcon,
  MapPin,
  MessageCircle,
  MessageSquare,
  Paperclip,
  Pencil,
  Phone,
  Plane,
  Play,
  Plug,
  Plus,
  Printer,
  RefreshCw,
  Reply,
  Save,
  Search,
  Send,
  Server,
  Settings,
  Share2,
  Shield,
  SlidersHorizontal,
  SquarePen,
  Star,
  Table,
  Trash2,
  Undo2,
  Upload,
  UserPlus,
  Users,
  UserX,
  WandSparkles,
  X,
} from "lucide-react"
import type { ReactNode } from "react"
import type { ResolvedProjectNode } from "../../core/design/project-components.ts"
import type { ArtifactFidelity } from "../../core/design/schema.ts"
import { Button } from "../components/ui/button.tsx"

const icons = {
  activity: Activity,
  archive: Archive,
  "arrow-left": ArrowLeft,
  "arrow-right": ArrowRight,
  bell: Bell,
  calendar: Calendar,
  "calendar-check": CalendarCheck,
  camera: Camera,
  "chart-line": ChartLine,
  check: Check,
  "circle-help": CircleHelp,
  clock: Clock,
  database: Database,
  download: Download,
  eye: Eye,
  "file-code": FileCode,
  "file-text": FileText,
  forward: Forward,
  heart: Heart,
  history: History,
  house: House,
  inbox: Inbox,
  link: Link,
  "list-checks": ListChecks,
  "list-filter": ListFilter,
  lock: Lock,
  luggage: Luggage,
  mail: Mail,
  map: MapIcon,
  "map-pin": MapPin,
  "message-circle": MessageCircle,
  "message-square": MessageSquare,
  paperclip: Paperclip,
  pencil: Pencil,
  phone: Phone,
  plane: Plane,
  play: Play,
  plug: Plug,
  plus: Plus,
  printer: Printer,
  "refresh-cw": RefreshCw,
  reply: Reply,
  save: Save,
  search: Search,
  send: Send,
  server: Server,
  settings: Settings,
  "share-2": Share2,
  shield: Shield,
  "sliders-horizontal": SlidersHorizontal,
  "square-pen": SquarePen,
  star: Star,
  table: Table,
  "trash-2": Trash2,
  "undo-2": Undo2,
  upload: Upload,
  "user-plus": UserPlus,
  "user-x": UserX,
  users: Users,
  "wand-sparkles": WandSparkles,
  x: X,
}

export const print = (value: unknown, fallback = "") =>
  typeof value === "number" || typeof value === "string" || typeof value === "boolean"
    ? String(value)
    : fallback

export function listOf(value: unknown): string[] {
  return (Array.isArray(value) ? value : print(value).split(","))
    .map((item) => print(item).trim())
    .filter(Boolean)
}

// MakeKit addresses some repeated entries by their source position (items:0, data:0).
export function positioned<T>(items: readonly T[], prefix: string) {
  return items.map((item, index) => ({ item, index, key: `${prefix}:${index}` }))
}

export function sequence(length: number) {
  return Array.from({ length }, (_, index) => index + 1)
}

export function numberOf(value: unknown, fallback: number, min: number, max: number) {
  const numeric = typeof value === "number" ? value : Number(print(value, String(fallback)))
  return Number.isFinite(numeric) ? Math.min(max, Math.max(min, numeric)) : fallback
}

export function DesignIcon({
  name,
  label,
  size = 16,
}: {
  name: string
  label?: string
  size?: number
}) {
  const Icon = Object.hasOwn(icons, name) ? icons[name as keyof typeof icons] : undefined
  if (!name) return null
  return Icon ? (
    <Icon aria-hidden={label ? undefined : true} aria-label={label} size={size} />
  ) : (
    <span>{label ?? name}</span>
  )
}

export type ComponentPartProps = {
  part: ResolvedProjectNode
  fidelity: ArtifactFidelity
  play: boolean
  exporting?: boolean
  children: ReactNode
  slots: Record<string, ReactNode>
  press: (key?: string, label?: string) => void
}

export const isDisabled = ({ state, props }: ResolvedProjectNode) =>
  state === "disabled" || state === "loading" || props.disabled === true

export const partLabel = ({ node, props, component }: ResolvedProjectNode) => {
  const explicit = node.props?.title ?? node.props?.label ?? node.props?.text
  return print(
    explicit !== undefined
      ? props[
          node.props?.title !== undefined
            ? "title"
            : node.props?.label !== undefined
              ? "label"
              : "text"
        ]
      : (props.title ?? props.label ?? props.text),
    component?.name ?? node.componentId ?? "Part",
  )
}

export const linked = ({ part, play, exporting }: ComponentPartProps, key?: string) =>
  play && !exporting && Boolean((key && part.node.partLinks?.[key]) || part.link)

const buttonVariants = ["default", "secondary", "outline", "ghost", "destructive", "link"] as const
export function DesignButton({
  label,
  icon,
  variant,
  link,
  disabled,
  busy,
  onClick,
  className = "",
  selected,
}: {
  label: string
  icon?: string
  variant?: string
  link?: boolean
  disabled?: boolean
  busy?: boolean
  selected?: boolean
  className?: string
  onClick?: () => void
}) {
  const style = buttonVariants.find((candidate) => candidate === variant) ?? "outline"
  return (
    <Button
      type="button"
      variant={style}
      onClick={onClick}
      disabled={disabled}
      aria-busy={busy || undefined}
      aria-pressed={selected}
      className={`ql-pc-button ${link ? "ql-des-hotspot" : ""} ${className}`}
    >
      {busy ? (
        <span className="ql-pc-spinner" aria-hidden="true" />
      ) : (
        <DesignIcon name={icon ?? ""} />
      )}
      {label}
    </Button>
  )
}
