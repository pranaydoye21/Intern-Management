import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

const TrackContext = createContext(null);

export const TRACK_CONFIG = {
  all: {
    id: 'all',
    label: 'All',
    name: 'All',
    code: 'ALL',
    badgeClass: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200',
    color: 'slate',
  },
  py: {
    id: 'py',
    label: 'Python',
    name: 'Python Full Stack',
    code: 'PY',
    badgeClass: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300',
    color: 'blue',
  },
  mern: {
    id: 'mern',
    label: 'MERN',
    name: 'MERN Stack',
    code: 'MERN',
    badgeClass: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
    color: 'emerald',
  },
};

export function TrackProvider({ children }) {
  const [searchParams, setSearchParams] = useSearchParams();

  // Determine initial track from URL param, or localStorage, or default 'all'
  const urlTrack = searchParams.get('track')?.toLowerCase();
  const validUrlTrack = urlTrack && TRACK_CONFIG[urlTrack] ? urlTrack : null;

  const [track, setTrackState] = useState(() => {
    if (validUrlTrack) return validUrlTrack;
    try {
      const stored = localStorage.getItem('psk_manager_track')?.toLowerCase();
      if (stored && TRACK_CONFIG[stored]) return stored;
    } catch {
      // storage unavailable
    }
    return 'all';
  });

  // Sync state if URL changes externally
  useEffect(() => {
    if (validUrlTrack && validUrlTrack !== track) {
      setTrackState(validUrlTrack);
      try {
        localStorage.setItem('psk_manager_track', validUrlTrack);
      } catch {
        // storage unavailable
      }
    } else if (!searchParams.get('track')) {
      // Auto-set the current track into searchParams so URL stays clear
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('track', track);
          return next;
        },
        { replace: true }
      );
    }
  }, [validUrlTrack, searchParams, setSearchParams, track]);

  const setTrack = useCallback((newTrack) => {
    const clean = String(newTrack).toLowerCase();
    const target = TRACK_CONFIG[clean] ? clean : 'all';
    setTrackState(target);
    try {
      localStorage.setItem('psk_manager_track', target);
    } catch {
      // storage unavailable
    }
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('track', target);
        return next;
      },
      { replace: true }
    );
  }, [setSearchParams]);

  const current = TRACK_CONFIG[track] || TRACK_CONFIG.all;

  const value = useMemo(
    () => ({
      track,
      trackName: current.name,
      trackCode: current.code,
      trackLabel: current.label,
      trackColor: current.color,
      setTrack,
      trackConfig: current,
      // Helper to generate URLs that preserve the track query
      trackHref: (path) => {
        const joiner = path.includes('?') ? '&' : '?';
        return `${path}${joiner}track=${track}`;
      },
    }),
    [track, current, setTrack]
  );

  return <TrackContext.Provider value={value}>{children}</TrackContext.Provider>;
}

export function useTrack() {
  const ctx = useContext(TrackContext);
  if (!ctx) {
    // Graceful fallback if outside provider
    return {
      track: 'all',
      trackName: 'All',
      trackCode: 'ALL',
      trackLabel: 'All',
      trackColor: 'slate',
      setTrack: () => {},
      trackHref: (p) => p,
      trackConfig: TRACK_CONFIG.all,
    };
  }
  return ctx;
}
