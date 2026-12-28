import type { ReactElement } from "react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import type { Faq } from "@/lib/content";

/** The answer with the words that have an address as links. */
function withLinks({ answer, links = {} }: Faq) {
  const words = Object.keys(links);
  if (words.length === 0) return answer;
  return words.reduce<(string | ReactElement)[]>(
    (parts, word) =>
      parts.flatMap((part) => {
        const at = typeof part === "string" ? part.indexOf(word) : -1;
        if (typeof part !== "string" || at < 0) return [part];
        return [part.slice(0, at), <a key={word} href={links[word]}>{word}</a>, part.slice(at + word.length)];
      }),
    [answer],
  );
}

export default function Questions({ faqs, id = "faq", sunk }: { faqs: Faq[]; id?: string; sunk?: boolean }) {
  return (
    <section id={id} className={`w7-sec${sunk ? " w7-sunk" : ""}`} aria-labelledby={`${id}-h`}>
      <div className="w7-wrap w7-faq">
        <h2 className="w7-h2" id={`${id}-h`}>Questions</h2>
        <Accordion type="multiple" className="w7-faql">
          {faqs.map((faq) => (
            <AccordionItem key={faq.question} value={faq.question}>
              <AccordionTrigger>{faq.question}</AccordionTrigger>
              <AccordionContent>
                <p>{withLinks(faq)}</p>
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </section>
  );
}
