// A titled part of the inspector, which folds.
import type { LucideIcon } from "lucide-react"
import type { ReactNode } from "react"
import { Disclosure } from "../../kit/Fold.tsx"

export function InspectorSection({
  Icon,
  title,
  open = false,
  children,
}: {
  Icon: LucideIcon
  title: string
  open?: boolean
  children: ReactNode
}) {
  return (
    <Disclosure
      className="fac-insp-disc"
      open={open}
      head={
        <>
          <Icon size={14} aria-hidden="true" />
          <span>{title}</span>
        </>
      }
    >
      {children}
    </Disclosure>
  )
}
