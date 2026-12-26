// The inspector of the whole factory: what it is, its parameters, its roles here and where it lives.
import {
  CopyIcon,
  GitBranchIcon,
  InfoIcon,
  LayersIcon,
  SlidersHorizontalIcon,
  UsersIcon,
} from "lucide-react"
import { useState } from "react"
import type { FactorySpec } from "../../../factory-contracts.ts"
import { Button } from "../../components/ui/button.tsx"
import type { FactoryInspectorProps } from "../FactoryInspector.tsx"
import { FactoryParamsControls } from "../FactoryParamsControls.tsx"
import { FactoryRoles } from "../FactoryRoles.tsx"
import { gitStateLabel } from "../factory-helpers.ts"
import { blockName } from "../factory-words.ts"
import { InspectorSection } from "./InspectorSection.tsx"

const canEject = (spec: FactorySpec): boolean => Boolean(spec.extendsRef) && !spec.builtIn

/** The factory it builds on, and the way to stand on its own. */
function BaseFactory({
  extendsRef,
  onEject,
}: {
  extendsRef: string
  onEject: () => Promise<void>
}) {
  const [ejecting, setEjecting] = useState(false)
  return (
    <div className="fac-consent-row">
      <span className="fac-src-chip">
        <LayersIcon size={12} aria-hidden="true" />
        <span>Builds on {blockName(extendsRef)}</span>
      </span>
      <Button
        size="xs"
        variant="outline"
        disabled={ejecting}
        onClick={async () => {
          setEjecting(true)
          try {
            await onEject()
          } finally {
            setEjecting(false)
          }
        }}
      >
        <CopyIcon size={12} aria-hidden="true" />
        <span>Eject to full copy…</span>
      </Button>
    </div>
  )
}

function About({
  spec,
  preview,
  onEjectOrCopy,
}: Pick<FactoryInspectorProps, "spec" | "preview" | "onEjectOrCopy">) {
  return (
    <InspectorSection Icon={InfoIcon} title="About" open>
      <div className="fac-insp-section-body">
        <p className="fac-note">{spec.description ?? "This factory has no description yet."}</p>
        {preview ? (
          <p className="fac-note">
            <b>Preview.</b> {preview}
          </p>
        ) : null}
        {canEject(spec) ? (
          <BaseFactory extendsRef={spec.extendsRef ?? ""} onEject={() => onEjectOrCopy("eject")} />
        ) : null}
      </div>
    </InspectorSection>
  )
}

function Parameters({
  spec,
  paramValues,
  locked = false,
  onParamChange,
}: Pick<FactoryInspectorProps, "spec" | "paramValues" | "locked" | "onParamChange">) {
  if (Object.keys(spec.parameters).length === 0) return null
  return (
    <InspectorSection
      Icon={SlidersHorizontalIcon}
      title={spec.builtIn ? "Defaults" : "Parameters"}
      open={spec.builtIn}
    >
      <div className="fac-insp-section-body">
        <FactoryParamsControls
          parameters={spec.parameters}
          values={paramValues}
          onChange={onParamChange}
          scope="all"
          disabled={spec.builtIn || locked}
        />
        {spec.builtIn ? (
          <p className="fac-note">New task sets these for one task. A copy keeps your own.</p>
        ) : null}
      </div>
    </InspectorSection>
  )
}

/** The folder as a path that may break after every slash. */
function FolderPath({ relDir }: { relDir: string }) {
  return (
    <code>
      {relDir.split("/").map((seg, i, arr) => (
        <span key={`${arr.slice(0, i + 1).join("/")}`}>
          {seg}
          {i < arr.length - 1 ? (
            <>
              /<wbr />
            </>
          ) : null}
        </span>
      ))}
    </code>
  )
}

function WhereItLives({
  spec,
  readiness,
  onOpenDefinitionFile,
}: Pick<FactoryInspectorProps, "spec" | "readiness" | "onOpenDefinitionFile">) {
  return (
    <InspectorSection Icon={GitBranchIcon} title="Where it lives" open>
      <div className="fac-insp-section-body">
        <dl className="fac-kv">
          <dt>Folder</dt>
          <dd className="fac-path-wrap">
            <FolderPath relDir={spec.relDir ?? ""} />
          </dd>
          <dt>Git</dt>
          <dd>{gitStateLabel(readiness.gitVisibility.overall)}</dd>
        </dl>
        {canEject(spec) ? null : (
          <Button size="xs" variant="outline" onClick={() => onOpenDefinitionFile("factory.yaml")}>
            Open factory.yaml
          </Button>
        )}
      </div>
    </InspectorSection>
  )
}

export function FactoryConfig(props: FactoryInspectorProps) {
  return (
    <>
      <About {...props} />
      <Parameters {...props} />
      <InspectorSection Icon={UsersIcon} title="Roles on this computer" open>
        <div className="fac-insp-section-body">
          <FactoryRoles bindings={props.readiness.bindings} />
        </div>
      </InspectorSection>
      {props.spec.builtIn ? null : <WhereItLives {...props} />}
    </>
  )
}
