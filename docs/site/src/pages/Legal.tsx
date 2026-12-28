import { Link, useLocation } from "react-router-dom";
import Page from "@/components/Page";
import SEO from "@/components/SEO";
import { PRIVACY_UPDATED, SELLER, TERMS_UPDATED } from "@/lib/legal";
import { INDIVIDUAL, TRIAL_DAYS } from "@/lib/pricing";
import { CONTACT_EMAIL, LICENSE_URL } from "@/lib/product";
import "@/styles/legal.css";

const Mail = () => <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;
const Updated = ({ date }: { date: { iso: string; label: string } }) => (
  <p className="lg-stamp">
    Last updated <time dateTime={date.iso}>{date.label}</time>
  </p>
);
function Imprint() {
  return (
    <>
      <h1>Imprint</h1>
      <p className="lg-stamp">Impressum · information according to § 5 DDG</p>
      <address>
        {SELLER.name}
        <br />
        QualityLayer
        <br />
        {SELLER.street}
        <br />
        {SELLER.city}
        <br />
        {SELLER.country}
      </address>
      <h2>Contact</h2>
      <p>E-mail: <Mail /></p>
      <h2>VAT ID</h2>
      <p>VAT identification number according to § 27a UStG: {SELLER.vatId}</p>
      <h2>Responsible for content</h2>
      <p>Responsible for journalistic and editorial content, including the blog, according to § 18 (2) MStV: {SELLER.name}, address as above.</p>
      <h2>Consumer dispute resolution</h2>
      <p>We are neither willing nor obliged to take part in dispute resolution proceedings before a consumer arbitration board.</p>
    </>
  );
}

