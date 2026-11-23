import { FILE_NAME_MAX_LENGTH } from '@qhse/shared';

const FALLBACK_NAME = 'fichier';
// Control characters, bidirectional overrides and characters reserved by file systems.
// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069<>:"/\\|?*]/g;

/**
 * Cleans the name given by the uploader so that it can be shown and offered back as
 * the name of a download. It is metadata only: the file is stored under a key generated
 * by the server, so a hostile name ("../../etc/passwd", control characters) can never
 * choose where the content goes.
 *
 * The extension is replaced by the one of the type recognised from the content.
 */
export function sanitizeFileName(raw: string, extension: string): string {
  // Keep the last path segment only: browsers on some systems send a full path.
  const lastSegment = raw.split(/[/\\]/).pop() ?? '';
  let base = lastSegment
    .normalize('NFC')
    .replace(FORBIDDEN, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    // Leading dots would make a hidden file or a relative path ("..").
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '');

  const dot = base.lastIndexOf('.');
  if (dot > 0) base = base.slice(0, dot).replace(/[.\s]+$/, '');
  if (base === '') base = FALLBACK_NAME;

  const suffix = `.${extension}`;
  const room = FILE_NAME_MAX_LENGTH - suffix.length;
  // Cut on code points, never inside a surrogate pair.
  const kept = Array.from(base).slice(0, room).join('').trim();
  return `${kept === '' ? FALLBACK_NAME : kept}${suffix}`;
}

/** `Content-Disposition` value offering the file for download under its clean name. */
export function attachmentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
