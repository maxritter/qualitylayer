import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeftRight, Boxes, BriefcaseBusiness, Building2, Check, Download, Infinity as Keeps, LifeBuoy, type LucideIcon, Minus, MonitorSmartphone, Plus, ReceiptText, RefreshCw, User } from "lucide-react";
import Page from "@/components/Page";
import Questions from "@/components/Questions";
import SEO from "@/components/SEO";
import { Button } from "@/components/ui/button";
import { useCheckout } from "@/hooks/useCheckout";
import { PRICING_FAQS } from "@/lib/content";
import { BUSINESS, formatPrice, INDIVIDUAL, TRIAL_DAYS } from "@/lib/pricing";
import { faqStructuredData, SOFTWARE_APPLICATION } from "@/lib/structured-data";
import "@/styles/pricing.css";

/** The most seats one checkout takes; more is a message to us. */
const MAX_SEATS = 1000;
const STRUCTURED_DATA = [SOFTWARE_APPLICATION, faqStructuredData(PRICING_FAQS)];

const Line = ({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) => (
  <li><Icon size={17} aria-hidden="true" /><span>{children}</span></li>
);

const OPENING = "Opening the checkout…";
const CheckoutError = ({ text }: { text: string }) => text ? <p className="pc-error" role="alert">{text}</p> : null;

function Individual() {
  const { opening, error, buy } = useCheckout();
  return (
    <article className="pc-card pc-main" id="individual" aria-labelledby="individual-h">
      <header><User size={20} aria-hidden="true" /><h2 id="individual-h">Individual</h2><span>For one person</span></header>
      <p className="pc-price"><b>{formatPrice(INDIVIDUAL.once)}</b><span>once</span></p>
      <p className="pc-sub">With a year of updates. No subscription.</p>
      <Button type="button" size="xl" className="pc-buy" disabled={opening !== null} onClick={() => void buy("once")}>{opening ? OPENING : `Buy for ${formatPrice(INDIVIDUAL.once)}`}</Button>
      <CheckoutError text={error} />
      <ul>
        <Line icon={Boxes}>Every feature, unlimited tasks and repositories</Line>
        <Line icon={Keeps}>Your version keeps working after the year</Line>
        <Line icon={BriefcaseBusiness}>For any work, paid or private</Line>
        <Line icon={MonitorSmartphone}>On up to {INDIVIDUAL.computers} of your computers</Line>
      </ul>
    </article>
  );
}

function Business() {
  const [yearly, setYearly] = useState(false);
  const [seats, setSeats] = useState(3);
  const { opening, error, buy } = useCheckout();
  const seat = yearly ? BUSINESS.yearly / 12 : BUSINESS.monthly;
  const total = yearly ? `${formatPrice(seats * BUSINESS.yearly)} a year` : `${formatPrice(seats * BUSINESS.monthly)} a month`;
  return (
    <article className="pc-card" id="business" aria-labelledby="business-h">
      <header><Building2 size={20} aria-hidden="true" /><h2 id="business-h">Business</h2><span>When your company pays</span></header>
      <p className="pc-price"><b>{formatPrice(seat)}</b><span>per seat a month</span></p>
      <div className="pc-set">
        <div className="pc-seg" role="group" aria-label="Billing">
          <button type="button" aria-pressed={!yearly} onClick={() => setYearly(false)}>Monthly</button>
          <button type="button" aria-pressed={yearly} onClick={() => setYearly(true)}>Yearly <em>−20 %</em></button>
        </div>
        <div className="pc-seats" role="group" aria-label="Seats">
          <button type="button" aria-label="One seat fewer" disabled={seats === 1} onClick={() => setSeats(seats - 1)}><Minus size={16} aria-hidden="true" /></button>
          <output aria-live="polite">{seats} {seats === 1 ? "seat" : "seats"}</output>
          <button type="button" aria-label="One seat more" disabled={seats === MAX_SEATS} onClick={() => setSeats(seats + 1)}><Plus size={16} aria-hidden="true" /></button>
        </div>
      </div>
      <Button type="button" size="xl" variant="outline" className="pc-buy" disabled={opening !== null} onClick={() => void buy(yearly ? "team-yearly" : "team-monthly", seats)}>
        {opening ? OPENING : `Subscribe for ${total}`}
      </Button>
      <CheckoutError text={error} />
      <ul>
        <Line icon={Boxes}>Every feature, on up to {INDIVIDUAL.computers} computers per seat</Line>
        <Line icon={RefreshCw}>Updates for as long as you subscribe</Line>
        <Line icon={ReceiptText}>One invoice for all seats</Line>
        <Line icon={ArrowLeftRight}>Move a seat to another person</Line>
        <Line icon={LifeBuoy}>Priority support</Line>
      </ul>
    </article>
  );
}

/** The one thing that needs explaining about buying once, as a picture. */
function Year() {
  return (
    <section className="w7-sec w7-sunk" id="after-a-year" aria-labelledby="year-h">
      <div className="w7-wrap">
        <h2 className="w7-h2" id="year-h">After a year, you choose</h2>
        <div className="pc-year">
          <div className="pc-start"><b>You buy</b><span>{formatPrice(INDIVIDUAL.once)}</span></div>
          <div className="pc-bar"><b>{INDIVIDUAL.updateMonths} months of updates</b></div>
          <svg className="pc-fork" viewBox="0 0 80 200" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 100 C40 100 40 46 80 46" /><path d="M0 100 C40 100 40 154 80 154" />
          </svg>
          <div className="pc-ways">
            <div><Check size={20} aria-hidden="true" /><p><b>Keep your version</b><span>It keeps working, without new updates.</span></p><strong>{formatPrice(0)}</strong></div>
            <div><RefreshCw size={20} aria-hidden="true" /><p><b>Add a year of updates</b><span>Only if you want it. It never renews by itself.</span></p><strong>{formatPrice(INDIVIDUAL.updates)}</strong></div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default function Pricing() {
  return (
    <>
      <SEO structuredData={STRUCTURED_DATA} />
      <Page className="page-pricing">
        <section className="pc-top" id="plans" aria-labelledby="pc-h">
          <div className="w7-wrap">
            <div className="pc-head">
              <div>
                <h1 className="w7-h2" id="pc-h">Buy it once. Keep it.</h1>
                <p className="w7-lead">Try everything for {TRIAL_DAYS} days first. You need no card.</p>
              </div>
              <Button asChild size="xl" variant="outline"><Link to="/download"><Download aria-hidden="true" />Start the trial</Link></Button>
            </div>
            <div className="pc-cards"><Individual /><Business /></div>
            <div className="pc-notes">
              <p>Already subscribed? Your price and access stay as they are. <Link to="/billing">Manage billing</Link></p>
              <p>In US dollars, Individual costs ${INDIVIDUAL.once} and another year of updates ${INDIVIDUAL.updates}. Business is billed in euros. Tax is included or added at checkout, depending on your country.</p>
            </div>
          </div>
        </section>
        <Year />
        <Questions faqs={PRICING_FAQS} id="pricing-faq" />
      </Page>
    </>
  );
}
