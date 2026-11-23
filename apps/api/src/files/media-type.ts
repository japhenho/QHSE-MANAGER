import { FILE_MEDIA_TYPES, type FileMediaType, isFileMediaType } from '@qhse/shared';
import { fileTypeFromBuffer } from 'file-type';

/**
 * Recognises the type of a file from its content (signature), never from its name nor
 * from what the client declares. Returns `undefined` for anything the platform does not
 * know, executables renamed as documents included.
 */
export async function detectMediaType(content: Uint8Array): Promise<FileMediaType | undefined> {
  const detected = await fileTypeFromBuffer(content);
  if (!detected || !isFileMediaType(detected.mime)) return undefined;
  return detected.mime;
}

export function extensionOf(mediaType: FileMediaType): string {
  return FILE_MEDIA_TYPES[mediaType];
}
