import type { SyncStatus } from '@qhse/sync';

/**
 * Texts of the application. French is the reference: English must give every key (the
 * `Messages` type). Error codes and sync reasons come from `@qhse/shared`, the same texts
 * as the web.
 */
export const fr = {
  boot: {
    checking: 'Vérification du chiffrement…',
    opening: "Ouverture des données de l'appareil…",
  },
  blocked: {
    title: 'Démarrage impossible',
    encryption:
      "Cette version de l'application ne sait pas chiffrer ses données. Par sécurité, elle ne démarre pas. Installez la version fournie par votre administrateur.",
    unreadable:
      "Les données de ce compte sur l'appareil ne peuvent pas être ouvertes. Prévenez votre administrateur avant toute réinstallation : des saisies pourraient ne pas avoir été envoyées.",
  },
  login: {
    title: 'Connexion',
    server: 'Adresse du serveur',
    organization: "Code de l'organisation",
    email: 'Adresse e-mail',
    password: 'Mot de passe',
    submit: 'Se connecter',
    submitting: 'Connexion…',
    missing: 'Renseignez tous les champs.',
    invalidCredentials: "Code d'organisation, adresse e-mail ou mot de passe incorrect.",
  },
  failures: {
    address: "Adresse du serveur invalide. Saisissez l'adresse complète, commençant par https://.",
    network: 'Impossible de joindre le serveur. Vérifiez la connexion puis réessayez.',
    timeout: "Le serveur n'a pas répondu à temps. La connexion est peut-être trop lente.",
    unknown: 'Une erreur est survenue. Réessayez.',
  },
  language: { label: 'Langue', fr: 'Français', en: 'English' },
  home: {
    offline: 'Hors ligne : les données affichées sont celles enregistrées sur cet appareil.',
    queueTitle: "File d'envoi",
    queueOpen: 'Voir la file',
    sitesTitle: 'Sites disponibles hors ligne',
    sitesEmpty: 'Aucun site ne vous est ouvert pour le travail hors ligne.',
    sitesFailed: 'La liste des sites n’a pas pu être lue.',
    reload: 'Actualiser',
    download: 'Télécharger',
    update: 'Mettre à jour',
    updatedAt: 'Données du {date}',
    notDownloaded: 'Pas encore téléchargé',
    withdrawn: "Ce site ne vous est plus ouvert : ses données ont été retirées de l'appareil.",
    logout: 'Se déconnecter',
  },
  queue: {
    title: "File d'envoi",
    back: 'Retour',
    empty: 'Aucune saisie en attente sur cet appareil.',
    retry: 'Réessayer maintenant',
    retrying: 'Envoi…',
    recordedAt: 'Saisi le {date}',
    attempts: '{count} tentative(s)',
    stopped: {
      idle: 'Tout ce qui pouvait partir est parti.',
      waiting: 'Prochain essai automatique à {date}.',
      retry_later: 'Le serveur est injoignable : nouvel essai à {date}.',
      unauthenticated: 'Votre session a expiré. Reconnectez-vous pour envoyer la file.',
      device_revoked:
        'Cet appareil a été révoqué. Les saisies restent sur l’appareil ; reconnectez-vous avec ce compte pour les envoyer.',
    },
    statuses: {
      LOCAL: 'Brouillon',
      PENDING: 'En attente',
      SYNCED: 'Envoyé',
      CONFLICT: 'Conflit',
      REJECTED: 'Refusé',
      NEEDS_ATTENTION: 'À reprendre',
    } satisfies Record<SyncStatus, string>,
  },
  logout: {
    title: 'Se déconnecter ?',
    pending:
      '{count} saisie(s) ne sont pas encore envoyées. Elles restent chiffrées sur cet appareil et partiront quand vous vous reconnecterez avec ce compte.',
    confirm: 'Se déconnecter',
    cancel: 'Annuler',
  },
};

type Shape<T> = { readonly [K in keyof T]: T[K] extends string ? string : Shape<T[K]> };
export type Messages = Shape<typeof fr>;

export const en: Messages = {
  boot: {
    checking: 'Checking encryption…',
    opening: 'Opening the data on this device…',
  },
  blocked: {
    title: 'Cannot start',
    encryption:
      'This version of the application cannot encrypt its data. For safety, it does not start. Install the version provided by your administrator.',
    unreadable:
      'The data of this account on the device cannot be opened. Tell your administrator before reinstalling: some entries may not have been sent.',
  },
  login: {
    title: 'Sign in',
    server: 'Server address',
    organization: 'Organisation code',
    email: 'Email address',
    password: 'Password',
    submit: 'Sign in',
    submitting: 'Signing in…',
    missing: 'Fill in every field.',
    invalidCredentials: 'Incorrect organisation code, email address or password.',
  },
  failures: {
    address: 'Invalid server address. Enter the full address, starting with https://.',
    network: 'Unable to reach the server. Check the connection and try again.',
    timeout: 'The server did not answer in time. The connection may be too slow.',
    unknown: 'Something went wrong. Try again.',
  },
  language: { label: 'Language', fr: 'Français', en: 'English' },
  home: {
    offline: 'Offline: the data shown is what this device has stored.',
    queueTitle: 'Send queue',
    queueOpen: 'Open the queue',
    sitesTitle: 'Sites available offline',
    sitesEmpty: 'No site is open to you for offline work.',
    sitesFailed: 'The list of sites could not be read.',
    reload: 'Refresh',
    download: 'Download',
    update: 'Update',
    updatedAt: 'Data of {date}',
    notDownloaded: 'Not downloaded yet',
    withdrawn: 'This site is no longer open to you: its data was removed from the device.',
    logout: 'Sign out',
  },
  queue: {
    title: 'Send queue',
    back: 'Back',
    empty: 'No entry waiting on this device.',
    retry: 'Try again now',
    retrying: 'Sending…',
    recordedAt: 'Entered on {date}',
    attempts: '{count} attempt(s)',
    stopped: {
      idle: 'Everything that could leave has left.',
      waiting: 'Next automatic attempt at {date}.',
      retry_later: 'The server cannot be reached: next attempt at {date}.',
      unauthenticated: 'Your session has expired. Sign in again to send the queue.',
      device_revoked:
        'This device has been revoked. The entries stay on the device; sign in again with this account to send them.',
    },
    statuses: {
      LOCAL: 'Draft',
      PENDING: 'Waiting',
      SYNCED: 'Sent',
      CONFLICT: 'Conflict',
      REJECTED: 'Refused',
      NEEDS_ATTENTION: 'To redo',
    },
  },
  logout: {
    title: 'Sign out?',
    pending:
      '{count} entry(ies) have not been sent yet. They stay encrypted on this device and will leave when you sign in again with this account.',
    confirm: 'Sign out',
    cancel: 'Cancel',
  },
};

/** Fills `{name}` placeholders. */
export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : match,
  );
}
