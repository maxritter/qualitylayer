import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import Questions from "@/components/Questions";
import { useDownload } from "@/hooks/useDownload";
import { FAQS } from "@/lib/content";
import { BRAND_LINE } from "@/lib/product";
import Intro from "./Intro";
import Editorial from "./Editorial";
import FactoryCodeExplorer from "./FactoryCodeExplorer";
import { FactoryArchitecture } from "./FactoryDiagrams";
import WorkflowGraph from "./WorkflowGraph";

function Install() {
  const download = useDownload();
  return (
    <section id="install" className="mx-sec" aria-labelledby="install-h">
      <div className="mx-wrap">
        <div className="mx-end">
          <div>
            <p className="mx-qbd"><span aria-hidden="true" className="w7-mark" />{BRAND_LINE}</p>
            <h2 id="install-h">Start with your next change</h2>
            <p>Download the App and connect your coding agent.</p>
            <p className="mx-endn">On a server, in WSL or in a container? <Link to="/download">Install the command line</Link></p>
          </div>
          <div className="sx-ctas">
            <Button asChild size="xl">{download.direct ? <a href={download.href}>{download.label}</a> : <Link to={download.href}>{download.label}</Link>}</Button>
          </div>
        </div>
      </div>
    </section>
  );
}

export default function Sections() {
  return (
    <>
      {/* The App first: the three steps, the same change as a graph, the factory behind it, then Also in the App. */}
      <Editorial between={<><WorkflowGraph /><FactoryCodeExplorer /></>} />
      <FactoryArchitecture />
      <Intro />
      <Questions faqs={FAQS} />
      <Install />
    </>
  );
}
