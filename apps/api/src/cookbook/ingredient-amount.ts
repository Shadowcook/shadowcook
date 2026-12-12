export interface IngredientAmount {
  amount: string | null;
  amountMax: string | null;
  amountText: string | null;
}

const decimalInput: string = '(?:[0-9]+(?:[.,][0-9]+)?|[.,][0-9]+)';
const numericAmount: RegExp = new RegExp(
  `^(${decimalInput})(?:\\s*[-–—]\\s*(${decimalInput}))?$`,
  'u',
);
const numericPunctuation: RegExp = /^[0-9\s.,+\-–—]+$/u;
const scientificNotation: RegExp = /^[+-]?[0-9.,]+e[+-]?[0-9]+$/iu;

export function parseIngredientAmount(input: unknown): IngredientAmount | null {
  if (input === undefined) return { amount: null, amountMax: null, amountText: null };
  if (typeof input !== 'string' || input.includes('\0')) return null;
  const text: string = input.trim();
  if (text === '') return { amount: null, amountMax: null, amountText: null };

  const match: RegExpExecArray | null = numericAmount.exec(text);
  if (match === null) {
    if (numericPunctuation.test(text) || scientificNotation.test(text)) return null;
    return { amount: null, amountMax: null, amountText: text };
  }

  const amount: string | null = normalizeDecimal(match[1]!);
  const amountMax: string | null = match[2] === undefined ? null : normalizeDecimal(match[2]);
  if (
    amount === null ||
    (match[2] !== undefined && amountMax === null) ||
    (amountMax !== null && !isOrderedAmountRange(amount, amountMax))
  )
    return null;

  return { amount, amountMax, amountText: null };
}

export function isOrderedAmountRange(minimum: string, maximum: string): boolean {
  return scaledAmount(minimum) <= scaledAmount(maximum);
}

function normalizeDecimal(value: string): string | null {
  const [whole = '', fraction = ''] = value.split(/[.,]/u);
  const integer: string = whole.replace(/^0+/u, '') || '0';
  if (integer.length > 12 || fraction.length > 12) return null;
  const decimals: string = fraction.replace(/0+$/u, '');
  return decimals === '' ? integer : `${integer}.${decimals}`;
}

function scaledAmount(value: string): bigint {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(`${whole}${fraction.padEnd(12, '0')}`);
}
