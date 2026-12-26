import type { ErrorCode } from './errors';
import type { Locale } from './locales';

/**
 * Texts shown for each stable API error code, in every supported language. Shared by the
 * web and the mobile application (lot P5-06), so that one code reads the same everywhere.
 * The `message` of an error envelope is for developers and is never shown.
 */
export const ERROR_CODE_TEXTS = {
  fr: {
    BAD_REQUEST: "La demande n'a pas pu être traitée.",
    VALIDATION_FAILED: 'Certaines informations sont manquantes ou invalides.',
    UNAUTHENTICATED: 'Votre session a expiré. Reconnectez-vous.',
    FORBIDDEN: 'Votre rôle ne permet pas cette action.',
    NOT_FOUND: "Cet élément n'existe pas ou n'est plus disponible.",
    CONFLICT: "Cette action entre en conflit avec l'état actuel des données. Rechargez la page.",
    RATE_LIMITED: 'Trop de demandes. Patientez un moment puis réessayez.',
    SERVICE_UNAVAILABLE:
      'Le service est momentanément indisponible. Réessayez dans quelques instants.',
    INTERNAL_ERROR: 'Le serveur a rencontré une erreur. Réessayez dans quelques instants.',
  },
  en: {
    BAD_REQUEST: 'The request could not be processed.',
    VALIDATION_FAILED: 'Some information is missing or invalid.',
    UNAUTHENTICATED: 'Your session has expired. Sign in again.',
    FORBIDDEN: 'Your role does not allow this action.',
    NOT_FOUND: 'This item does not exist or is no longer available.',
    CONFLICT: 'This action conflicts with the current state of the data. Reload the page.',
    RATE_LIMITED: 'Too many requests. Wait a moment and try again.',
    SERVICE_UNAVAILABLE: 'The service is temporarily unavailable. Try again in a few moments.',
    INTERNAL_ERROR: 'The server encountered an error. Try again in a few moments.',
  },
} as const satisfies Record<Locale, Record<ErrorCode, string>>;

/**
 * Reasons (`details.reason`) a field device meets while sending its queue, with their
 * texts; a reason missing here falls back to the text of its error code.
 */
export const SYNC_REASON_TEXTS = {
  fr: {
    device_revoked: 'Cet appareil a été révoqué. Reconnectez-vous pour continuer.',
    idempotency_key_required: "L'application a envoyé une demande incomplète. Mettez-la à jour.",
    id_taken: 'Cet identifiant est déjà utilisé par un autre élément. Saisissez-le de nouveau.',
    idempotency_key_reused:
      'Cette saisie a changé après son premier envoi. Saisissez-la de nouveau.',
    content_hash_required: "La photo est partie sans son empreinte. Mettez l'application à jour.",
    content_hash_mismatch: 'La photo a été abîmée en chemin. Reprenez-la.',
    local_file_missing: "La photo n'est plus sur l'appareil. Reprenez-la.",
    offline_pack_too_large:
      "Ce site a trop d'éléments pour être emporté. Prévenez votre administrateur.",
  },
  en: {
    device_revoked: 'This device has been revoked. Sign in again to continue.',
    idempotency_key_required: 'The application sent an incomplete request. Update it.',
    id_taken: 'This identifier is already used by another item. Enter it again.',
    idempotency_key_reused: 'This entry changed after it was first sent. Enter it again.',
    content_hash_required: 'The photo was sent without its fingerprint. Update the application.',
    content_hash_mismatch: 'The photo was damaged on the way. Take it again.',
    local_file_missing: 'The photo is no longer on the device. Take it again.',
    offline_pack_too_large:
      'This site has too many items to take offline. Tell your administrator.',
  },
} as const satisfies Record<Locale, Record<string, string>>;
export type SyncReason = keyof (typeof SYNC_REASON_TEXTS)['fr'];

/** The text of a refusal: its reason when known, otherwise its code, otherwise generic. */
export function describeRefusal(
  locale: Locale,
  refusal: { code: string | null; reason: string | null },
  fallback: string,
): string {
  const own = (texts: Record<string, string>, key: string | null): string | undefined =>
    key !== null && Object.hasOwn(texts, key) ? texts[key] : undefined;
  return (
    own(SYNC_REASON_TEXTS[locale], refusal.reason) ??
    own(ERROR_CODE_TEXTS[locale], refusal.code) ??
    fallback
  );
}
