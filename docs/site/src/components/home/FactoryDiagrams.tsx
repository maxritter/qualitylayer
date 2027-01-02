/** The tabbed views of a factory: on your computer, how it runs and what it is made of. */
import { useRef, useState, type KeyboardEvent } from "react";
import { ArrowRight } from "lucide-react";
import { useTheme } from "@/hooks/useTheme";
import { listTarget } from "@/lib/list-keys";
import { GITHUB_URL } from "@/lib/product";
import { LocalChain } from "./Intro";
import "@/styles/factory-explorer.css";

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
        <p>The blueprints and their building blocks are open source (Apache-2.0).</p>
        <div><a className="ed-link" href={`${GITHUB_URL}/tree/main/factory`}>Source on GitHub</a><a className="ed-link" href="/docs/factories/components">Browse building blocks<ArrowRight size={15} aria-hidden="true" /></a></div>
      </div>
    </section>
  );
}
