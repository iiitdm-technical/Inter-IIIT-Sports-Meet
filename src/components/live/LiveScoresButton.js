'use client';

import { useSyncExternalStore } from 'react';

export const LIVE_SCORE_URL = 'https://livescoreinteriiit.iiitdm.ac.in/';
// Served from the live-scores server in Bengaluru (much faster in India than this US host).
export const APK_URL = 'https://livescoreinteriiit.iiitdm.ac.in/downloads/live-score-app.apk';

const subscribe = () => () => {};
const getServerSnapshot = () => false;

/** True on Android phones and tablets (the APK cannot be installed anywhere else). */
export function getAndroidSnapshot() {
  if (typeof navigator === 'undefined') return false;
  if (navigator.userAgentData?.platform) {
    return navigator.userAgentData.platform.toLowerCase() === 'android';
  }
  return /android/i.test(navigator.userAgent || '');
}

export function useIsAndroid() {
  return useSyncExternalStore(subscribe, getAndroidSnapshot, getServerSnapshot);
}

/**
 * One button for live scores: on Android it downloads the live-score app (APK);
 * on every other device (laptops, desktops, iPhones) it opens the live scores website.
 */
export default function LiveScoresButton({ className = '' }) {
  const isAndroid = useIsAndroid();

  if (isAndroid) {
    return (
      <a href={APK_URL} download="live-score-app.apk" className={className}>
        Download Live Scores App
        <span className="inline-block transition-transform duration-200 group-hover:translate-y-0.5" aria-hidden="true">&darr;</span>
      </a>
    );
  }

  return (
    <a href={LIVE_SCORE_URL} target="_blank" rel="noopener noreferrer" className={className}>
      Live Scores/Match Schedules
      <span className="inline-block transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true">&rarr;</span>
    </a>
  );
}
