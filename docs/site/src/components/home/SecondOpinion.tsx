import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { useTheme } from "@/hooks/useTheme";
import { AgentLogo } from "./AgentLogo";
import { ImageDialog, Inline, type Shot } from "./Shots";

const REVIEW: Shot = { id: "second-opinion", size: [1448, 796], phoneSize: [836, 1066], title: "Second opinion on the change", alt: "Codex with GPT-6.3 Astra read the payments change and had 4 findings. Three were taken, such as: the key leaves out the currency, so a charge in another currency would count as paid. One was kept as it is, with the reason." };
/** The lines of the demo's ask-bank.ts that answer the first finding, drawn like every other code on this site. */
const FIX: { code: string; added?: string; rest?: string }[] = [
  { code: "function checkSameCharge(found: Charge, { key, amountCents }: Attempt, { currency }: Order): void {" },
  { code: "  if (found.amount === amountCents && ", added: "found.currency === currency", rest: ") return" },
  { code: "  throw new Error(`The bank has key ${key} for ${found.amount} ${found.currency}.`)" },
  { code: "}" },
];

/** A second model's review of the change, and the lines the building agent wrote to answer its first finding. */
export default function SecondOpinion() {
  const { theme } = useTheme();
  const [shown, setShown] = useState<{ shot: Shot; opener: HTMLElement } | null>(null);
  const open = (shot: Shot, opener: HTMLElement) => setShown({ shot, opener });
  return (
    <section id="skills" data-screen-label="Skills" className="mx-wrap mx-sec sk-opinion" aria-labelledby="skills-h">
      <div>
        <h2 id="skills-h" className="mx-h2">Independent review across models</h2>
        <p className="mx-lead">Turn on a second opinion, and another vendor’s model checks the change before you approve it. Codex reviews Claude Code’s work, or the other way round.</p>
        <a className="ed-link" href="/docs/reference/settings#second-opinion">How a second opinion works<ArrowRight size={16} aria-hidden="true" /></a>
      </div>
      <div className="sk-proof">
        <figure>
          <figcaption><AgentLogo agent="codex" /><span><b>Codex</b> reviews what Claude Code built</span></figcaption>
          <Inline shot={REVIEW} theme={theme} onOpen={open} />
        </figure>
        <figure className="sk-fix">
          <figcaption><AgentLogo agent="claude-code" /><span><b>Claude Code</b> fixes the first finding</span></figcaption>
          <div className="sk-code">
            <span className="fx-file">services/payments/src/ask-bank.ts</span>
            <pre>{FIX.map(({ code, added, rest }) => <code key={code}>{code}{added ? <mark>{added}</mark> : null}{rest}</code>)}</pre>
          </div>
        </figure>
      </div>
      {shown ? <ImageDialog shot={shown.shot} theme={theme} opener={shown.opener} onClose={() => setShown(null)} /> : null}
    </section>
  );
}
