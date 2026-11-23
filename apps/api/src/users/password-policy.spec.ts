import { checkPassword } from './password-policy.js';

const context = { email: 'jean.mbemba@acme.example', organization: 'acme-congo' };

describe('checkPassword', () => {
  it.each(['correct horse battery staple', 'Puits P-12 vanne nord!', 'ma-belle-riviere-2026'])(
    'accepts %p',
    (password) => {
      expect(checkPassword(password, context)).toBeNull();
    },
  );

  it('refuses a password shorter than 12 characters', () => {
    expect(checkPassword('Short-pass1', context)).toBe('too_short');
  });

  it('refuses a password longer than 128 characters', () => {
    expect(checkPassword('x'.repeat(129) + 'Y', context)).toBe('too_long');
  });

  it.each([
    '123456789012',
    'AZERTYUIOP12',
    'Mot de passe 123',
    'password-1234',
    'aaaaaaaaaaaa',
    'abcabcabcabc',
  ])('refuses the common password %p', (password) => {
    expect(checkPassword(password, context)).toBe('too_common');
  });

  it.each(['jeanmbemba2026', 'Jean.Mbemba!12', 'acme-congo-2026'])(
    'refuses a password made of the e-mail or organisation (%p)',
    (password) => {
      expect(checkPassword(password, context)).toBe('too_personal');
    },
  );
});
