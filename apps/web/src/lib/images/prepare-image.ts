/**
 * Prepares a photo before it is sent (lot P2-04): on a weak connection, a 4 MB photo from
 * a phone is resized to at most `MAX_IMAGE_DIMENSION` pixels on its longer side and
 * re-encoded as JPEG. The original is not required: the server keeps what was sent, with
 * the weight of the original for the record. Anything that is not a JPEG, PNG or WebP
 * image, or that the browser cannot decode (HEIC on most browsers), is sent as is; so is
 * an image the operation would not make lighter.
 */
export const MAX_IMAGE_DIMENSION = 1920;
export const JPEG_QUALITY = 0.8;
const COMPRESSIBLE = new Set(['image/jpeg', 'image/png', 'image/webp']);

export interface PreparedFile {
  file: File;
  /** Weight of the file the user chose. */
  originalSize: number;
  /** Whether `file` is a resized or re-encoded copy. */
  compressed: boolean;
}

/** Size that fits within `max` × `max`, keeping the proportions; never enlarged. */
export function fitWithin(
  width: number,
  height: number,
  max = MAX_IMAGE_DIMENSION,
): { width: number; height: number } {
  const longer = Math.max(width, height);
  if (longer <= max) return { width, height };
  const ratio = max / longer;
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
  };
}

/** `photo.png` → `photo.jpg`; a name without extension gets one. */
export function jpegName(name: string): string {
  const dot = name.lastIndexOf('.');
  return `${dot > 0 ? name.slice(0, dot) : name}.jpg`;
}

/** Browser primitives, replaceable in tests. */
export interface ImageCodec {
  decode(file: File): Promise<{ width: number; height: number; draw: DrawFn; close(): void }>;
  encode(width: number, height: number, draw: DrawFn, quality: number): Promise<Blob | null>;
}
type DrawFn = (context: CanvasRenderingContext2D, width: number, height: number) => void;

export const browserCodec: ImageCodec = {
  async decode(file) {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    return {
      width: bitmap.width,
      height: bitmap.height,
      draw: (context, width, height) => context.drawImage(bitmap, 0, 0, width, height),
      close: () => bitmap.close(),
    };
  },
  encode(width, height, draw, quality) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return Promise.resolve(null);
    // JPEG has no transparency: a transparent PNG gets a white background, not black.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    draw(context, width, height);
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  },
};

export async function prepareImage(
  file: File,
  codec: ImageCodec = browserCodec,
): Promise<PreparedFile> {
  const unchanged = { file, originalSize: file.size, compressed: false };
  if (!COMPRESSIBLE.has(file.type)) return unchanged;
  try {
    const image = await codec.decode(file);
    try {
      const size = fitWithin(image.width, image.height);
      const blob = await codec.encode(size.width, size.height, image.draw, JPEG_QUALITY);
      if (!blob || blob.size >= file.size) return unchanged;
      return {
        file: new File([blob], jpegName(file.name), {
          type: 'image/jpeg',
          lastModified: file.lastModified,
        }),
        originalSize: file.size,
        compressed: true,
      };
    } finally {
      image.close();
    }
  } catch {
    // Not decodable here: the server still checks what it receives.
    return unchanged;
  }
}
