import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** A PDF read back: its page count and the text of each page, as a reader extracts it. */
export interface PdfText {
  pages: string[];
  /** Every page, one after the other. */
  text: string;
  info: Record<string, unknown>;
}

/** Extracts the text of a PDF (Mozilla PDF.js): what a reader sees, accents included. */
export async function pdfText(content: Uint8Array): Promise<PdfText> {
  const task = getDocument({
    data: new Uint8Array(content),
    useSystemFonts: false,
  });
  const document = await task.promise;
  const pages: string[] = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    const page = await document.getPage(number);
    const content = await page.getTextContent();
    pages.push(
      content.items
        .map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : ''))
        .join(''),
    );
  }
  const metadata = await document.getMetadata();
  await task.destroy();
  return { pages, text: pages.join('\n'), info: metadata.info as Record<string, unknown> };
}
