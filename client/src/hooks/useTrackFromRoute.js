import { useParams } from 'react-router-dom';

const ROUTE_TO_TRACK = {
  py: 'Python Full Stack',
  mern: 'MERN Stack',
};

const ROUTE_TO_CODE = {
  py: 'PY',
  mern: 'MERN',
};

const ROUTE_TO_ACCENT = {
  py: 'blue',
  mern: 'emerald',
};

/**
 * Extract track info from the current route param `:trackSlug` (py | mern).
 * Returns { trackSlug, trackName, trackCode, accent }.
 * If the route param is missing or unrecognised, returns null values.
 */
export function useTrackFromRoute() {
  const { trackSlug } = useParams();
  const slug = trackSlug?.toLowerCase();

  if (!slug || !ROUTE_TO_TRACK[slug]) {
    return { trackSlug: null, trackName: null, trackCode: null, accent: null };
  }

  return {
    trackSlug: slug,
    trackName: ROUTE_TO_TRACK[slug],
    trackCode: ROUTE_TO_CODE[slug],
    accent: ROUTE_TO_ACCENT[slug],
  };
}

/** Utility: convert track name back to route slug */
export function trackToSlug(trackName) {
  if (!trackName) return 'py';
  const lower = trackName.toLowerCase();
  if (lower.includes('mern')) return 'mern';
  return 'py';
}

/** Utility: all track slugs */
export const TRACK_SLUGS = ['py', 'mern'];
