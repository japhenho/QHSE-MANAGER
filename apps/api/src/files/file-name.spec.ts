import { FILE_NAME_MAX_LENGTH } from '@qhse/shared';
import { attachmentDisposition, sanitizeFileName } from './file-name.js';

describe('sanitizeFileName', () => {
  it.each([
    ['rapport.pdf', 'rapport.pdf'],
    ['../../etc/passwd', 'passwd.pdf'],
    ['..\\..\\Windows\\system32\\cmd.exe', 'cmd.pdf'],
    ['C:\\Users\\agent\\Bureau\\Photo site.JPG', 'Photo site.pdf'],
    ['..', 'fichier.pdf'],
    ['.htaccess', 'htaccess.pdf'],
    ['', 'fichier.pdf'],
    ['a\u0000b\u202ec<d>e:f"g|h?i*j.pdf', 'a b c d e f g h i j.pdf'],
    ['facture.exe.pdf', 'facture.exe.pdf'],
    ['  espaces   multiples  .pdf  ', 'espaces multiples.pdf'],
  ])('cleans %j', (raw, expected) => {
    expect(sanitizeFileName(raw, 'pdf')).toBe(expected);
  });

  it('takes the extension of the recognised type, not the one of the name', () => {
    expect(sanitizeFileName('photo.pdf', 'png')).toBe('photo.png');
    expect(sanitizeFileName('sans-extension', 'png')).toBe('sans-extension.png');
  });

  it('normalises to NFC and keeps accents', () => {
    expect(sanitizeFileName('E\u0301tude d’impact.pdf', 'pdf')).toBe('Étude d’impact.pdf');
  });

  it('limits the length without splitting a character', () => {
    const name = sanitizeFileName(`${'😀'.repeat(300)}.pdf`, 'pdf');
    expect(Array.from(name).length).toBeLessThanOrEqual(FILE_NAME_MAX_LENGTH);
    expect(name.endsWith('😀.pdf')).toBe(true);
  });
});

describe('attachmentDisposition', () => {
  it('offers an ASCII fallback and the exact UTF-8 name', () => {
    expect(attachmentDisposition('Étude "A".pdf')).toBe(
      'attachment; filename="_tude _A_.pdf"; filename*=UTF-8\'\'%C3%89tude%20%22A%22.pdf',
    );
  });
});
