import type { Locale } from '@qhse/shared';
import type { MailMessage } from './mail.transport.js';

interface LinkMail {
  to: string;
  locale: Locale;
  organizationName: string;
  url: string;
  /** Validity, in hours. */
  validHours: number;
}

const INVITATION: Record<Locale, (mail: LinkMail) => Omit<MailMessage, 'to'>> = {
  fr: (mail) => ({
    subject: `Invitation à QHSE Manager — ${mail.organizationName}`,
    text: [
      'Bonjour,',
      '',
      `Un compte QHSE Manager a été créé pour vous dans l'organisation « ${mail.organizationName} ».`,
      'Pour l’activer, choisissez votre mot de passe en ouvrant ce lien :',
      '',
      mail.url,
      '',
      `Ce lien ne fonctionne qu'une fois et expire dans ${String(mail.validHours)} heures.`,
      "Si vous n'attendiez pas cette invitation, ignorez ce message.",
    ].join('\n'),
  }),
  en: (mail) => ({
    subject: `Invitation to QHSE Manager — ${mail.organizationName}`,
    text: [
      'Hello,',
      '',
      `A QHSE Manager account was created for you in the organisation "${mail.organizationName}".`,
      'To activate it, choose your password by opening this link:',
      '',
      mail.url,
      '',
      `This link works only once and expires in ${String(mail.validHours)} hours.`,
      'If you were not expecting this invitation, ignore this message.',
    ].join('\n'),
  }),
};

const PASSWORD_RESET: Record<Locale, (mail: LinkMail) => Omit<MailMessage, 'to'>> = {
  fr: (mail) => ({
    subject: 'Réinitialisation de votre mot de passe QHSE Manager',
    text: [
      'Bonjour,',
      '',
      `Une réinitialisation du mot de passe de votre compte « ${mail.organizationName} » a été demandée.`,
      'Pour choisir un nouveau mot de passe, ouvrez ce lien :',
      '',
      mail.url,
      '',
      `Ce lien ne fonctionne qu'une fois et expire dans ${String(mail.validHours)} heure(s).`,
      "Si vous n'êtes pas à l'origine de cette demande, ignorez ce message : votre mot de passe reste inchangé.",
    ].join('\n'),
  }),
  en: (mail) => ({
    subject: 'Reset of your QHSE Manager password',
    text: [
      'Hello,',
      '',
      `A reset of the password of your account at "${mail.organizationName}" was requested.`,
      'To choose a new password, open this link:',
      '',
      mail.url,
      '',
      `This link works only once and expires in ${String(mail.validHours)} hour(s).`,
      'If you did not ask for it, ignore this message: your password stays unchanged.',
    ].join('\n'),
  }),
};

export function invitationMail(mail: LinkMail): MailMessage {
  return { to: mail.to, ...INVITATION[mail.locale](mail) };
}

export function passwordResetMail(mail: LinkMail): MailMessage {
  return { to: mail.to, ...PASSWORD_RESET[mail.locale](mail) };
}
