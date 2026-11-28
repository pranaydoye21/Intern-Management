import React from 'react';

const STATUS_MAP = {
  PRESENT: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  ABSENT: 'bg-red-50 text-red-700 border-red-200',
  PENDING_VERIFICATION: 'bg-amber-50 text-amber-800 border-amber-300',
  UNMATCHED: 'bg-purple-50 text-purple-700 border-purple-200',
  submitted: 'bg-blue-50 text-blue-700 border-blue-200',
  approved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  rework: 'bg-amber-50 text-amber-800 border-amber-200',
  not_submitted: 'bg-slate-100 text-slate-600 border-slate-200',
  pending: 'bg-slate-100 text-slate-700 border-slate-200',
  'Python Full Stack': 'bg-indigo-50 text-indigo-700 border-indigo-200',
  'MERN Stack': 'bg-teal-50 text-teal-700 border-teal-200',
  Both: 'bg-slate-100 text-slate-700 border-slate-200',
  late: 'bg-rose-50 text-rose-700 border-rose-200',
};

const LABELS = {
  submitted: 'Submitted',
  approved: 'Approved',
  rework: 'Needs Rework',
  not_submitted: 'Not Submitted',
  pending: 'Pending',
  PRESENT: 'Present',
  ABSENT: 'Absent',
  PENDING_VERIFICATION: 'Pending Verification',
  UNMATCHED: 'Unmatched',
};

export function StatusBadge({ value, label }) {
  const cls = STATUS_MAP[value] || 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${cls}`}
    >
      {label || LABELS[value] || value}
    </span>
  );
}

/* ─── Mandatory Single Review Indicator for Students (Section 7.1) ─── */
export function StudentReviewIndicator({ sub }) {
  if (!sub) {
    return (
      <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
        Not submitted
      </span>
    );
  }

  if (sub.status === 'approved') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
        <span className="h-2 w-2 rounded-full bg-emerald-500 shadow-xs"></span>
        Approved {sub.marks !== null && sub.marks !== undefined ? `(${sub.marks}/100)` : ''}
      </span>
    );
  }

  if (sub.status === 'rework') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 dark:text-red-400">
        <span className="h-2 w-2 rounded-full bg-red-500 shadow-xs"></span>
        Needs rework
      </span>
    );
  }

  // Submitted, waiting: NO color, plain neutral text only
  return (
    <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
      Submitted (Waiting for review)
    </span>
  );
}
