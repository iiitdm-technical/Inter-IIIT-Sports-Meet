'use client';

import { useSyncExternalStore } from 'react';
import { Download, ExternalLink, Smartphone } from 'lucide-react';

const LIVE_SCORE_URL = 'https://livescoreinteriiit.iiitdm.ac.in/';
const APK_URL = '/assets/live-score-app.apk';

const subscribe = () => () => {};
const getServerSnapshot = () => false;

function getAndroidSnapshot() {
  if (typeof navigator === 'undefined') return false;
  if (navigator.userAgentData?.platform) {
    return navigator.userAgentData.platform.toLowerCase() === 'android';
  }
  return /android/i.test(navigator.userAgent || '');
}

export default function LivePortalActions() {
  const isAndroid = useSyncExternalStore(subscribe, getAndroidSnapshot, getServerSnapshot);

  return (
    <div className="mt-8 border-t border-line pt-6">
      <p className="meta">Official Live Scores Portal</p>
      <a
        href={LIVE_SCORE_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-1 inline-block break-all font-display text-2xl font-bold text-brand-primary underline decoration-brand-primary/30 decoration-2 underline-offset-4 transition-colors hover:decoration-brand-primary sm:text-3xl"
      >
        livescoreinteriiit.iiitdm.ac.in
      </a>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        {isAndroid ? (
          <a
            href={APK_URL}
            download="live-score-app.apk"
            className="btn btn-primary px-6"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>Download Android App (APK)</span>
          </a>
        ) : (
          <a
            href={LIVE_SCORE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-primary group px-6"
          >
            <span>Visit Live Scores Website</span>
            <ExternalLink className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true" />
          </a>
        )}
      </div>

      {isAndroid ? (
        <p className="meta mt-4 flex items-start gap-2">
          <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-brand-primary" aria-hidden="true" />
          <span>
            Android detected. Download the app (~113 MB) to follow live scores and schedules on your phone, and allow installs from your browser if prompted. Can&apos;t install it?{" "}
            <a href={LIVE_SCORE_URL} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand-primary underline underline-offset-2">
              Use the website instead
            </a>
            .
          </span>
        </p>
      ) : (
        <p className="meta mt-4">
          Works in any desktop or mobile browser. On an Android phone, this page offers the Android app instead.
        </p>
      )}
    </div>
  );
}