function Privacy() {
  return (
    <>
      <h1>Privacy policy</h1>
      <Updated date={PRIVACY_UPDATED} />
      <p className="lg-lead">
        QualityLayer runs on machines you control: tasks, Chats, artifacts, memories and terminal history stay there until you share them. Your chosen coding agent may send context to its provider under your account and settings. We process licence checks, trials, billing and updates as described here. The App sends no usage events.
      </p>

      <h2>Who is responsible</h2>
      <p>
        {SELLER.name}, {SELLER.street}, {SELLER.city}, {SELLER.country}, <Mail />. More in the <Link to="/imprint">imprint</Link>.
      </p>

      <h2>Visiting this website</h2>
      <p>
        Vercel Inc. (USA) serves the website, the docs and the install script as static files through its global network. Each request carries your IP address, the page, the time and your browser. Vercel keeps these logs briefly to deliver and protect the service (Art. 6 (1) (f) GDPR).
      </p>
      <p>
        Vercel Web Analytics counts page views on the website and in the docs, and Vercel Speed Insights measures how fast website pages load. Both work without cookies and without identifying you (Art. 6 (1) (f)).
      </p>
      <p>
        Films and some images load from our media host on Cloudflare, Inc. (USA), which also keeps short request logs (Art. 6 (1) (f)).
      </p>

      <h2>Cookies and browser storage</h2>
      <p>
        We set one cookie, and only when you sign in to <Link to="/billing">Billing</Link>: it keeps you signed in for 1 hour (§ 25 (2) No. 2 TDDDG). Your theme choice and demo progress stay in your browser's storage and never reach us (§ 25 (2) No. 2 TDDDG). There are no tracking or advertising cookies.
      </p>

      <h2>Updates and downloads</h2>
      <p>
        The App looks for new versions on qualitylayer.dev and the CLI on GitHub; downloads come from GitHub Releases. These requests carry your IP address and ordinary request data, such as the time and the program making the request. GitHub, Inc. (USA) handles those it receives as its own controller under its privacy statement.
      </p>
      <p>
        Setup downloads the scanner tools from GitHub Releases; a scan does not download them. To find known vulnerable dependencies, OSV-Scanner checks the names and versions of changed packages in a lockfile against Google's osv.dev by default. No source code is sent. Google LLC (USA) handles these lookups under its own terms. You can switch to a local copy of the advisory database in Settings › General › Security data › Dependency advisories; scans then send no package names. The local copy is downloaded from Google's servers and refreshed from there.
      </p>

      <h2>Licence check and trial</h2>
      <p>
        The App checks your licence once a day. It sends your licence key, the activation and a code for this computer to our service on Vercel, which asks Polar (Art. 6 (1) (b) GDPR). When you activate a computer, the App sends Polar your licence key, the computer's name, the first characters of that code and the product's name. Polar keeps them with the activation, so that you can recognise the computer in Billing.
      </p>
      <p>
        For the trial we keep a one-way keyed hash of the computer's code and the trial's dates, to allow one trial per computer (Art. 6 (1) (f)). Version 16 allows one new trial, so a second hash is kept for it. Upstash, Inc. stores these records in Frankfurt. They have no automatic expiry, because the computer could otherwise start another trial.
      </p>
      <p>
        Pilot Shell 11 asks Polar directly instead: it sends your licence key, the activation and the first characters of a code for this computer. A key bought at Gumroad is checked with Gumroad, Inc. (USA). Its trial has a service of its own at pilot-shell.com, hosted on Vercel, which receives the whole code when the trial starts (Art. 6 (1) (b)).
      </p>
      <p>
        To stop abuse, our service counts requests by IP address, licence key or e-mail address, the last two only as a hash. Upstash keeps these counters for at most a day (Art. 6 (1) (f)).
      </p>

      <h2>Buying and billing</h2>
      <p>
        Polar Software, Inc. (USA) sells QualityLayer as merchant of record. It processes your payment, invoices and taxes as its own controller, under its own privacy policy. When you start a checkout, our service passes your IP address to Polar so that it can choose the currency (Art. 6 (1) (b)). We see your e-mail address, what you bought, your invoices and, for Business, the addresses that hold a seat.
      </p>
      <p>
        To sign you in to Billing, we send a one-time code to your address through Resend, Inc. (USA). The code is valid for 10 minutes, and Upstash keeps your sign-in for up to 1 hour (Art. 6 (1) (b)). If you cancel a subscription and tell us why, Upstash keeps that answer for 40 days (Art. 6 (1) (f)).
      </p>
      <p>
        We keep our own accounting records as the law requires: accounting vouchers for 8 years and business letters and e-mails for 6 years (§ 147 AO, Art. 6 (1) (c)).
      </p>

      <h2>Shared links</h2>
      <p>
        When you share a page as a link, QualityLayer uploads that page to ShipStatic (Enhanced SRL, Romania), which stores and serves it and records your IP address. ShipStatic can read it, also with a password. ShipStatic says that providers it uses, such as Cloudflare, operate outside the EEA under Standard Contractual Clauses. It is deleted when the link ends, unless you keep it there. Nothing is uploaded until you create a link. If you add your own ShipStatic key, it stays on your computer. QualityLayer sends it only to ShipStatic, to create, list and delete links in your account.
      </p>

      <h2>Reports, wishes and questions</h2>
      <p>
        Open issue in the App opens a prefilled GitHub issue in your browser. QualityLayer sends nothing itself. When you open the link, your browser hands the prefilled text to GitHub: your title and description, the App, operating system, CLI and agent versions, the page you were on and the number of recent errors. You see everything before you post it, and GitHub publishes it under its own terms and privacy statement. We read and answer issues in our repository to fix bugs and improve QualityLayer (Art. 6 (1) (f)), without a promise to deliver.
      </p>

      <h2>E-mail</h2>
      <p>
        If you write to us, we use your message to answer it (Art. 6 (1) (b) or (f)). Our mailbox runs on Google Workspace by Google Ireland Ltd., which processes it for us under a data processing agreement. We keep business letters and e-mails for 6 years (§ 147 AO, Art. 6 (1) (c)); other messages as long as the conversation needs them.
      </p>

      <h2>Services for older versions</h2>
      <p>Version 16 does not use these services. We keep them for people who still run an older version, and for the newsletter.</p>
      <ul>
        <li>
          <strong>Teams.</strong> Tasks, plans, comments and files shared in a team are encrypted on your computer, so we store only ciphertext. To route them we also store the members' names and e-mail addresses, task names and steps, who asked whom, who read which version and each computer's public key (Art. 6 (1) (b)). The database is at Neon in Frankfurt, the encrypted files are at Cloudflare R2 in the EU. They have no automatic expiry; write to us and we delete them.
        </li>
        <li>
          <strong>Old share links.</strong> A link's content is encrypted with a key that never reaches us. Links and the comments on them end after 14 days.
        </li>
        <li>
          <strong>Notifications.</strong> Slack and e-mail notifications are no longer sent. Records of earlier connections and messages can remain in the database; write to us and we delete them.
        </li>
        <li>
          <strong>Reports.</strong> A report sent from an older App becomes a GitHub issue: a public one without your name and address, or one in our own private repository with them. We get a copy by e-mail through Resend, with your contact details when we know them. Screenshots are at Cloudflare R2: links to private ones end after 90 days, published ones stay until you ask us to remove them (Art. 6 (1) (f)).
        </li>
        <li id="newsletter">
          <strong>Newsletter.</strong> If you confirmed a subscription, Resend keeps your address, the consent you gave and its dates (Art. 6 (1) (a)). Every e-mail has an unsubscribe link. Your address then stays marked as unsubscribed, with the record of your consent, so that you get nothing more; write to us and we delete it.
        </li>
      </ul>

      <h2>Recipients outside the EU</h2>
      <p>
        Vercel, Cloudflare, GitHub, Google, Resend, Upstash, Neon and Polar may process data in the USA. Transfers rely on the EU–US Data Privacy Framework where the provider is certified, and otherwise on the EU Standard Contractual Clauses. Vercel, Cloudflare, Google Workspace, Resend, Upstash and Neon process data for us under their data processing agreements. Polar, GitHub and Google's osv.dev act as their own controllers.
      </p>

      <h2>Your rights</h2>
      <p>
        You can ask for access, correction, deletion, restriction and a copy of your data, and object to processing based on our legitimate interest (Art. 15–21 GDPR). Write to <Mail />. You can also complain to a supervisory authority, for example the Bayerisches Landesamt für Datenschutzaufsicht, Promenade 18, 91522 Ansbach.
      </p>
      <p>We make no automated decisions about you and build no profiles. We update this page when the service changes; the date at the top says when.</p>
    </>
  );
}

