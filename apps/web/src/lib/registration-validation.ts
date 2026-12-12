export const registrationPasswordMaximumLength: number = 1024;

export function isRegistrationEmailValid(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export function registrationPasswordIssue(
  password: string,
  entropy: number | null,
  minimumEntropy: number | undefined,
): 'required' | 'tooLong' | 'checking' | 'tooWeak' | null {
  if (!password) return 'required';
  if (password.length > registrationPasswordMaximumLength) return 'tooLong';
  if (minimumEntropy === undefined || entropy === null) return 'checking';
  if (entropy < minimumEntropy) return 'tooWeak';
  return null;
}
