export type MediaKind = 'image' | 'video' | 'audio' | 'file';

const VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'webm', 'mkv', 'm4v', 'avi']);
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus']);
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg']);
const OTHER_FILE_EXTENSIONS = new Set(['pdf', 'txt', 'zip', 'doc', 'docx', 'csv', 'json']);

function extractExtension(raw?: string): string {
  if (!raw) return '';
  const withoutHash = raw.split('#')[0];
  const withoutQuery = withoutHash.split('?')[0];
  const lastSegment = withoutQuery.split('/').pop() || '';
  const dotIdx = lastSegment.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === lastSegment.length - 1) return '';
  return lastSegment.slice(dotIdx + 1).toLowerCase();
}

export function classifyMediaKind(
  url?: string,
  contentType?: string,
  fileName?: string,
): MediaKind | null {
  if (!url?.trim()) return null;

  const mime = contentType?.trim().toLowerCase() || '';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';

  const ext = extractExtension(fileName) || extractExtension(url);
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio';
  if (VIDEO_EXTENSIONS.has(ext)) return 'video';
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (OTHER_FILE_EXTENSIONS.has(ext)) return 'file';

  if (mime) return 'file';
  return 'image';
}

export function inferAttachmentFileName(
  url?: string,
  fileName?: string,
  kind?: MediaKind | null,
): string {
  const cleanName = fileName?.trim();
  if (cleanName) return cleanName;
  if (url) {
    const pathOnly = url.split('#')[0].split('?')[0];
    const segment = pathOnly.split('/').pop();
    if (segment && segment.includes('.')) {
      return segment;
    }
  }
  if (kind === 'video') return 'confession-video.mp4';
  if (kind === 'audio') return 'confession-audio.mp3';
  if (kind === 'image') return 'confession-image.png';
  return 'confession-attachment';
}
