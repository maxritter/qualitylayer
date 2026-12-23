/** One change from request to merge as a graph: who acts at each node, the way back for a fix, and the two approvals. */
import { useRef, type CSSProperties } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import { COLUMNS, nodeForMode, useWorkflowRun, type FactoryMode, type Line, type NodeId, type State } from "./WorkflowGraphRun";
import "@/styles/editorial.css";
import "@/styles/workflow-graph.css";

type NodeProps = { id: NodeId; mode: FactoryMode; row?: boolean; state: State; picked: boolean; onPick: (id: NodeId) => void };

function GraphNode({ id, mode, row = false, state, picked, onPick }: NodeProps) {
  const { name, who, icon: Glyph } = nodeForMode(id, mode);
  return (
    <button type="button" className={row ? "wg-node wg-row" : "wg-node"} data-who={who} data-state={state} aria-pressed={picked} onClick={() => onPick(id)}>
      <span className="wg-tile" aria-hidden="true"><Glyph size={row ? 16 : 22} strokeWidth={1.75} /></span>
      <span className="wg-name">{name}</span>
    </button>
  );
}

type Run = ReturnType<typeof useWorkflowRun>;

function RunControls({ run }: { run: Run }) {
  const { beat, playing, mode, setMode } = run;
  return (
    <div className="wg-ctl">
      <div className="wg-modes" role="group" aria-label="Factory mode">
        <button type="button" className="wg-mode" aria-pressed={mode === "standard"} onClick={() => setMode("standard")}>Standard</button>
        <button type="button" className="wg-mode" aria-pressed={mode === "custom"} onClick={() => setMode("custom")}>Custom YAML</button>
      </div>
      {beat !== null ? (
        <button type="button" className="wg-btn" onClick={run.toggle}>
          {playing ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}{playing ? "Pause" : "Continue"}
        </button>
      ) : null}
      <button type="button" className="wg-btn" onClick={() => run.play()}>
        {beat === null ? <Play size={15} aria-hidden="true" /> : <RotateCcw size={15} aria-hidden="true" />}{beat === null ? "Play the run" : "Start again"}
      </button>
    </div>
  );
}

function FlowColumn({ ids, at, run }: { ids: NodeId[]; at: number; run: Run }) {
  const next = COLUMNS[at + 1];
  // A connector is lit once the run has reached the column it leads to.
  const lit = next !== undefined && next.some((id) => run.states[id] !== "todo");
  const group = ids.length > 1;
  const nodeFor = (id: NodeId) => <GraphNode key={id} id={id} mode={run.mode} row={group} state={run.states[id]} picked={run.picked === id} onPick={run.pick} />;
  return (
    <li className={group ? "wg-col wg-group" : "wg-col"} style={{ "--wg-at": at + 1 } as CSSProperties} data-lit={lit ? "" : undefined} data-next={next?.length > 1 ? "group" : undefined}>
      {group ? <div className="wg-box">{ids.map(nodeFor)}</div> : nodeFor(ids[0])}
    </li>
  );
}

function NowLine({ line }: { line: Line }) {
  return (
    <p className="wg-now" data-who={line.who ?? undefined} aria-live="polite">{line.who ? <span className="ed-dot" aria-hidden="true" /> : null}<span>{line.lead ? <b>{line.lead}. </b> : null}{line.text}</span></p>
  );
}

export default function WorkflowGraph() {
  const root = useRef<HTMLDivElement>(null);
  const run = useWorkflowRun(root);

  return (
    <section id="checks" className="ed-section mx-wrap" aria-labelledby="wg-h">
      <div className="ed-head">
        <h2 id="wg-h">One change, from request to merge</h2>
        <p>What fails goes back for a fix before the change reaches you.</p>
      </div>
      <div className="wg" ref={root} data-run={run.beat !== null ? "" : undefined} data-rail={run.rail ?? undefined}>
        <div className="wg-bar">
          <p className="wg-tag">Fictional billing change{run.mode === "standard" && " · Design review and Second opinion enabled"}</p>
          <RunControls run={run} />
        </div>
        <ol className="wg-flow" aria-label="The steps of one change, in order">
          {COLUMNS.map((ids, i) => <FlowColumn key={ids[0]} ids={ids} at={i} run={run} />)}
          <li className="wg-rail" aria-hidden="true">
            <i className="wg-rail-h" />
            <i className="wg-rail-a"><b>fix</b></i>
            <i className="wg-rail-b"><b>a point fails</b></i>
            <i className="wg-rail-c"><b>a check fails</b></i>
          </li>
        </ol>
        <p className="wg-sr">A point that fails in a review, or a failing check on the pull request, goes back to Implement for a fix and is checked again.</p>
        <NowLine line={run.line} />
      </div>
      <div className="ed-outcome"><p>You get the change back with the evidence for each point.</p><div><a className="ed-link" href="/docs/steps/verify">How Verify works</a></div></div>
    </section>
  );
}
