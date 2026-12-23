import {
  ArrowLeftIcon,
  BookOpenIcon,
  BotIcon,
  Columns3Icon,
  CompassIcon,
  EllipsisIcon,
  FlaskConicalIcon,
  FrameIcon,
  GitCompareIcon,
  ListChecksIcon,
  ListTreeIcon,
  SlidersHorizontalIcon,
  UserRoundIcon,
  UsersIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { Project } from "../api.ts"
import type { ProductWorkspaceResponse } from "../api-product.ts"
import { FieldSelect } from "../kit/FieldSelect.tsx"
import { PageHead, PageTabs } from "../kit/PageHead.tsx"
import { Segmented } from "../Segmented.tsx"
import { SidebarButton } from "../sidebar/HeaderButtons.tsx"
import { useProjectLooks } from "../sidebar/look-context.tsx"
import { ProjectTile } from "../sidebar/ProjectTile.tsx"
import { projectFacts } from "../sidebar/project-model.ts"
import type { ProductTabId } from "./ProductPage.tsx"

type HeaderProps = {
  projects: Project[]
  askAgent?: ReactNode
  activeProjectId: string
  data: ProductWorkspaceResponse | null
  tab: ProductTabId
  showMakekit: boolean
  agentView: boolean
  sideOpen: boolean
  onSelectProject: (projectId: string) => void
  onSelectTab: (tab: ProductTabId) => void
  onLibrary?: () => void
  onManage?: () => void
  onCheck: () => void
  /** Opens the Board on this product's stories. */
  onBoard?: () => void
  onAgentView: (agents: boolean) => void
  onToggleSide: () => void
}

/** The way back to every product, for a page that has a library. */
export function ProductsBack({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="q-btn sm quiet ql-library-back" onClick={onClick}>
      <ArrowLeftIcon size={15} aria-hidden="true" /> Products
    </button>
  )
}

export function ProductHeader(props: HeaderProps) {
  const { data, activeProjectId, onLibrary, sideOpen, onToggleSide } = props
  return (
    <PageHead
      back={onLibrary && <ProductsBack onClick={onLibrary} />}
      title={onLibrary && data?.initialized ? data.product.name : "Product"}
      lead={
        <>
          {onLibrary ? (
            <ProjectName project={props.projects.find(({ id }) => id === activeProjectId)} />
          ) : (
            <ProjectSelect {...props} />
          )}
        </>
      }
      actions={
        <>
          {props.askAgent}
          {data?.initialized || props.onManage ? <ProductMenu {...props} /> : null}
          <SidebarButton onOpen={onToggleSide} shown={sideOpen} />
        </>
      }
      tabs={data?.initialized ? <ProductTabs {...props} data={data} /> : null}
      tools={<TabTools {...props} />}
    />
  )
}

/** The repository a product belongs to, as the sidebar draws it. */
function ProjectName({ project }: { project?: Project }) {
  const looks = useProjectLooks()
  if (!project) return null
  const { letters, color, label } = projectFacts(project, looks)
  return (
    <span className="ql-prod-project" title={project.paths[0]}>
      <ProjectTile letters={letters} color={color} size="row" />
      <span>{label}</span>
    </span>
  )
}

function ProjectSelect({ projects, activeProjectId, onSelectProject }: HeaderProps) {
  return (
    <div className="pg-scope">
      <FieldSelect
        label="Select project"
        testId="product-project-picker"
        value={activeProjectId}
        options={projects.map((p) => ({ value: p.id, label: p.name }))}
        onChange={onSelectProject}
        icon={<CompassIcon aria-hidden="true" />}
      />
    </div>
  )
}

/** What a person does now and then: check the rules, or change which product the project has. */
function ProductMenu({ data, onCheck, onManage }: HeaderProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="q-btn sm icon"
        aria-label="Product actions"
        title="Product actions"
      >
        <EllipsisIcon size={15} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {data?.initialized ? (
          <DropdownMenuItem onClick={onCheck}>
            <ListChecksIcon aria-hidden="true" />
            Check design
          </DropdownMenuItem>
        ) : null}
        {onManage ? (
          <DropdownMenuItem onClick={onManage}>
            <SlidersHorizontalIcon aria-hidden="true" />
            Manage product…
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The order a product grows in: say what it is, design it, plan it; importing comes last. */
function ProductTabs({
  tab,
  data,
  showMakekit,
  onSelectTab,
}: HeaderProps & { data: Extract<ProductWorkspaceResponse, { initialized: true }> }) {
  const tabs = [
    { id: "brief", label: "Brief & principles", icon: BookOpenIcon },
    { id: "design", label: "Design", icon: FrameIcon },
    { id: "prd", label: "Product map", icon: ListTreeIcon, count: data.prd.stories.length },
    { id: "personas", label: "Personas", icon: UsersIcon, count: data.product.personas.length },
    { id: "research", label: "Research", icon: FlaskConicalIcon },
    { id: "makekit", label: "MakeKit", icon: GitCompareIcon },
  ] as const
  return (
    <PageTabs
      sections
      label="Product sections"
      active={tab}
      tabs={showMakekit ? tabs : tabs.filter(({ id }) => id !== "makekit")}
      onSelect={onSelectTab}
    />
  )
}

/** Brief and Personas exist twice, for people and for agents; the map leads on to the Board. */
function TabTools({ tab, data, agentView, onAgentView, onBoard }: HeaderProps) {
  if (!data?.initialized) return null
  if (tab === "prd" && onBoard)
    return (
      <button type="button" className="q-btn sm" onClick={onBoard}>
        <Columns3Icon size={14} aria-hidden="true" />
        View on Board
      </button>
    )
  if (tab !== "brief" && tab !== "personas") return null
  return (
    <Segmented
      label="Written for"
      size="sm"
      value={agentView ? "agents" : "people"}
      onChange={(next) => onAgentView(next === "agents")}
      options={[
        { id: "people", label: "For people", icon: <UserRoundIcon aria-hidden="true" /> },
        {
          id: "agents",
          label: "For agents",
          icon: <BotIcon aria-hidden="true" />,
          hint: "The short version agents read before they work on this product",
        },
      ]}
    />
  )
}
