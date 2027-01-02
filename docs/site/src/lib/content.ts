import { formatPrice, INDIVIDUAL, TRIAL_DAYS } from "./pricing";

/** `links`: words of the answer that lead somewhere, each with its address. */
export type Faq = { question: string; answer: string; links?: Readonly<Record<string, string>> };
const faq = (question: string, answer: string, links?: Faq["links"]): Faq => ({ question, answer, links });

export const FAQS: Faq[] = [
  faq("Can I use my existing agents and subscriptions?", "Yes. Use your coding agent's existing login or API key. QualityLayer adds no AI usage bill.", { "coding agent's existing login": "/docs/agents/native" }),
  faq("How is this different from plan mode?", "Plan mode ends with a plan. QualityLayer goes on after you approve it: your agent builds and tests the change, your checks run, and you get a second page with the result and how it was proven."),
  faq(
    "Where do my code and plans live?",
    "QualityLayer keeps pages, plans and evidence as files in your project, and they stay there until you share them. It doesn’t host your code or project work. Your coding agent sends context to its provider under your own account and settings.",
    { "files in your project": "/docs/reference/files" },
  ),
  faq("What about small changes and bugs?", "A small change gets a small page, and your agent reproduces a bug before it plans the fix. For free-form work, use Chat and turn it into a task when it needs a plan.", { Chat: "/docs/chat" }),
  faq("Can I work in the App or my own agent?", "Both. In your own terminal or IDE, each page opens in your browser and you approve in the chat. We recommend Herdr Desktop: its side panel shows your tasks beside your agent.", { "your own terminal or IDE": "/docs/work-in-your-agent", "Herdr Desktop": "https://herdr.dev/" }),
  faq("Can I share a factory with my team in Git?", "Yes. Commit the factory's YAML, and everyone who pulls the repository gets it. Each person keeps their own agent and models.", { "the factory's YAML": "/docs/factories/authoring" }),
  faq(
    "Can I read the source?",
    "Yes. The App, the CLI and the workflows are on GitHub: read them, change your fork and open a pull request. The licence check, the workflow engine, billing and the release build are encrypted. The factories in factory/ are open source under Apache-2.0, and you can use them without a QualityLayer licence.",
    { GitHub: "https://github.com/maxritter/qualitylayer", "factory/": "https://github.com/maxritter/qualitylayer/tree/main/factory" },
  ),
];

export const PRICING_FAQS: Faq[] = [
  faq("What happens after the first year?", `Your version keeps working and you pay nothing. For new versions, buy another year of updates for ${formatPrice(INDIVIDUAL.updates)}, right away or whenever you need it. Agents change quickly, so a new agent version may need a newer QualityLayer.`),
  faq("Does the price include AI usage?", "No. Your coding agents run on your own subscriptions or API accounts. QualityLayer charges only for itself."),
  faq("Can I use Individual at work?", "Yes, for any work, paid or private. The licence belongs to you as a person. When a company buys for its developers, that is Business."),
  faq("How do I use a second computer?", `Enter the same licence key there. It works on up to ${INDIVIDUAL.computers} of your computers, servers included. To free a place, release an old computer in your billing account.`, { "billing account": "/billing" }),
  faq("What does the trial include, and what comes after?", `Everything, for ${TRIAL_DAYS} days from your first run, once per computer, without a card. Then nothing is charged, and agent work pauses until you enter a licence key. Your plans and files stay yours.`),
  faq("I already have a subscription. What changes?", "Nothing. Your price and your access stay as they are, updates included, for as long as you keep it."),
];
