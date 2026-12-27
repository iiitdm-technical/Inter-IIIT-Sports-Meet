'use client';

import Image from 'next/image';
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { logoFor } from './logos';

const TABS = [
  { id: 'overall', label: 'Overall' },
  { id: 'men', label: 'Men' },
  { id: 'women', label: 'Women' },
  { id: 'medals', label: 'Medal Tally' },
];

const GENDER = { M: 'Men', F: 'Women', mixed: 'Mixed' };
const PLACE = { 1: '1st', 2: '2nd', 3: '3rd', 4: '4th' };
const MEDAL = { gold: '🥇', silver: '🥈', bronze: '🥉' };
const MEDAL_ORDER = { gold: 0, silver: 1, bronze: 2 };

function Logo({ name, className = '' }) {
  const logo = logoFor(name);
  return (
    <span className={`relative h-9 w-9 shrink-0 overflow-hidden rounded-full bg-white ring-1 ring-line ${className}`}>
      {logo && <Image src={logo} alt="" fill sizes="36px" className="object-contain p-1" />}
    </span>
  );
}

function RankCell({ rank }) {
  return (
    <span
      className={`stat-number w-8 shrink-0 text-center text-2xl ${rank === 1 ? 'text-brand-primary' : rank > 0 ? 'text-ink' : 'text-ink-muted'}`}
    >
      {rank > 0 ? rank : '–'}
    </span>
  );
}

function ExpandableRow({ id, open, onToggle, summary, children }) {
  const panelId = `${id}-panel`;
  return (
    <li className="border-t border-line first:border-t-0">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-ivory focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-primary sm:px-6"
      >
        {summary}
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-ink-muted transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>
      {open && (
        <div id={panelId} className="bg-ivory px-4 pb-4 pt-1 sm:px-6 sm:pl-[6.5rem]">
          {children}
        </div>
      )}
    </li>
  );
}

function PointsTable({ rows, tab }) {
  const [openCode, setOpenCode] = useState(null);
  return (
    <>
      <div className="flex items-center gap-3 border-b border-line px-4 py-2 text-xs font-bold uppercase tracking-[0.1em] text-ink-muted sm:px-6">
        <span className="w-8 shrink-0 text-center">#</span>
        <span className="min-w-0 flex-1 pl-12">Institute</span>
        <span className="hidden w-36 whitespace-nowrap text-center md:block">1st · 2nd · 3rd · 4th</span>
        <span className="hidden w-28 text-center sm:block">Medals</span>
        <span className="w-12 text-right">Pts</span>
        <span className="w-4" aria-hidden="true" />
      </div>
      <ul>
        {rows.map((row) => (
          <ExpandableRow
            key={row.iiitCode}
            id={`${tab}-${row.iiitCode}`}
            open={openCode === row.iiitCode}
            onToggle={() => setOpenCode(openCode === row.iiitCode ? null : row.iiitCode)}
            summary={
              <>
                <RankCell rank={row.rank} />
                <Logo name={row.iiitName} />
                <span className="min-w-0 flex-1 truncate text-sm font-bold text-ink sm:text-base">{row.iiitName}</span>
                <span className="hidden w-36 text-center text-sm tabular-nums text-ink-soft md:block">
                  {row.first} · {row.second} · {row.third} · {row.fourth}
                </span>
                <span className="hidden w-28 text-center text-sm tabular-nums text-ink-soft sm:block">
                  🥇{row.gold} 🥈{row.silver} 🥉{row.bronze}
                </span>
                <span className="stat-number w-12 text-right text-2xl text-brand-primary">{row.points}</span>
              </>
            }
          >
            <p className="meta mb-2 sm:hidden">
              🥇 {row.gold} · 🥈 {row.silver} · 🥉 {row.bronze}
            </p>
            {row.breakdown.length === 0 ? (
              <p className="meta">No top-4 finishes in this category. Medals come from individual events.</p>
            ) : (
              <ul className="space-y-1.5">
                {row.breakdown.map((item, index) => (
                  <li key={index} className="flex items-baseline gap-3 text-sm">
                    <span className="w-10 shrink-0 font-bold text-ink">{PLACE[item.position] ?? item.position}</span>
                    <span className="min-w-0 flex-1 text-ink-soft">
                      <span className="font-semibold text-ink">
                        {item.sportName} {GENDER[item.gender] ?? ''}
                      </span>
                      {item.detail && <span className="block text-xs text-ink-muted sm:inline sm:pl-2">{item.detail}</span>}
                    </span>
                    <span className="shrink-0 font-bold tabular-nums text-brand-primary">+{item.points}</span>
                  </li>
                ))}
              </ul>
            )}
          </ExpandableRow>
        ))}
      </ul>
    </>
  );
}

