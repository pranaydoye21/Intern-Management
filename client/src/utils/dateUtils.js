/**
 * Standardized Date Formatting and Sorting Utilities
 * Requirements:
 * - DD MMM YYYY for dates (e.g. "27 Nov 2026")
 * - DD MMM YYYY, HH:mm for timestamps (e.g. "27 Nov 2026, 14:47")
 * - Today / Yesterday / Custom Date helpers
 * - Newest first / Oldest first sorting helpers
 */

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Format a date value as "DD MMM YYYY"
 * @param {string|number|Date} val 
 * @returns {string} e.g. "27 Nov 2026"
 */
export function formatDate(val) {
  if (!val) return '—';
  const d = typeof val === 'number' || typeof val === 'string' ? new Date(val) : val;
  if (!d || Number.isNaN(d.getTime())) return String(val);

  const day = String(d.getDate()).padStart(2, '0');
  const month = MONTH_NAMES[d.getMonth()] || '';
  const year = d.getFullYear();

  return `${day} ${month} ${year}`;
}

/**
 * Format a timestamp value as "DD MMM YYYY, HH:mm"
 * @param {string|number|Date} val 
 * @returns {string} e.g. "27 Nov 2026, 14:47"
 */
export function formatDateTime(val) {
  if (!val) return '—';
  const d = typeof val === 'number' || typeof val === 'string' ? new Date(val) : val;
  if (!d || Number.isNaN(d.getTime())) return String(val);

  const day = String(d.getDate()).padStart(2, '0');
  const month = MONTH_NAMES[d.getMonth()] || '';
  const year = d.getFullYear();
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');

  return `${day} ${month} ${year}, ${hours}:${minutes}`;
}

/**
 * Get YYYY-MM-DD string for a date
 */
export function toIsoDate(d) {
  if (!d) return '';
  const dateObj = typeof d === 'string' || typeof d === 'number' ? new Date(d) : d;
  if (Number.isNaN(dateObj.getTime())) return '';
  const year = dateObj.getFullYear();
  const month = String(dateObj.getMonth() + 1).padStart(2, '0');
  const day = String(dateObj.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Check if a date string/timestamp is today
 */
export function isToday(val) {
  if (!val) return false;
  return toIsoDate(val) === toIsoDate(new Date());
}

/**
 * Check if a date string/timestamp is yesterday
 */
export function isYesterday(val) {
  if (!val) return false;
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  return toIsoDate(val) === toIsoDate(yesterday);
}

/**
 * Filter items by date preset or custom range
 * @param {Array} items
 * @param {Function} getDateFn returns date/timestamp for item
 * @param {string} filterType 'all' | 'today' | 'yesterday' | 'custom'
 * @param {string} startDate YYYY-MM-DD
 * @param {string} endDate YYYY-MM-DD
 */
export function filterItemsByDate(items, getDateFn, filterType = 'all', startDate = '', endDate = '') {
  if (!Array.isArray(items)) return [];
  if (filterType === 'all' && !startDate && !endDate) return items;

  const todayStr = toIsoDate(new Date());
  const yest = new Date();
  yest.setDate(yest.getDate() - 1);
  const yesterdayStr = toIsoDate(yest);

  return items.filter((item) => {
    const rawVal = getDateFn(item);
    if (!rawVal) return false;
    const itemDateStr = toIsoDate(rawVal);

    if (filterType === 'today') return itemDateStr === todayStr;
    if (filterType === 'yesterday') return itemDateStr === yesterdayStr;
    if (filterType === 'custom' || startDate || endDate) {
      if (startDate && itemDateStr < startDate) return false;
      if (endDate && itemDateStr > endDate) return false;
      return true;
    }
    return true;
  });
}

/**
 * Sort items by date field
 * @param {Array} items
 * @param {Function} getDateFn
 * @param {string} order 'newest' | 'oldest'
 */
export function sortItemsByDate(items, getDateFn, order = 'newest') {
  if (!Array.isArray(items)) return [];
  return [...items].sort((a, b) => {
    const timeA = new Date(getDateFn(a) || 0).getTime();
    const timeB = new Date(getDateFn(b) || 0).getTime();
    return order === 'oldest' ? timeA - timeB : timeB - timeA;
  });
}
