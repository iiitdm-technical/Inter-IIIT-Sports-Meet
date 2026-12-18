"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { usePathname } from "next/navigation";
import useModalFocus from "@/components/useModalFocus";

// Opening Ceremony: 19 December 2026, 5 PM, Indian time. Shown until that day ends.
const SHOW_UNTIL = Date.parse("2026-12-19T23:59:59+05:30");
const SEEN_KEY = "agenda-popup-2026-12-19";
const AGENDA_SRC = "/assets/docs/opening-ceremony-agenda.jpg";

/** A once-per-visit Opening Ceremony agenda announcement; kept off the admin and login desks. */
export default function AgendaPopup() {
  const pathname = usePathname() || "/";
  const hidden = pathname.startsWith("/admin") || pathname.startsWith("/login");
  const [open, setOpen] = useState(false);
  const close = () => {
    setOpen(false);
    try { sessionStorage.setItem(SEEN_KEY, "1"); } catch {}
  };
  const panelRef = useModalFocus(open && !hidden, close);

  useEffect(() => {
    if (hidden || Date.now() > SHOW_UNTIL) return;
    try { if (sessionStorage.getItem(SEEN_KEY)) return; } catch {}
    const timer = setTimeout(() => setOpen(true), 600);
    return () => clearTimeout(timer);
  }, [hidden]);

  if (!open || hidden) return null;
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 p-3 sm:p-4" onClick={close}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="agenda-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[94vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-paper shadow-2xl outline-none"
      >
        <div className="h-1.5 shrink-0 bg-brand-highlight" />
        <div className="flex shrink-0 items-start justify-between gap-3 px-5 pb-3 pt-4">
          <div>
            <p className="font-display text-sm font-bold uppercase tracking-[0.16em] text-gold-text">Announcement</p>
            <h2 id="agenda-title" className="mt-1 font-display text-2xl font-extrabold uppercase leading-none text-ink">
              Opening Ceremony · 19 Dec, 5 PM
            </h2>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-2xl leading-none text-ink-muted hover:bg-ivory-dark hover:text-ink"
          >
            ×
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5">
          <a href={AGENDA_SRC} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-lg border border-line">
            <Image
              src={AGENDA_SRC}
              alt="Opening Ceremony programme agenda, 19 December 2026, 5:00 PM onwards at the Running Track, IIITDM Kancheepuram."
              width={1055}
              height={1491}
              sizes="(min-width: 640px) 32rem, 100vw"
              className="h-auto w-full"
              priority
            />
          </a>
        </div>
        <div className="flex shrink-0 flex-col gap-2 px-5 pb-5 pt-3 sm:flex-row">
          <a href={AGENDA_SRC} target="_blank" rel="noopener noreferrer" className="btn btn-primary flex-1 justify-center" data-autofocus>
            View full size
          </a>
          <button type="button" onClick={close} className="btn flex-1 justify-center border border-line bg-transparent text-ink">
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
