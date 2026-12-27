import Image from 'next/image';
import PageHeader from '@/components/PageHeader';
import results from '@/data/results-2026.json';
import { logoFor } from './logos';
import ResultsBoard from './ResultsBoard';

export const metadata = {
  title: 'Final Results, Championship Leaderboard & Medal Tally',
  description:
    'Final championship points leaderboard (Overall, Men and Women) and medal tally of the 9th All India Inter-IIIT Sports Meet 2026, hosted by IIITDM Kancheepuram.',
  alternates: {
    canonical: '/results',
  },
};

const podiumStyles = [
  { label: 'Champions', ring: 'ring-brand-highlight', badge: 'bg-brand-highlight text-ink' },
  { label: 'Runners-up', ring: 'ring-line', badge: 'bg-ivory-dark text-ink' },
  { label: 'Third place', ring: 'ring-line', badge: 'bg-ivory-dark text-ink' },
];

export default function ResultsPage() {
  const podium = results.championship.overall.filter((row) => row.rank > 0).slice(0, 3);

  return (
    <div className="min-h-screen bg-ivory">
      <PageHeader
        title="Final Results"
        label="Championship"
        badge="2026"
        badgeLabel="Final"
        description="Overall Championship standings and medal tally of the 9th All India Inter-IIIT Sports Meet, 19–23 December 2026."
      />

      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
        <section aria-labelledby="podium-title">
          <p className="eyebrow">Overall Championship</p>
          <h2 id="podium-title" className="heading-section mt-2">
            The podium
          </h2>
          <ol className="mt-8 grid gap-4 sm:grid-cols-3">
            {podium.map((row, index) => {
              const style = podiumStyles[index];
              const logo = logoFor(row.iiitName);
              return (
                <li
                  key={row.iiitCode}
                  className={`card flex flex-col items-center p-6 text-center ${index === 0 ? 'card-accent sm:order-2' : index === 1 ? 'sm:order-1 sm:mt-8' : 'sm:order-3 sm:mt-12'}`}
                >
                  <span className={`rounded-full px-3 py-1 font-display text-xs font-bold uppercase tracking-[0.14em] ${style.badge}`}>
                    #{row.rank} · {style.label}
                  </span>
                  <div className={`relative mt-5 h-20 w-20 overflow-hidden rounded-full bg-white ring-2 ${style.ring}`}>
                    {logo && <Image src={logo} alt="" fill sizes="80px" className="object-contain p-2" />}
                  </div>
                  <h3 className="heading-card mt-4">{row.iiitName}</h3>
                  <p className="stat-number mt-3 text-5xl text-brand-primary">{row.points}</p>
                  <p className="meta mt-1">championship points</p>
                  <p className="mt-3 text-sm font-semibold text-ink-soft" aria-label={`${row.gold} gold, ${row.silver} silver, ${row.bronze} bronze medals`}>
                    🥇 {row.gold} · 🥈 {row.silver} · 🥉 {row.bronze}
                  </p>
                </li>
              );
            })}
          </ol>
        </section>

        <section className="mt-16" aria-labelledby="standings-title">
          <p className="eyebrow">Standings</p>
          <h2 id="standings-title" className="heading-section mt-2">
            Leaderboard &amp; medal tally
          </h2>
          <p className="mt-4 max-w-3xl text-base leading-relaxed text-ink-soft">
            Tap an institute to see where its points or medals came from.
          </p>
          <ResultsBoard championship={results.championship} medals={results.medals} />
        </section>

        <section className="card card-tint mt-12 p-6 sm:p-8" aria-labelledby="points-system-title">
          <h2 id="points-system-title" className="heading-card">How championship points are awarded</h2>
          <ul className="mt-4 list-disc space-y-2 pl-5 text-sm leading-relaxed text-ink-soft">
            <li>Team sports and Powerlifting: 1st = 10, 2nd = 6, 3rd = 4, 4th = 2 points.</li>
            <li>
              Athletics and Aquatics: 1st = 20, 2nd = 12, 3rd = 8, 4th = 4 points, ranked from each institute&apos;s
              total individual event points (relays count double in Athletics).
            </li>
            <li>
              Ties on points are broken by the most 1st-place finishes in team events, then total 1st–4th
              finishes, then medals (Rulebook Section VI).
            </li>
            <li>Medals: gold and silver from finals, bronze from 3rd-place matches, and places 1–3 in individual events.</li>
          </ul>
          <p className="meta mt-4">
            Final standings as recorded by the official live scores system after the meet ended.
          </p>
        </section>
      </div>
    </div>
  );
}
