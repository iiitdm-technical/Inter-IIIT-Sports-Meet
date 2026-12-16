import Link from 'next/link';
import { Activity, CalendarClock, Trophy } from 'lucide-react';
import PageHeader from '@/components/PageHeader';
import { eventInfo } from '@/data/info';
import { sports } from '@/data/sports';
import LivePortalActions from './LivePortalActions';

export const metadata = {
  title: 'Live Scores, Fixtures & Schedules',
  description:
    'Visit the official live scores website or download the Android app to follow live scores, fixtures, and match schedules for the 9th All India Inter-IIIT Sports Meet 2026.',
  alternates: {
    canonical: '/live',
  },
};

const highlights = [
  {
    icon: Activity,
    title: 'Live Scores',
    description: 'Real-time match updates from courts, tracks, and grounds across campus.',
  },
  {
    icon: Trophy,
    title: 'Fixtures & Brackets',
    description: 'Pool tables, knockout draws, and upcoming matchups for every sport.',
  },
  {
    icon: CalendarClock,
    title: 'Match Schedules',
    description: 'Daily match timings and venue allocations across all 5 championship days.',
  },
];

const coverageTags = ['Live Scores', 'Fixtures', 'Match Schedules', `${sports.length} Sports`];

export default function LivePage() {
  return (
    <div className="min-h-screen bg-ivory">
      <PageHeader
        title="Live Scores"
        label="Match Centre"
        badge="LIVE"
        badgeLabel="2026 Meet"
        description="Follow live scores, fixtures, and daily match schedules for the 9th All India Inter-IIIT Sports Meet."
      />

      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          {/* Primary access panel */}
          <section className="card card-accent p-6 sm:p-10" aria-labelledby="live-access-title">
            <div className="flex flex-wrap items-center gap-3">
              <span className="chip">
                <span className="live-dot" aria-hidden="true" />
                Live Match Centre
              </span>
              <span className="meta">IIITDM Kancheepuram</span>
            </div>

            <h2 id="live-access-title" className="heading-section mt-4">
              Visit the website or get the app
            </h2>

            <p className="mt-4 max-w-xl text-base leading-relaxed text-ink-soft">
              View live scores, fixtures, and match schedules as events unfold across all venues. Use the live scores website on any device, or download the Android app on your Android phone.
            </p>

            <ul className="mt-5 flex flex-wrap gap-2" aria-label="Available live coverage">
              {coverageTags.map((tag) => (
                <li key={tag} className="chip chip-gold">
                  {tag}
                </li>
              ))}
            </ul>

            <LivePortalActions />
          </section>

          {/* Secondary editorial column */}
          <div className="grid gap-6">
            <section className="card card-ink p-6 sm:p-8" aria-labelledby="live-highlights-title">
              <p className="font-display text-sm font-bold uppercase tracking-[0.14em] text-brand-highlight">
                What you&apos;ll find
              </p>
              <h2 id="live-highlights-title" className="heading-display mt-2 text-2xl text-white sm:text-3xl">
                Every match, in one place
              </h2>

              <ul className="mt-6 space-y-5">
                {highlights.map(({ icon: Icon, title, description }) => (
                  <li key={title} className="flex items-start gap-3.5">
                    <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-control bg-white/10 text-brand-highlight">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div>
                      <h3 className="text-sm font-bold text-white">{title}</h3>
                      <p className="mt-1 text-sm leading-relaxed text-white/75">{description}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            <section className="card card-tint p-6 sm:p-8" aria-labelledby="live-dates-title">
              <p className="eyebrow">Tournament Window</p>
              <h2 id="live-dates-title" className="stat-number mt-2 text-4xl text-ink sm:text-5xl">
                19–23 Dec 2026
              </h2>
              <p className="meta mt-3">
                {eventInfo.host}, Chennai · {sports.length} disciplines
              </p>
              <div className="mt-5 flex flex-wrap gap-4 text-sm font-bold text-brand-primary">
                <Link href="/events" className="underline-offset-4 hover:underline">
                  Browse all sports &rarr;
                </Link>
                <Link href="/location" className="underline-offset-4 hover:underline">
                  Campus venues &rarr;
                </Link>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
