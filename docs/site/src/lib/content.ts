import { formatPrice, INDIVIDUAL, TRIAL_DAYS } from "./pricing";

export type Faq = { question: string; answer: string };
const faq = (question: string, answer: string): Faq => ({ question, answer });

export const FAQS: Faq[] = [
  faq("Can I use my existing agents and subscriptions?", "Yes. Use your coding agent's existing login or API key. QualityLayer adds no AI usage bill."),
  faq("How is this different from plan mode?", "Plan mode ends with a plan. QualityLayer also builds it test first, runs your checks, can have another agent review the result, and brings the finished change back for your approval."),
  faq(
    "Where do my code and plans live?",
    "QualityLayer keeps plans as Markdown files in your project and doesn’t host your code or project work. Your coding agent sends context to its provider under your own account and settings.",
  ),
  faq("What about small changes and bugs?", "A small change gets a short Plan, and a bug's Plan starts with a failing test. For free-form work, use Chat and turn it into a task when it needs a plan."),
  faq("Can I work in the App or my own agent?", "Both. Run your agent beside your task in the App or browser, or stay in your own terminal or IDE. We recommend Herdr Desktop: its side panel shows your tasks beside your agent."),
  faq("Can I share a factory with my team in Git?", "Yes. Commit the factory's YAML, and everyone who pulls the repository gets it. Each person keeps their own agent and models."),
  faq(
    "Can I read the source?",
    "Yes. The App, the CLI and the workflows are on GitHub: read them, change your fork and open a pull request. The licence check, the workflow engine, billing and the release build are encrypted. The factories in factory/ are open source under Apache-2.0, and you can use them without a QualityLayer licence.",
  ),
  faq(
    "I use Pilot Shell 11. What happens?",
    "It keeps working, and your subscription and its price stay as they are. The same licence key works in QualityLayer: run pilot update or download it. In Settings › Memory, review and import saved lessons from your Pilot memory folder, SQLite database, backup or exported files.",
  ),
];

export const PRICING_FAQS: Faq[] = [
  faq("What happens after the first year?", `Your version keeps working and you pay nothing. For new versions, buy another year of updates for ${formatPrice(INDIVIDUAL.updates)}, right away or whenever you need it. Agents change quickly, so a new agent version may need a newer QualityLayer.`),
  faq("Does the price include AI usage?", "No. Your coding agents run on your own subscriptions or API accounts. QualityLayer charges only for itself."),
  faq("Can I use Individual at work?", "Yes, for any work, paid or private. The licence belongs to you as a person. When a company buys for its developers, that is Business."),
  faq("How do I use a second computer?", `Enter the same licence key there. It works on up to ${INDIVIDUAL.computers} of your computers, servers included. To free a place, release an old computer in your billing account.`),
  faq("What does the trial include, and what comes after?", `Everything, for ${TRIAL_DAYS} days from your first run, once per computer, without a card. Then nothing is charged, and agent work pauses until you enter a licence key. Your plans and files stay yours.`),
  faq("I already have a subscription. What changes?", "Nothing. Your price and your access stay as they are, updates included, for as long as you keep it."),
];
