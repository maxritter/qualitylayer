/** Canonical v16 diagrams: Visual C (human-in-the-loop cycle) and tabbed Visual D (system) / Visual A (6-layer stack). */
import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { useTheme } from "@/hooks/useTheme";
import "@/styles/factory-explorer.css";

export function FactoryCycle() {
  const { theme } = useTheme();
  return (
    <section id="factory-cycle" className="ed-section mx-wrap" aria-labelledby="fc-h">
      <div className="ed-head">
        <h2 id="fc-h">Your local software factory</h2>
        <p>Three human approvals keep you in control: approving the Plan, reviewing verified proof, and confirming the pull request.</p>
      </div>
      <figure className="fd-frame" aria-label="Your local software factory cycle">
        <img
          src={`/img/factory-cycle-${theme}.svg`}
          alt="Circular human-in-the-loop cycle: Plan, Implement with zero-token checks and reviews, Verify, and Watch and Remember, with amber touchpoints where you decide."
          width={1040}
          height={560}
          loading="lazy"
          decoding="async"
        />
      </figure>
    </section>
  );
}

type ArchTab = "system" | "stack";

export function FactoryArchitecture() {
  const { theme } = useTheme();
  const [tab, setTab] = useState<ArchTab>("system");

  return (
    <section id="architecture" className="ed-section mx-wrap" aria-labelledby="fa-h">
      <div className="ed-head">
        <h2 id="fa-h">How QualityLayer factories run</h2>
        <p>Work sources feed a zero-token engine on your machine. No hosted runner fee, and every component lives unencrypted in Git.</p>
      </div>
      <div className="fd-tabs" role="tablist" aria-label="Factory architecture views">
        <button
          type="button"
          role="tab"
          id="fa-tab-system"
          className="fd-tab"
          aria-selected={tab === "system"}
          aria-controls="fa-panel"
          onClick={() => setTab("system")}
        >
          How it runs
        </button>
        <button
          type="button"
          role="tab"
          id="fa-tab-stack"
          className="fd-tab"
          aria-selected={tab === "stack"}
          aria-controls="fa-panel"
          onClick={() => setTab("stack")}
        >
          6-layer stack
        </button>
      </div>
      <figure className="fd-frame" id="fa-panel" role="tabpanel" aria-labelledby={tab === "system" ? "fa-tab-system" : "fa-tab-stack"}>
        {tab === "system" ? (
          <img
            src={`/img/factory-system-${theme}.svg`}
            alt="System overview showing work sources, the zero-token engine, Plan, Implement, Checks and Reviews, Verify, and explicit 1-2-3 human handoff."
            width={1120}
            height={620}
            loading="lazy"
            decoding="async"
          />
        ) : (
          <img
            src={`/img/factory-stack-${theme}.svg`}
            alt="Six-layer local-first factory stack from open-source factory YAML and qualitylayer/factory at layer 00 up to triggers and access at layer 05."
            width={1120}
            height={580}
            loading="lazy"
            decoding="async"
          />
        )}
      </figure>
      <div className="ed-outcome">
        <p>Open Factory Spec v0.2.0 and QL Component Protocol v1, unencrypted in qualitylayer/factory/.</p>
        <div><a className="ed-link" href="/docs/factories/components">Browse open components<ArrowRight size={15} aria-hidden="true" /></a></div>
      </div>
    </section>
  );
}
