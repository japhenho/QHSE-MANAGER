import { describe, expect, it } from 'vitest';
import { encodeMultipart, utf8 } from './multipart';

/** The platform's `Response` (Node 18+), typed here: the package has no DOM nor Node types. */
interface FormFile {
  name: string;
  type: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}
type PlatformResponse = new (
  body: Uint8Array,
  init: { headers: Record<string, string> },
) => { formData(): Promise<{ get(name: string): string | FormFile | null }> };
const PlatformResponse = (globalThis as unknown as { Response: PlatformResponse }).Response;

describe('multipart', () => {
  it('encodes UTF-8 on one to four bytes', () => {
    expect(Array.from(utf8('a'))).toEqual([0x61]);
    expect(Array.from(utf8('É'))).toEqual([0xc3, 0x89]);
    expect(Array.from(utf8('€'))).toEqual([0xe2, 0x82, 0xac]);
    expect(Array.from(utf8('𝄞'))).toEqual([0xf0, 0x9d, 0x84, 0x9e]);
  });

  it('lengthens a boundary found in the content', () => {
    const content = utf8('--qhse-sync-k1 inside');
    const form = encodeMultipart(
      {},
      { name: 'file', fileName: 'a.txt', mediaType: 'text/plain', content },
      'k1',
    );
    expect(form.contentType).toBe('multipart/form-data; boundary=qhse-sync-k1-x');
  });

  it('is read back by a standard multipart parser', async () => {
    const content = Uint8Array.from([0, 1, 2, 250, 255]);
    const form = encodeMultipart(
      { id: 'a1', caption: 'Vue du raccord' },
      { name: 'file', fileName: 'photo.png', mediaType: 'image/png', content },
      'event-1',
    );
    const parsed = await new PlatformResponse(form.body, {
      headers: { 'Content-Type': form.contentType },
    }).formData();
    expect(parsed.get('id')).toBe('a1');
    expect(parsed.get('caption')).toBe('Vue du raccord');
    const file = parsed.get('file');
    if (typeof file === 'string' || file === null) throw new Error('file expected');
    expect(file.name).toBe('photo.png');
    expect(file.type).toBe('image/png');
    expect(Array.from(new Uint8Array(await file.arrayBuffer()))).toEqual([0, 1, 2, 250, 255]);
  });
});
