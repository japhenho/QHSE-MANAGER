/**
 * `multipart/form-data` encoding (RFC 7578) written by hand, so that the package needs
 * neither `FormData` nor `Blob` nor `TextEncoder`, which some platforms lack or type
 * differently: the result is plain bytes for any `fetch`.
 */

/** UTF-8 bytes of a string (field names and values, file name). */
export function utf8(text: string): Uint8Array {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return Uint8Array.from(bytes);
}

function contains(haystack: Uint8Array, needle: Uint8Array): boolean {
  outer: for (let i = 0; i + needle.length <= haystack.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return true;
  }
  return false;
}

/** Quotes, carriage returns and line feeds escaped as the HTML standard does for forms. */
function quoted(value: string): string {
  return value.replace(/"/g, '%22').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

export interface MultipartFile {
  name: string;
  fileName: string;
  mediaType: string;
  content: Uint8Array;
}

export interface MultipartBody {
  contentType: string;
  body: Uint8Array;
}

/**
 * The fields first, then the file. `seed` makes the boundary readable in logs; a boundary
 * found in the content is lengthened until it is not.
 */
export function encodeMultipart(
  fields: Readonly<Record<string, string>>,
  file: MultipartFile,
  seed: string,
): MultipartBody {
  let boundary = `qhse-sync-${seed.replace(/[^0-9A-Za-z-]/g, '')}`;
  const values = Object.values(fields).map(utf8);
  while (
    contains(file.content, utf8(boundary)) ||
    values.some((value) => contains(value, utf8(boundary)))
  ) {
    boundary = `${boundary}-x`;
  }
  const parts: Uint8Array[] = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(
      utf8(`--${boundary}\r\nContent-Disposition: form-data; name="${quoted(name)}"\r\n\r\n`),
      utf8(value),
      utf8('\r\n'),
    );
  }
  parts.push(
    utf8(
      `--${boundary}\r\nContent-Disposition: form-data; name="${quoted(file.name)}"; ` +
        `filename="${quoted(file.fileName)}"\r\nContent-Type: ${file.mediaType}\r\n\r\n`,
    ),
    file.content,
    utf8(`\r\n--${boundary}--\r\n`),
  );
  const body = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    body.set(part, offset);
    offset += part.length;
  }
  return { contentType: `multipart/form-data; boundary=${boundary}`, body };
}
