import { ArrowRight, Download, MonitorPlay, SquarePlay, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Link } from "react-router-dom";
import { useCallback, useRef, useState, type MouseEvent, type RefObject } from "react";
import { HeroShowcase, LIVE_DEMO, type ShowcaseHandle } from "./HeroShowcase";
import { STEP_ICONS } from "@/lib/step-icons";

export { LIVE_DEMO };
import { useDownload } from "@/hooks/useDownload";
import { FILMS } from "@/lib/films";
import { OVERVIEW_VIDEO_URL } from "@/lib/videos";
import { BRAND_LINE, DEEP_DIVE, DESCRIPTION, LEDE_LEAD, LEDE_REST, SLOGAN, STORY_URL } from "@/lib/product";
import { AgentName, HeroGrid, OsMarks } from "./HeroTouches";
import { DEEP_DIVE_MINUTES, DEEP_DIVE_VIDEO_URL } from "@/lib/deep-dive";
import { FIRST_STEP, WORKFLOW_STEPS } from "@/lib/steps";


/** The slogan's two lines, broken after its comma. */
const SLOGAN_LINES = SLOGAN.split(/ (?=with\b)/);

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/**
 * The three steps as the App's step track: three stations on one line, a person mark on the two
 * you approve, and the pull request after them. Beside the showcase they follow it: the playing
 * step is current, the line fills as it plays, and a station plays its step. On a phone (no
 * showcase) each station opens its step in the tour below, as a router link.
 */
function Stations({ active, onPick, line }: { active: number | null; onPick: (step: number, e: MouseEvent) => void; line: RefObject<HTMLOListElement | null> }) {
  return (
    <nav className="mx-line" aria-label="The three steps">
      <ol className="mx-stations" ref={line} data-hs={active === null ? undefined : ""}>
        {WORKFLOW_STEPS.map(({ id, name, line, who, approve }, i) => {
          const Glyph = STEP_ICONS[id];
          return (
            <li key={id}>
              <Link className="mx-station" data-who={who} to={`#${id}`} aria-current={active === i ? "step" : undefined} onClick={(e) => onPick(i, e)}>
                <span className="mx-station-tile" aria-hidden="true"><Glyph size={30} strokeWidth={1.6} />{approve ? <i className="mx-station-you"><UserRound size={13} strokeWidth={2.2} /></i> : null}</span>
                <span className="mx-station-text">
                  <span className="mx-station-name"><span className="mx-station-n" aria-hidden="true">{i + 1}</span>{name}</span>
                  <span className="mx-station-line">{line}</span>
                  {approve ? <span className="mx-station-gate">You approve</span> : <span className="mx-station-gate" data-agents="">Runs on its own</span>}
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
      <div className="mx-line-cap">
        <p>After you approve the change, one button opens the pull request, if you want one.</p>
        <Link className="mx-line-link" to={`#${FIRST_STEP}`}>See each step in the App<ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
    </nav>
  );
}

/** The slogan, its human word and its unbroken phrase marked. */
function SloganPart({ text }: { text: string }) {
  if (text === "you") return <span className="sx-human">{text}</span>;
  if (text.endsWith("code,")) return <span className="sx-keep">{text}</span>;
  return text;
}

function DownloadLink() {
  const download = useDownload();
  const face = <><Download size={18} aria-hidden="true" />{download.label}</>;
  return (
    <Button asChild size="xl">{download.direct ? <a href={download.href}>{face}</a> : <Link to={download.href}>{face}</Link>}</Button>
  );
}

/** Opens on the brand line, the slogan and its working action (the visitor's own download and the film on YouTube), beside the App playing the three steps. */
const Hero = () => {
  const showcase = useRef<ShowcaseHandle>(null);
  const line = useRef<HTMLOListElement>(null);
  const [step, setStep] = useState<number | null>(null);
  const pick = useCallback((i: number, e: MouseEvent) => { if (showcase.current?.seek(i)) e.preventDefault(); }, []);
  return (
    <section className="sx-hero" id="top" aria-labelledby="hero-h">
      <HeroGrid />
      <div className="sx-hero-row">
        <div className="sx-hero-copy">
          <div className="ql-news-row">
            <a className="mx-chip ql-news" href={STORY_URL}>
              <b>Version 16 is out</b>
              <span>11 open-source factories<ArrowRight className="ql-ic" size={16} aria-hidden="true" /></span>
            </a>
          </div>
          <p className="mx-qbd"><span aria-hidden="true" className="w7-mark" />{BRAND_LINE}</p>
          <h1 id="hero-h" className="sx-h1">{SLOGAN_LINES.map((words, line) => <span className="sx-h1-line" key={line}>{line ? " " : null}{words.split(/(factories as code,|\byou\b)/).map((part, i) => <SloganPart text={part} key={i} />)}</span>)}</h1>
          <p className="sx-lede"><span className="sr-only">{DESCRIPTION}</span><span aria-hidden="true"><span className="sx-lead">{LEDE_LEAD}<br /><AgentName />.</span><span className="sx-lede-rest">{LEDE_REST}</span></span></p>
          <div className="sx-ctas">
            <DownloadLink />
            <Button asChild variant="outline" size="xl">
              <a href={OVERVIEW_VIDEO_URL} target="_blank" rel="noopener noreferrer" aria-label={`Watch the film, ${clock(FILMS.overview.duration)}`}>
                <svg className="mx-play" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.53.85l10.4-6.5a1 1 0 0 0 0-1.7L9.53 4.65A1 1 0 0 0 8 5.5z" /></svg>
                Watch the film <span className="mx-dur">{clock(FILMS.overview.duration)}</span>
              </a>
            </Button>
            {DEEP_DIVE_VIDEO_URL ? <Button asChild variant="outline" size="xl"><Link to={DEEP_DIVE.href} aria-label={`${DEEP_DIVE.title}, a ${DEEP_DIVE_MINUTES}-minute deep dive`}><MonitorPlay size={18} aria-hidden="true" />{DEEP_DIVE.label} <span className="mx-dur">{DEEP_DIVE_MINUTES} min</span></Link></Button> : null}
            <Button asChild variant="outline" size="xl"><a href={LIVE_DEMO} aria-label="Try the demo in your browser"><SquarePlay size={18} aria-hidden="true" />Try the demo<ArrowRight size={16} aria-hidden="true" /></a></Button>
          </div>
          <p className="sx-meta"><OsMarks />Runs on your computer · <Link to="/download">macOS, Windows and Linux</Link></p>
        </div>
        <HeroShowcase ref={showcase} line={line} onStep={setStep} />
      </div>
      <Stations active={step} onPick={pick} line={line} />
    </section>
  );
};

export default Hero;
