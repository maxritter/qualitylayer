import { useState } from "react";
import { Link } from "react-router-dom";
import { Play } from "lucide-react";
import Page from "@/components/Page";
import SEO from "@/components/SEO";
import { SITE_URL } from "@/lib/product";
import { FILMS } from "@/lib/films";
import { DEEP_DIVE_STRUCTURED_DATA } from "@/lib/seo";
import { DEEP_DIVE_MINUTES, DEEP_DIVE_OUTLINE, DEEP_DIVE_POSTER, DEEP_DIVE_SPEAKER, DEEP_DIVE_TITLE } from "@/lib/deep-dive";
import "@/styles/deep-dive.css";

/** The film: its title card with a play button, and the video only once someone asks for it, so the page loads nothing heavy. */
function Film() {
  const [playing, setPlaying] = useState(false);
  const label = `Play ${DEEP_DIVE_TITLE}, ${DEEP_DIVE_MINUTES} minutes`;
  return (
    <div className="dd-card">
      {playing ? (
        <video className="dd-poster" src={FILMS.inside.src} poster={DEEP_DIVE_POSTER} width={1280} height={720} controls autoPlay playsInline aria-label={label} />
      ) : (
        <button type="button" className="dd-trailer" onClick={() => setPlaying(true)} aria-label={label}>
          <img className="dd-poster" src={DEEP_DIVE_POSTER} width={1280} height={720} alt="" />
          <span className="dd-play" aria-hidden="true"><Play size={22} fill="currentColor" /></span>
          <span className="dd-play-label" aria-hidden="true">{DEEP_DIVE_MINUTES} min</span>
        </button>
      )}
      <div className="dd-body">
        <p className="dd-small">Want to try it while you watch? <Link to="/download">Download QualityLayer</Link></p>
      </div>
    </div>
  );
}

const DeepDive = () => (
  <>
    <SEO structuredData={DEEP_DIVE_STRUCTURED_DATA} ogImage={`${SITE_URL}/inside/inside-qualitylayer-share.jpg`} ogImageHeight={675} ogImageAlt={`${DEEP_DIVE_TITLE}: an AI software factory with humans in the loop, with ${DEEP_DIVE_SPEAKER}.`} />
    <Page>
      <section className="w7-sec w7-nf dd-sec" aria-labelledby="dd-h">
        <div className="w7-wrap dd-grid">
          <header className="dd-head">
            <p className="dd-eyebrow">Deep dive · {DEEP_DIVE_MINUTES} min · {DEEP_DIVE_SPEAKER}</p>
            <h1 id="dd-h" className="w7-h2">{DEEP_DIVE_TITLE}</h1>
            <p className="w7-lead">Build software with coding agents, and still decide what ships.</p>
          </header>
          <Film />
          <div className="dd-more">
            <h2>What's inside</h2>
            <ol className="dd-steps">
              {DEEP_DIVE_OUTLINE.map((step, index) => <li key={step.title}><span className="dd-num" aria-hidden="true">{index + 1}</span><b>{step.title}</b><span>{step.line}</span></li>)}
            </ol>
          </div>
        </div>
      </section>
    </Page>
  </>
);

export default DeepDive;
