import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export function PaginationBar({ pagination, onPageChange }) {
  if (!pagination || pagination.totalPages <= 1 && pagination.totalItems === 0) return null;
  const { page, limit, totalItems, totalPages } = pagination;
  const start = totalItems === 0 ? 0 : (page - 1) * limit + 1;
  const end = Math.min(totalItems, page * limit);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
      <span className="tabular-nums">
        Showing <strong className="font-semibold text-slate-900">{start}</strong>–
        <strong className="font-semibold text-slate-900">{end}</strong> of{' '}
        <strong className="font-semibold text-slate-900">{totalItems}</strong>
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onPageChange(page - 1)}
          disabled={page <= 1}
          className="btn-secondary !px-2.5 !py-1.5 text-xs"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          Prev
        </button>
        <span className="px-2 font-medium text-slate-700 tabular-nums">
          Page {page} / {totalPages}
        </span>
        <button
          type="button"
          onClick={() => onPageChange(page + 1)}
          disabled={page >= totalPages}
          className="btn-secondary !px-2.5 !py-1.5 text-xs"
        >
          Next
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
