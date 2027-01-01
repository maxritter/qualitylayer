import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { useTheme } from "@/hooks/useTheme";
import { ImageDialog, Inline, type Shot } from "./Shots";

const CHECKS: Shot = { id: "code-health", phone: null, size: [1484, 738], title: "Checks", alt: "The checks of the example billing change: project checks, security scans, security review and independent review passed, and the second opinion had 4 findings, 3 of them taken" };

/** A second model's review, shown where its result stands: as a line in the change's own list of checks. */
export default function SecondOpinion() {
  const { theme } = useTheme();
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  return (
    <section id="skills" data-screen-label="Skills" className="mx-wrap mx-sec sk-opinion" aria-labelledby="skills-h">
      <div>
        <h2 id="skills-h" className="mx-h2">Independent review across models</h2>
        <p className="mx-lead">Turn on a second opinion, and another model reviews the change before you approve it. Its findings stand with the other checks.</p>
        <a className="ed-link" href="/docs/reference/settings#second-opinion">How a second opinion works<ArrowRight size={16} aria-hidden="true" /></a>
      </div>
      <div className="sk-checks" data-who="check"><Inline shot={CHECKS} theme={theme} onOpen={(_shot, el) => setOpener(el)} /></div>
      {opener ? <ImageDialog shot={CHECKS} theme={theme} opener={opener} onClose={() => setOpener(null)} /> : null}
    </section>
  );
}
