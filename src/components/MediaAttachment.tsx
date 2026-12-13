import { ExternalLink, FileAudio, FileText, Film } from 'lucide-react';
import { classifyMediaKind, inferAttachmentFileName } from '../utils/media';

interface MediaAttachmentProps {
  url?: string;
  fileName?: string;
  contentType?: string;
  alt?: string;
  variant?: 'dark' | 'light';
  compact?: boolean;
  className?: string;
}

export function MediaAttachment({
  url,
  fileName,
  contentType,
  alt,
  variant = 'light',
  compact = false,
  className = '',
}: MediaAttachmentProps) {
  const kind = classifyMediaKind(url, contentType, fileName);
  if (!url?.trim() || !kind) return null;

  const displayName = inferAttachmentFileName(url, fileName, kind);
  const isDark = variant === 'dark';

  if (kind === 'image') {
    return (
      <div className={`pt-1 ${className}`}>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-block max-w-full"
          title={`Open ${displayName}`}
        >
          <img
            src={url}
            alt={alt || displayName}
            referrerPolicy="no-referrer"
            className={`${compact ? 'max-h-32' : 'max-h-48'} rounded-lg object-cover border ${
              isDark ? 'border-[#1E1F22]' : 'border-slate-200'
            }`}
          />
        </a>
      </div>
    );
  }

  if (kind === 'video') {
    return (
      <div
        className={`pt-1 max-w-md space-y-1.5 ${className}`}
      >
        <div
          className={`rounded-lg overflow-hidden border ${
            isDark ? 'border-[#1E1F22] bg-[#1E1F22]' : 'border-slate-200 bg-slate-950'
          }`}
        >
          <video
            controls
            playsInline
            preload="metadata"
            src={url}
            aria-label={alt || displayName}
            className={`w-full ${compact ? 'max-h-40' : 'max-h-60'} bg-black`}
          />
        </div>
        <div
          className={`flex items-center justify-between gap-2 text-[11px] ${
            isDark ? 'text-[#949BA4]' : 'text-slate-500'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 truncate font-mono">
            <Film className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{displayName}</span>
          </span>
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex items-center gap-1 shrink-0 hover:underline ${
              isDark ? 'text-[#00A8FC]' : 'text-indigo-600'
            }`}
          >
            Open
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>
    );
  }

  if (kind === 'audio') {
    return (
      <div
        className={`mt-1 max-w-md rounded-lg border p-2.5 space-y-2 ${
          isDark
            ? 'bg-[#1E1F22] border-[#3F4147] text-[#DBDEE1]'
            : 'bg-slate-50 border-slate-200 text-slate-800'
        } ${className}`}
      >
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 min-w-0 font-mono font-medium">
            <FileAudio
              className={`h-4 w-4 shrink-0 ${isDark ? 'text-[#5865F2]' : 'text-indigo-600'}`}
            />
            <span className="truncate">{displayName}</span>
          </span>
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex items-center gap-1 text-[11px] shrink-0 hover:underline ${
              isDark ? 'text-[#00A8FC]' : 'text-indigo-600'
            }`}
          >
            Open
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
        <audio
          controls
          preload="metadata"
          src={url}
          aria-label={alt || displayName}
          className="w-full h-8"
        />
      </div>
    );
  }

  return (
    <div className={`pt-1 max-w-md ${className}`}>
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className={`flex items-center justify-between gap-3 px-3 py-2 rounded-lg border text-xs transition-colors ${
          isDark
            ? 'bg-[#1E1F22] border-[#3F4147] text-[#DBDEE1] hover:border-[#5865F2]'
            : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100'
        }`}
      >
        <span className="inline-flex items-center gap-2 min-w-0 font-mono">
          <FileText
            className={`h-4 w-4 shrink-0 ${isDark ? 'text-[#5865F2]' : 'text-indigo-600'}`}
          />
          <span className="truncate">{displayName}</span>
        </span>
        <ExternalLink className="h-3.5 w-3.5 shrink-0 opacity-75" />
      </a>
    </div>
  );
}
