import { describe, expect, it, vi } from 'vitest';
import { fitWithin, type ImageCodec, jpegName, prepareImage } from './prepare-image';

const file = (type: string, size: number, name = 'IMG_0001.png') =>
  new File([new Uint8Array(size)], name, { type });

function codec(width: number, height: number, encodedSize: number | null) {
  const close = vi.fn();
  const encode = vi.fn(async (w: number, h: number) => {
    void w;
    void h;
    return encodedSize === null ? null : new Blob([new Uint8Array(encodedSize)]);
  });
  const fake: ImageCodec = {
    decode: async () => ({ width, height, draw: () => undefined, close }),
    encode,
  };
  return { fake, encode, close };
}

describe('preparing a photo before sending it (lot P2-04)', () => {
  it('fits the longer side within 1920 px, keeps the proportions, never enlarges', () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 1920, height: 1440 });
    expect(fitWithin(3024, 4032)).toEqual({ width: 1440, height: 1920 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(1920, 10)).toEqual({ width: 1920, height: 10 });
    expect(fitWithin(20000, 1)).toEqual({ width: 1920, height: 1 });
  });

  it('names the copy as a JPEG', () => {
    expect(jpegName('IMG_0001.png')).toBe('IMG_0001.jpg');
    expect(jpegName('photo.prise.webp')).toBe('photo.prise.jpg');
    expect(jpegName('sans-extension')).toBe('sans-extension.jpg');
    expect(jpegName('.cache')).toBe('.cache.jpg');
  });

  it('sends a lighter, resized JPEG and keeps the weight of the original', async () => {
    const { fake, encode, close } = codec(4032, 3024, 350_000);
    const prepared = await prepareImage(file('image/png', 4_200_000), fake);
    expect(encode).toHaveBeenCalledWith(1920, 1440, expect.any(Function), 0.8);
    expect(prepared).toMatchObject({ originalSize: 4_200_000, compressed: true });
    expect(prepared.file).toMatchObject({
      name: 'IMG_0001.jpg',
      type: 'image/jpeg',
      size: 350_000,
    });
    expect(close).toHaveBeenCalled();
  });

  it('keeps the original when the copy would not be lighter', async () => {
    const original = file('image/jpeg', 90_000, 'petit.jpg');
    const { fake } = codec(640, 480, 120_000);
    expect(await prepareImage(original, fake)).toEqual({
      file: original,
      originalSize: 90_000,
      compressed: false,
    });
  });

  it('sends documents, HEIC photos and undecodable images as they are', async () => {
    const encode = vi.fn();
    const failing: ImageCodec = {
      decode: () => Promise.reject(new Error('unsupported')),
      encode,
    };
    for (const original of [
      file('application/pdf', 5000, 'rapport.pdf'),
      file('image/heic', 5000, 'IMG_0002.heic'),
      file('image/png', 5000),
    ]) {
      expect(await prepareImage(original, failing)).toEqual({
        file: original,
        originalSize: 5000,
        compressed: false,
      });
    }
    expect(encode).not.toHaveBeenCalled();
  });
});
