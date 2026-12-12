import type { Locale } from '../../../i18n/types';
import { formatIngredientAmount } from '../../cookbook/model/ingredient-amount.ts';

export function formatInspectionAmount(
  value: string | null,
  locale: Locale,
  maximum?: string | null,
  text?: string | null,
): string {
  return formatIngredientAmount(value, maximum, text, locale);
}