function medalRanks(rows) {
  let rank = 0;
  return rows.map((row, index) => {
    const prev = rows[index - 1];
    if (!prev || prev.gold !== row.gold || prev.silver !== row.silver || prev.bronze !== row.bronze) rank = index + 1;
    return rank;
  });
}

function MedalTable({ rows }) {
  const [openCode, setOpenCode] = useState(null);
  const ranks = medalRanks(rows);
  const totals = rows.reduce(
    (sum, row) => ({ gold: sum.gold + row.gold, silver: sum.silver + row.silver, bronze: sum.bronze + row.bronze }),
    { gold: 0, silver: 0, bronze: 0 },
  );
  return (
    <>
      <div className="flex items-center gap-3 border-b border-line px-4 py-2 text-xs font-bold uppercase tracking-[0.1em] text-ink-muted sm:px-6">
        <span className="w-8 shrink-0 text-center">#</span>
        <span className="min-w-0 flex-1 sm:pl-12">Institute</span>
        <span className="w-6 text-center sm:w-8" aria-label="Gold">🥇</span>
        <span className="w-6 text-center sm:w-8" aria-label="Silver">🥈</span>
        <span className="w-6 text-center sm:w-8" aria-label="Bronze">🥉</span>
        <span className="w-9 text-right sm:w-12">Total</span>
        <span className="w-4" aria-hidden="true" />
      </div>
      <ul>
        {rows.map((row, index) => {
          const sources = [...row.sources].sort(
            (a, b) => MEDAL_ORDER[a.medal] - MEDAL_ORDER[b.medal] || a.sportName.localeCompare(b.sportName),
          );
          return (
            <ExpandableRow
              key={row.iiitCode}
              id={`medals-${row.iiitCode}`}
              open={openCode === row.iiitCode}
              onToggle={() => setOpenCode(openCode === row.iiitCode ? null : row.iiitCode)}
              summary={
                <>
                  <RankCell rank={ranks[index]} />
                  <Logo name={row.iiitName} className="hidden sm:block" />
                  <span className="min-w-0 flex-1 truncate text-sm font-bold text-ink sm:text-base">{row.iiitName}</span>
                  <span className="w-6 text-center text-sm font-bold tabular-nums text-ink sm:w-8">{row.gold}</span>
                  <span className="w-6 text-center text-sm font-bold tabular-nums text-ink sm:w-8">{row.silver}</span>
                  <span className="w-6 text-center text-sm font-bold tabular-nums text-ink sm:w-8">{row.bronze}</span>
                  <span className="stat-number w-9 text-right text-2xl text-brand-primary sm:w-12">
                    {row.gold + row.silver + row.bronze}
                  </span>
                </>
              }
            >
              <ul className="space-y-1.5">
                {sources.map((item, i) => (
                  <li key={i} className="flex items-baseline gap-3 text-sm">
                    <span className="w-6 shrink-0" aria-label={item.medal}>
                      {MEDAL[item.medal]}
                    </span>
                    <span className="min-w-0 flex-1 text-ink-soft">
                      <span className="font-semibold text-ink">
                        {item.sportName} {GENDER[item.gender] ?? ''}
                      </span>
                      {item.detail && <span className="block text-xs text-ink-muted sm:inline sm:pl-2">{item.detail}</span>}
                    </span>
                    <span className="hidden shrink-0 text-xs text-ink-muted sm:inline">{item.round}</span>
                  </li>
                ))}
              </ul>
            </ExpandableRow>
          );
        })}
      </ul>
      <p className="meta border-t border-line px-4 py-3 sm:px-6">
        {totals.gold + totals.silver + totals.bronze} medals in total: {totals.gold} gold, {totals.silver} silver,{' '}
        {totals.bronze} bronze.
      </p>
    </>
  );
}

export default function ResultsBoard({ championship, medals }) {
  const [tab, setTab] = useState('overall');

  return (
    <div className="mt-8">
      <div role="tablist" aria-label="Results view" className="flex flex-wrap gap-2">
        {TABS.map(({ id, label }) => {
          const selected = tab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              id={`tab-${id}`}
              aria-selected={selected}
              aria-controls="results-panel"
              onClick={() => setTab(id)}
              className={`btn btn-sm px-4 ${selected ? 'btn-primary' : 'btn-outline'}`}
            >
              {label}
            </button>
          );
        })}
      </div>

      <div id="results-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="card mt-4 overflow-hidden">
        {tab === 'medals' ? (
          <MedalTable rows={medals} />
        ) : (
          <PointsTable key={tab} rows={championship[tab]} tab={tab} />
        )}
      </div>
    </div>
  );
}
