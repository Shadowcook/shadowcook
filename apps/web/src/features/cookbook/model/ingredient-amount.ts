export function formatIngredientAmount(
  amount: string | null | undefined,
  amountMax: string | null | undefined,
  amountText: string | null | undefined,
  locale: string,
): string {
  if (amount === null || amount === undefined) return amountText ?? '';

  // Format the separator separately so all digits of the decimal strings survive.
  const separator: string =
    new Intl.NumberFormat(locale)
      .formatToParts(1.1)
      .find((part: Intl.NumberFormatPart): boolean => part.type === 'decimal')?.value ?? '.';
  const minimum: string = trimDecimalZeros(amount).replace('.', separator);
  if (amountMax === null || amountMax === undefined) return minimum;
  return `${minimum}–${trimDecimalZeros(amountMax).replace('.', separator)}`;
}

function trimDecimalZeros(value: string): string {
  return value.replace(/(\.\d*?)0+$/u, '$1').replace(/\.$/u, '');
}
