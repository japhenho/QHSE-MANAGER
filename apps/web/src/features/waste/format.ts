/**
 * A quantity written as exact decimal text (`'1250.5'`), shown in the reader's language
 * without rounding: digits grouped and the decimal separator of the locale. Never goes
 * through a floating-point number.
 */
export function formatWasteQuantity(value: string, locale: string): string {
  const [whole = '0', fraction] = value.split('.');
  const grouped = new Intl.NumberFormat(locale, { useGrouping: true }).format(BigInt(whole));
  if (!fraction) return grouped;
  const separator =
    new Intl.NumberFormat(locale).formatToParts(1.5).find((part) => part.type === 'decimal')
      ?.value ?? '.';
  return `${grouped}${separator}${fraction}`;
}
