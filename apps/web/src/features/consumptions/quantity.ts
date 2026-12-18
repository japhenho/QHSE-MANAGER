import { consumptionQuantitySchema } from '@qhse/shared';

/**
 * What a person typed in a quantity field: `''` is "not entered" (`undefined`), a valid
 * quantity its canonical text (`'1 250,5'` gives `'1250.5'`), anything else `null`.
 * Spaces between thousands and a decimal comma are accepted.
 */
export function parseQuantity(text: string): string | null | undefined {
  const compact = text.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  if (compact === '') return undefined;
  const parsed = consumptionQuantitySchema.safeParse(compact);
  if (!parsed.success) return null;
  const [whole = '0', fraction = ''] = parsed.data.split('.');
  const digits = whole.replace(/^0+(?=\d)/, '');
  const decimals = fraction.replace(/0+$/, '');
  return decimals === '' ? digits : `${digits}.${decimals}`;
}
