import { SAMPLE_FILES } from '../../test/support/sample-files.js';
import { detectMediaType } from './media-type.js';

describe('detectMediaType', () => {
  it.each([
    ['pdf', 'application/pdf'],
    ['png', 'image/png'],
    ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ] as const)('recognises a %s from its content', async (sample, expected) => {
    await expect(detectMediaType(SAMPLE_FILES[sample]())).resolves.toBe(expected);
  });

  it.each(['windowsExecutable', 'linuxExecutable', 'html', 'zip', 'docm'] as const)(
    'does not accept a %s',
    async (sample) => {
      await expect(detectMediaType(SAMPLE_FILES[sample]())).resolves.toBeUndefined();
    },
  );

  it('ignores what the bytes are called: only the content counts', async () => {
    // The same executable bytes, whatever name or declared type the client sends.
    await expect(detectMediaType(SAMPLE_FILES.windowsExecutable())).resolves.toBeUndefined();
  });

  it('does not recognise an empty file', async () => {
    await expect(detectMediaType(Buffer.alloc(0))).resolves.toBeUndefined();
  });
});
