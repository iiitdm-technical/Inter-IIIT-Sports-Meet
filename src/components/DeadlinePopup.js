"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import useModalFocus from "@/components/useModalFocus";

// Contingent lists are due by the end of 30 November 2026, Indian time; payment may follow later.
const DEADLINE = Date.parse("2026-11-30T23:59:59+05:30");
const SEEN_KEY = "deadline-popup-2026-11-30";

function dayWord(now) {
  const ist = (t) => new Date(t + 5.5 * 3600_000).toISOString().slice(0, 10);
  const today = ist(now);
  const last = ist(DEADLINE);
  if (today === last) return "today";
  if (ist(now + 86_400_000) === last) return "tomorrow";
  return "on 30 November";
}

/** A once-per-visit reminder of the contingent list deadline; gone once it passes. */
export default function DeadlinePopup() {
  const [open, setOpen] = useState(false);
  const [when, setWhen] = useState("");
  const close = () => {
    setOpen(false);
    try { sessionStorage.setItem(SEEN_KEY, "1"); } catch {}
  };
  const panelRef = useModalFocus(open, close);

  useEffect(() => {
    const now = Date.now();
    if (now > DEADLINE) return;
    try { if (sessionStorage.getItem(SEEN_KEY)) return; } catch {}
    const timer = setTimeout(() => {
      setWhen(dayWord(now));
      setOpen(true);
    }, 600);
    return () => clearTimeout(timer);
  }, []);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 p-4" onClick={close}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="deadline-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-md overflow-hidden rounded-2xl bg-paper shadow-2xl outline-none"
      >
        <div className="h-1.5 bg-brand-highlight" />
        <button
          type="button"
          onClick={close}
          aria-label="Close"
          className="absolute right-3 top-4 flex h-9 w-9 items-center justify-center rounded-full text-2xl leading-none text-ink-muted hover:bg-ivory-dark hover:text-ink"
        >
          ×
        </button>
        <div className="px-6 pb-6 pt-5 sm:px-8 sm:pb-8">
          <p className="font-display text-sm font-bold uppercase tracking-[0.16em] text-gold-text">Announcement</p>
          <h2 id="deadline-title" className="mt-2 font-display text-[2.1rem] font-extrabold uppercase leading-[0.95] text-ink">
            Contingent list due {when}
          </h2>
          <p className="mt-4 text-[0.98rem] leading-relaxed text-ink-soft">
            Submitting your contingent list is <strong className="text-ink">mandatory by 30 November 2026</strong>.
            Save your roster by then. Payment can be completed later.
          </p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <Link href="/register" onClick={close} className="btn btn-primary flex-1 justify-center" data-autofocus>
              Submit contingent list
            </Link>
            <button type="button" onClick={close} className="btn flex-1 justify-center border border-line bg-transparent text-ink">
              Later
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
