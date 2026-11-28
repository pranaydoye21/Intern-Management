import React from 'react';

const TABS = [
  { id: 'Python Full Stack', short: 'PY', label: 'Python Full Stack' },
  { id: 'MERN Stack', short: 'MERN', label: 'MERN Stack' },
  { id: 'All', short: 'ALL', label: 'All Tracks' },
];

export function TrackTabs({ value, onChange, counts = null, dark = false }) {
  return (
    <div
      className={`inline-flex rounded-xl p-1 ${
        dark ? 'bg-slate-800 border border-slate-700' : 'bg-slate-200/75 border border-slate-200'
      }`}
    >
      {TABS.map((t) => {
        const active = value === t.id;
        const count =
          counts && t.short !== 'ALL' ? counts[t.short] : counts && t.short === 'ALL' ? counts.ALL : null;
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => onChange(t.id)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              active
                ? dark
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-white text-slate-900 shadow-xs'
                : dark
                  ? 'text-slate-300 hover:text-white'
                  : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>{t.label}</span>
            {count !== null && count !== undefined && (
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                  active
                    ? dark
                      ? 'bg-blue-500 text-white'
                      : 'bg-slate-100 text-slate-800'
                    : dark
                      ? 'bg-slate-700 text-slate-300'
                      : 'bg-slate-300/60 text-slate-700'
                }`}
              >
                {count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
