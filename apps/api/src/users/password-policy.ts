import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@qhse/shared';

/**
 * Passwords long enough to pass the length rule yet among the first tried by attackers
 * (keyboard walks on QWERTY and AZERTY layouts, repeated digits, common phrases in
 * French and English). Compared after lower-casing and removing spaces and punctuation.
 */
const COMMON_PASSWORDS = new Set([
  '123456789012',
  '1234567890123',
  '12345678901234',
  '123456123456',
  '111111111111',
  '000000000000',
  '123123123123',
  'qwertyuiop12',
  'qwertyuiop123',
  'qwerty123456',
  'azertyuiop12',
  'azertyuiop123',
  'azerty123456',
  'azertyazerty',
  'qwertyqwerty',
  'password1234',
  'password12345',
  'passwordpassword',
  'motdepasse123',
  'motdepasse1234',
  'motdepassemotdepasse',
  'iloveyou1234',
  'jetaime123456',
  'bienvenue1234',
  'welcome12345',
  'letmein12345',
  'administrator',
  'administrateur',
  'changeme1234',
  'abcdefghijkl',
  'abcd1234abcd',
  'football1234',
  'soleil123456',
]);

export type PasswordProblem = 'too_short' | 'too_long' | 'too_common' | 'too_personal';

/**
 * Server-side password policy (ADR 0003, § 4): a length, and a refusal of the most
 * obvious choices — no arbitrary composition rule. Returns the problem, or null.
 */
export function checkPassword(
  password: string,
  context: { email: string; organization: string },
): PasswordProblem | null {
  if (password.length < PASSWORD_MIN_LENGTH) return 'too_short';
  if (password.length > PASSWORD_MAX_LENGTH) return 'too_long';

  const normalised = password.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (COMMON_PASSWORDS.has(normalised)) return 'too_common';
  // A single character repeated, or a short pattern repeated, is not a password.
  if (/^(.{1,3})\1+$/.test(password.toLowerCase())) return 'too_common';

  const localPart =
    context.email
      .split('@')[0]
      ?.toLowerCase()
      .replace(/[^a-z0-9]/g, '') ?? '';
  const organization = context.organization.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const personal of [localPart, organization]) {
    // Mostly made of one's own e-mail or organisation code.
    if (
      personal.length >= 4 &&
      normalised.includes(personal) &&
      normalised.length - personal.length < 6
    ) {
      return 'too_personal';
    }
  }
  return null;
}
