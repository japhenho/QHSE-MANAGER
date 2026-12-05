import { z } from 'zod';
import { SUPPORTED_LOCALES } from './locales';

/**
 * Printed records (lot P2-16): `GET /incidents/:id/pdf`, `GET /investigations/:id/pdf`,
 * `GET /capa/:id/pdf`. The server writes the PDF in the language asked (French by
 * default) with what the caller may read of the file at that instant.
 */
export const pdfParamsSchema = z.object({
  locale: z.enum(SUPPORTED_LOCALES).default('fr'),
});
export type PdfParams = z.infer<typeof pdfParamsSchema>;

export const PDF_MEDIA_TYPE = 'application/pdf';
