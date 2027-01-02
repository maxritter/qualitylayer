/** The homepage's App pictures: in the flow of the text, and enlarged in a dialog. */
import { useState, type CSSProperties } from "react";
import { Expand, ExternalLink, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { STEPS } from "@/lib/steps";

/** `phone` names another capture for phones, or null for none; `size` and `phoneSize` are the captures' when they are not a whole window. */
export type Shot = { id: string; title: string; alt: string; phone?: string | null; size?: [width: number, height: number]; phoneSize?: [width: number, height: number] };

const src = (shot: Shot, theme: "light" | "dark") => `/product/${shot.id}-${theme}.webp`;
/** The App's own phone layout, captured at 390 px, so phones get a picture they can read. */
const phoneSrc = (shot: Shot, theme: "light" | "dark") => `/product/${shot.phone ?? shot.id}-phone-${theme}.webp`;
const PHONE = "(max-width: 640px)";
const DESKTOP_HEIGHTS: Record<string, number> = { board: 1752, "plan-screen": 1664, memory: 2264, ...Object.fromEntries(STEPS.map(({ id }) => [id, 1664])), plan: 2024 };

/** The desktop capture, or on a phone the phone capture. In the preview dialog a failure points at its full-size link. */
function Picture({ shot, theme, eager, inDialog }: { shot: Shot; theme: "light" | "dark"; eager?: boolean; inDialog?: boolean }) {
  const [failed, setFailed] = useState(false);
  return (
    <>
    <picture>
      {shot.phone === null ? null : <source media={PHONE} srcSet={phoneSrc(shot, theme)} width={shot.phoneSize?.[0] ?? (shot.id === "plan" ? 680 : 836)} height={shot.phoneSize?.[1] ?? (shot.id === "plan" ? 282 : 1456)} />}
      <img src={src(shot, theme)} alt={shot.alt} width={shot.size?.[0] ?? 2664} height={shot.size?.[1] ?? DESKTOP_HEIGHTS[shot.id] ?? 1496} loading={eager || inDialog ? undefined : "lazy"} decoding="async" onError={() => setFailed(true)} onLoad={() => setFailed(false)} />
    </picture>
    {failed ? <span className="ed-image-error">{shot.title} image unavailable. {inDialog ? "Use Full size to retry." : "Open the preview to retry."}</span> : null}
    </>
  );
}

export function ImageDialog({ shot, theme, onClose, opener }: { shot: Shot; theme: "light" | "dark"; onClose: () => void; opener: HTMLElement | null }) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent aria-modal="true" className="ed-image-dialog" showCloseButton={false} onCloseAutoFocus={(event) => { event.preventDefault(); opener?.focus(); }}>
        {/* Both actions sit in the header, so on a phone neither waits below the picture. */}
        <div className="ed-dialog-header">
          <DialogTitle>{shot.title}</DialogTitle>
          <Button asChild variant="outline" size="xl"><a href={src(shot, theme)} target="_blank" rel="noopener noreferrer" aria-label="Open the full-size image"><ExternalLink size={16} aria-hidden="true" />Full size</a></Button>
          <DialogClose asChild><Button type="button" variant="outline" size="xl" aria-label="Close preview"><X size={18} aria-hidden="true" />Close</Button></DialogClose>
        </div>
        <Picture shot={shot} theme={theme} inDialog />
        <DialogDescription>{shot.id === "memory" ? "Illustrative projects in the Memory settings." : "Example task in the QualityLayer App."}</DialogDescription>
      </DialogContent>
    </Dialog>
  );
}

/** A screenshot in the flow of the text: tap or click to enlarge it. */
export function Inline({ shot, theme, eager, onOpen, style }: { shot: Shot; theme: "light" | "dark"; eager?: boolean; onOpen: (shot: Shot, el: HTMLElement) => void; style?: CSSProperties }) {
  return (
    <button type="button" className="ed-frame ed-inline" style={style} aria-label={`Enlarge ${shot.title}`} onClick={(event) => onOpen(shot, event.currentTarget)}>
      <Picture shot={shot} theme={theme} eager={eager} />
      <span className="ed-enlarge"><Expand size={14} aria-hidden="true" />Enlarge</span>
    </button>
  );
}
