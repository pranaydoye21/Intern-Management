import React, { useEffect, useState } from 'react';
import { ZoomIn, ZoomOut, RotateCcw, Download, FileWarning } from 'lucide-react';
import { fetchProtectedBlob, getErrorMessage } from '../api/client';

export function FilePreviewViewer({ taskId, studentKey, fileName, fileCleaned = false, dark = false }) {
  const [blobState, setBlobState] = useState({ url: '', contentType: '', loading: true, error: '' });
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    let active = true;
    let objectUrl = '';

    if (fileCleaned || !fileName) {
      setBlobState({ url: '', contentType: '', loading: false, error: '' });
      return undefined;
    }

    setBlobState({ url: '', contentType: '', loading: true, error: '' });
    setZoom(1);

    fetchProtectedBlob(`/tasks/${taskId}/files/${studentKey}`)
      .then(({ url, contentType }) => {
        objectUrl = url;
        if (active) {
          setBlobState({ url, contentType, loading: false, error: '' });
        } else {
          URL.revokeObjectURL(url);
        }
      })
      .catch((err) => {
        if (active) {
          setBlobState({
            url: '',
            contentType: '',
            loading: false,
            error: getErrorMessage(err, 'Unable to load submission file'),
          });
        }
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [taskId, studentKey, fileName, fileCleaned]);

  if (fileCleaned || !fileName) {
    return (
      <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-dashed border-slate-400/40 p-6 text-center">
        <FileWarning className="h-8 w-8 text-amber-500" />
        <p className="mt-2 text-sm font-semibold">File Auto-Cleaned by Retention Policy</p>
        <p className="mt-1 max-w-xs text-xs opacity-70">
          The uploaded file was removed after the configured cleanup window, while the submission record, marks, and feedback remain stored.
        </p>
      </div>
    );
  }

  if (blobState.loading) {
    return (
      <div className="flex h-72 items-center justify-center text-xs opacity-70">
        Loading submission file ({fileName})...
      </div>
    );
  }

  if (blobState.error) {
    return (
      <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-red-300/40 bg-red-500/10 p-6 text-center text-xs text-red-500">
        {blobState.error}
      </div>
    );
  }

  const isPdf = blobState.contentType.includes('pdf') || fileName.toLowerCase().endsWith('.pdf');

  return (
    <div className="flex h-full flex-col gap-2">
      <div
        className={`flex items-center justify-between rounded-lg px-3 py-1.5 text-xs ${
          dark ? 'bg-slate-800 text-slate-200' : 'bg-slate-100 text-slate-700'
        }`}
      >
        <span className="font-mono font-medium">{fileName}</span>
        <div className="flex items-center gap-1.5">
          {!isPdf && (
            <>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                className="rounded p-1 hover:bg-slate-500/20"
                title="Zoom Out"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="w-11 text-center font-mono text-[11px]">{Math.round(zoom * 100)}%</span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                className="rounded p-1 hover:bg-slate-500/20"
                title="Zoom In"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className="rounded p-1 hover:bg-slate-500/20"
                title="Reset Zoom"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          <a
            href={blobState.url}
            download={fileName}
            className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-semibold hover:bg-slate-500/20"
          >
            <Download className="h-3.5 w-3.5" />
            Save
          </a>
        </div>
      </div>

      {isPdf ? (
        <iframe
          src={blobState.url}
          title={fileName}
          sandbox="allow-same-origin"
          className="min-h-[420px] w-full flex-1 rounded-lg border border-slate-300/30 bg-white"
        />
      ) : (
        <div
          className={`flex min-h-[380px] flex-1 items-center justify-center overflow-auto rounded-lg border p-3 ${
            dark ? 'border-slate-700 bg-slate-950' : 'border-slate-200 bg-slate-50'
          }`}
        >
          <img
            src={blobState.url}
            alt="Student submission"
            style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
            className="max-h-[480px] rounded object-contain transition-transform duration-150"
          />
        </div>
      )}
    </div>
  );
}