function Terms() {
  return (
    <>
      <h1>Terms of service</h1>
      <Updated date={TERMS_UPDATED} />

      <h2>1. Who and what</h2>
      <p>
        These terms cover qualitylayer.dev, the QualityLayer App and CLI, and the licence, trial and billing services described here, offered by {SELLER.name} (see the <Link to="/imprint">imprint</Link>). The <a href={LICENSE_URL}>QualityLayer licence</a> says what you may do with the software and its source. The <code>factory/</code> folder is licensed under the Apache License 2.0. These terms do not narrow rights already granted under an earlier licence or a separately agreed contract. Individual agreements and mandatory law prevail.
      </p>

      <h2>2. Trial</h2>
      <p>You can try every feature for {TRIAL_DAYS} days without paying, once per computer. With version 16, every computer can start one new trial. The trial ends by itself.</p>

      <h2>3. Buying</h2>
      <p>Polar Software, Inc. sells QualityLayer as merchant of record. Polar's terms apply to payment, invoices, taxes and renewals. The checkout shows the final price, the currency and the tax before you buy.</p>

      <h2>4. Individual licence</h2>
      <p>You buy the Individual licence once. It is for one person, for any work, on up to {INDIVIDUAL.computers} computers.</p>
      <p>It includes {INDIVIDUAL.updateMonths} months of updates from the day you buy it. Every version from version 16 on that is released in that time is yours to use without a limit in time, also after the updates end. Versions released later are not included.</p>
      <p>You can buy another year of updates whenever you like. It starts when the current one ends or, if it has already ended, on the day you buy it. It never renews by itself.</p>
      <p>Your coding agents and other services change over time. We do not promise that an older version works with a newer version of them.</p>

      <h2>5. No refunds</h2>
      <p>The trial is there so that you can decide before you buy. We offer no refunds beyond it. A consumer's statutory rights, including a right of withdrawal where one applies, are unaffected.</p>

      <h2>6. Subscriptions</h2>
      <p>
        A Business subscription is paid per seat and renews every month or year until you cancel it. You can cancel at any time in <Link to="/billing">Billing</Link>; it ends with the paid period. It includes updates while it is active, one invoice for all seats, moving a seat to another person, and priority support. Priority means earlier attention, without a promised answer time or delivery.
      </p>
      <p>Subscriptions bought earlier, including Pilot Shell and QualityLayer Individual, keep their price, access and terms.</p>

      <h2>7. The software and the services</h2>
      <p>The App and the CLI run on your own machines. Your coding agent uses its own provider and account and is not part of the price. The licence, trial, billing and update services can be interrupted by maintenance or faults. An activated Individual licence keeps working without them; a subscription works for up to 7 days after its last licence check.</p>

      <h2>8. Your part</h2>
      <ul>
        <li>Keep your licence key private, and give each seat to one person.</li>
        <li>Send only content you may disclose, and use the product and services lawfully.</li>
        <li>Do not attack or overload the services or bypass the licence check. Mandatory legal rights remain unaffected.</li>
      </ul>
      <p>What you create with QualityLayer is yours.</p>

      <h2>9. Liability</h2>
      <p>
        We are liable without limit for intent and gross negligence, for injury to life, body or health, under the Product Liability Act and under any guarantee we give. For slight negligence we are liable only when we breach an obligation that makes the contract possible and on which you may rely, and only for the damage that was typical and foreseeable when the contract was made. Otherwise we are not liable for slight negligence.
      </p>

      <h2>10. Changes to these terms</h2>
      <p>We notify you of proposed changes to a running contract at least 30 days in advance. They take effect only as far as they are validly agreed. A change does not remove a right you already have, including the right to use the versions your Individual licence covers.</p>

      <h2>11. Law and courts</h2>
      <p>
        German law applies, without the UN Convention on Contracts for the International Sale of Goods. Consumers in the EU keep the protection of their own country's mandatory law. If you are a merchant, a legal entity under public law, or have no general place of jurisdiction in Germany, the courts at our place of business decide disputes.
      </p>
    </>
  );
}

const PAGES = { "/imprint": Imprint, "/privacy": Privacy, "/terms": Terms } as const;

/** The imprint, privacy policy and terms: one reading column each, chosen by the path. */
export default function Legal() {
  const { pathname } = useLocation();
  const Body = PAGES[pathname as keyof typeof PAGES] ?? Imprint;
  return (
    <>
      <SEO />
      <Page className="lg-page">
        <article className="w7-wrap lg-article">
          <Body />
        </article>
      </Page>
    </>
  );
}
