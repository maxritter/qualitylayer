/** The factory diagrams: the cycle with your decisions, and the tabbed system overview and layers. */
import { useRef, useState, type KeyboardEvent } from "react";
import { ArrowRight } from "lucide-react";
import { useTheme } from "@/hooks/useTheme";
import { listTarget } from "@/lib/list-keys";
import { LocalChain } from "./Intro";
import "@/styles/factory-explorer.css";

export function FactoryCycle() {
  const { theme } = useTheme();
  return (
    <section id="factory-cycle" className="ed-section mx-wrap" aria-labelledby="fc-h">
      <div className="ed-head">
        <h2 id="fc-h">Your local software factory</h2>
        <p>A factory defines the steps, the checks and where it stops for you. Every stop is one page to read. Standard needs no YAML.</p>
      </div>
      <figure className="fd-frame" aria-label="Your local software factory cycle">
        <img
          src={`/img/factory-cycle-${theme}.svg`}
          alt="A cycle: a new idea, bug or trigger, then Plan, Implement, Verify, and Watch and remember. Amber marks three decisions: you approve the Plan, you review the change, and you open and merge the pull request."
          width={1120}
          height={560}
          loading="lazy"
          decoding="async"
        />
      </figure>
    </section>
  );
}

type ArchTab = "local" | "system" | "stack";
const ARCH: [ArchTab, string][] = [["local", "On your computer"], ["system", "How a factory runs"], ["stack", "What it is made of"]];

export function FactoryArchitecture() {
  const { theme } = useTheme();
  const [tab, setTab] = useState<ArchTab>("local");
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (event: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const next = listTarget(event.key, i, ARCH.length);
    if (next === undefined) return;
    event.preventDefault();
    setTab(ARCH[next][0]);
    tabs.current[next]?.focus();
  };

  return (
    <section id="architecture" className="ed-section mx-wrap" aria-labelledby="fa-h">
      <div className="ed-head">
        <h2 id="fa-h">Everything runs on your computer</h2>
        <p>QualityLayer runs the factory and stores pages, plans and evidence in your repository. Your agent may send context to its provider.</p>
      </div>
      <div className="fd-tabs" role="tablist" aria-label="Factory architecture views">
        {ARCH.map(([id, label], i) => (
          <button key={id} ref={(el) => { tabs.current[i] = el; }} type="button" role="tab" id={`fa-tab-${id}`} className="fd-tab" aria-selected={tab === id} aria-controls="fa-panel" tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)} onKeyDown={(event) => move(event, i)}>{label}</button>
        ))}
      </div>
      <figure className={tab === "local" ? "fd-plain" : "fd-frame"} id="fa-panel" role="tabpanel" aria-labelledby={`fa-tab-${tab}`}>
        {tab === "local" ? <LocalChain /> : tab === "system" ? (
          <img
            src={`/img/factory-system-${theme}.svg`}
            alt="Work sources feed Plan, Implement, Checks and reviews, and Verify; a failed check goes back as a fix round. Then you approve the change, create the pull request and merge it."
            width={1280}
            height={640}
            loading="lazy"
            decoding="async"
          />
        ) : (
          <img
            src={`/img/factory-stack-${theme}.svg`}
            alt="Six layers, from factories as code at the bottom through memory, your agents, building blocks and your approvals to triggers and access at the top."
            width={1200}
            height={600}
            loading="lazy"
            decoding="async"
          />
        )}
      </figure>
      <div className="ed-outcome">
        <p>The 11 blueprints and their building blocks are open source (Apache-2.0).</p>
        <div><a className="ed-link" href="/docs/factories/components">Browse building blocks<ArrowRight size={15} aria-hidden="true" /></a></div>
      </div>
    </section>
  );
}
