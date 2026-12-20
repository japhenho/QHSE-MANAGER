import {
  FILE_MAX_BYTES_LIMIT,
  FILE_MEDIA_TYPE_LIST,
  type FileMediaType,
  isFileMediaType,
} from '@qhse/shared';
import { z } from 'zod';

export const NODE_ENVIRONMENTS = ['development', 'test', 'production'] as const;
export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

/** Accepts only the literal strings "true" / "false" so a typo never silently means false. */
const booleanFlag = z.enum(['true', 'false']).transform((value) => value === 'true');

/** Treats an empty variable (`FOO=`) the same as an unset one. */
const emptyToUndefined = (value: unknown): unknown => (value === '' ? undefined : value);

function isHttpOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value;
  } catch {
    return false;
  }
}

function isPostgresUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'postgresql:' || url.protocol === 'postgres:';
  } catch {
    return false;
  }
}

/**
 * Comma-separated list of exact browser origins (scheme + host + optional port).
 * Wildcards are rejected on purpose: CORS must stay an explicit allow-list.
 */
const corsOrigins = z
  .string()
  .default('')
  .transform((raw) =>
    raw
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  )
  .refine((origins) => origins.every(isHttpOrigin), {
    message:
      'must be a comma-separated list of http(s) origins without path or wildcard (e.g. https://app.example.com)',
  });

export const envSchema = z
  .object({
    NODE_ENV: z.preprocess(emptyToUndefined, z.enum(NODE_ENVIRONMENTS).default('development')),
    API_PORT: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(65535).default(3000),
    ),
    API_CORS_ORIGINS: corsOrigins,
    /** Swagger UI / OpenAPI JSON. Unset means: enabled, except when NODE_ENV=production. */
    API_DOCS_ENABLED: z.preprocess(emptyToUndefined, booleanFlag.optional()),
    LOG_LEVEL: z.preprocess(emptyToUndefined, z.enum(LOG_LEVELS).optional()),
    DATABASE_URL: z
      .string({ error: 'is required' })
      .refine(isPostgresUrl, { message: 'must be a valid postgresql:// connection URL' }),
    /** Number of reverse proxies in front of the API (0 = none). Needed for the client IP. */
    API_TRUST_PROXY: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(0).max(5).default(0),
    ),
    /** Signing key of access tokens. A secret: at least 32 characters, never committed. */
    AUTH_JWT_SECRET: z.string({ error: 'is required' }).min(32, 'must be at least 32 characters'),
    /** Previous signing key, still accepted for verification during a key rotation. */
    AUTH_JWT_SECRET_PREVIOUS: z.preprocess(
      emptyToUndefined,
      z.string().min(32, 'must be at least 32 characters').optional(),
    ),
    AUTH_ACCESS_TOKEN_TTL_SECONDS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(60).max(3600).default(900),
    ),
    /** Absolute lifetime of a session, whatever the activity. */
    AUTH_SESSION_MAX_DAYS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(365).default(30),
    ),
    /** A session ends after this many days without refresh. */
    AUTH_REFRESH_IDLE_DAYS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(365).default(7),
    ),
    /** Absolute lifetime of a field-device session (ADR 0011): covers an offshore rotation. */
    AUTH_DEVICE_SESSION_MAX_DAYS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(365).default(45),
    ),
    /** A field-device session ends after this many days without refresh. */
    AUTH_DEVICE_REFRESH_IDLE_DAYS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(365).default(35),
    ),
    /** Seconds during which replaying the previous refresh token is tolerated (0 disables). */
    AUTH_REFRESH_GRACE_SECONDS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(0).max(60).default(10),
    ),
    /** `Secure` attribute of the refresh cookie. Unset: true when NODE_ENV=production. */
    AUTH_COOKIE_SECURE: z.preprocess(emptyToUndefined, booleanFlag.optional()),
    /**
     * Days an Idempotency-Key is remembered. It must cover the longest time a device may
     * stay offline before replaying its writes: 45 days, the longest device session
     * (ADR 0012, § 1).
     */
    IDEMPOTENCY_KEY_TTL_DAYS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(365).default(30),
    ),
    /** Address of the web application, used to build the links sent to users. */
    WEB_APP_URL: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .refine(isHttpOrigin, { message: 'must be an http(s) origin without path' })
        .default('http://localhost:5173'),
    ),
    /** "none": no e-mail is sent, links are given to the administrator. "smtp": SMTP_URL. */
    MAIL_TRANSPORT: z.preprocess(emptyToUndefined, z.enum(['none', 'smtp']).default('none')),
    /** SMTP relay, e.g. smtps://user:password@smtp.example.com:465. A secret. */
    SMTP_URL: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .refine((value) => /^smtps?:\/\//.test(value), {
          message: 'must start with smtp:// or smtps://',
        })
        .optional(),
    ),
    MAIL_FROM: z.preprocess(
      emptyToUndefined,
      z.string().min(3).default('QHSE Manager <no-reply@localhost>'),
    ),
    /** Public address of the API, used to build download links. */
    API_PUBLIC_URL: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .refine(isHttpOrigin, { message: 'must be an http(s) origin without path' })
        .default('http://localhost:3000'),
    ),
    /** "none": file routes answer 503. "s3": any S3-compatible storage (MinIO...). */
    STORAGE_DRIVER: z.preprocess(emptyToUndefined, z.enum(['none', 's3']).default('none')),
    STORAGE_S3_ENDPOINT: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .refine(isHttpOrigin, { message: 'must be an http(s) origin without path' })
        .optional(),
    ),
    STORAGE_S3_REGION: z.preprocess(emptyToUndefined, z.string().min(1).default('us-east-1')),
    STORAGE_S3_BUCKET: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'must be a valid bucket name')
        .optional(),
    ),
    STORAGE_S3_ACCESS_KEY_ID: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
    /** A secret. */
    STORAGE_S3_SECRET_ACCESS_KEY: z.preprocess(emptyToUndefined, z.string().min(1).optional()),
    /** Largest accepted upload, in bytes (default 25 MiB). */
    FILE_MAX_BYTES: z.preprocess(
      emptyToUndefined,
      z.coerce
        .number()
        .int()
        .min(1)
        .max(FILE_MAX_BYTES_LIMIT)
        .default(25 * 1024 * 1024),
    ),
    /** Comma-separated media types accepted (default: every type the platform recognises). */
    FILE_ALLOWED_TYPES: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .transform((value) =>
          value
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean),
        )
        .refine((items) => items.length > 0 && items.every(isFileMediaType), {
          message: `must list types among: ${FILE_MEDIA_TYPE_LIST.join(', ')}`,
        })
        .optional(),
    ),
    /** Validity of a download link, in seconds (default 300). */
    FILE_DOWNLOAD_URL_TTL_SECONDS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(3600).default(300),
    ),
    /** Maximum connections of the API pool. Every tenant transaction holds one while it runs. */
    DATABASE_POOL_MAX: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(200).default(10),
    ),
  })
  .refine((env) => env.MAIL_TRANSPORT !== 'smtp' || env.SMTP_URL !== undefined, {
    message: 'is required when MAIL_TRANSPORT=smtp',
    path: ['SMTP_URL'],
  })
  .superRefine((env, context) => {
    if (env.STORAGE_DRIVER !== 's3') return;
    for (const name of [
      'STORAGE_S3_ENDPOINT',
      'STORAGE_S3_BUCKET',
      'STORAGE_S3_ACCESS_KEY_ID',
      'STORAGE_S3_SECRET_ACCESS_KEY',
    ] as const) {
      if (env[name] === undefined) {
        context.addIssue({
          code: 'custom',
          message: 'is required when STORAGE_DRIVER=s3',
          path: [name],
        });
      }
    }
  });

type ParsedEnv = z.infer<typeof envSchema>;

/** Validated, typed application configuration. */
export interface Env {
  readonly NODE_ENV: ParsedEnv['NODE_ENV'];
  readonly API_PORT: number;
  readonly API_CORS_ORIGINS: readonly string[];
  readonly API_DOCS_ENABLED: boolean;
  readonly LOG_LEVEL: (typeof LOG_LEVELS)[number];
  readonly DATABASE_URL: string;
  readonly DATABASE_POOL_MAX: number;
  readonly API_TRUST_PROXY: number;
  readonly AUTH_JWT_SECRET: string;
  readonly AUTH_JWT_SECRET_PREVIOUS: string | undefined;
  readonly AUTH_ACCESS_TOKEN_TTL_SECONDS: number;
  readonly AUTH_SESSION_MAX_DAYS: number;
  readonly AUTH_REFRESH_IDLE_DAYS: number;
  readonly AUTH_DEVICE_SESSION_MAX_DAYS: number;
  readonly AUTH_DEVICE_REFRESH_IDLE_DAYS: number;
  readonly AUTH_REFRESH_GRACE_SECONDS: number;
  readonly AUTH_COOKIE_SECURE: boolean;
  readonly IDEMPOTENCY_KEY_TTL_DAYS: number;
  readonly WEB_APP_URL: string;
  readonly MAIL_TRANSPORT: 'none' | 'smtp';
  readonly SMTP_URL: string | undefined;
  readonly MAIL_FROM: string;
  readonly API_PUBLIC_URL: string;
  readonly STORAGE_DRIVER: 'none' | 's3';
  readonly STORAGE_S3_ENDPOINT: string | undefined;
  readonly STORAGE_S3_REGION: string;
  readonly STORAGE_S3_BUCKET: string | undefined;
  readonly STORAGE_S3_ACCESS_KEY_ID: string | undefined;
  readonly STORAGE_S3_SECRET_ACCESS_KEY: string | undefined;
  readonly FILE_MAX_BYTES: number;
  readonly FILE_ALLOWED_TYPES: readonly FileMediaType[];
  readonly FILE_DOWNLOAD_URL_TTL_SECONDS: number;
}

export class EnvValidationError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(
      ['Invalid environment configuration:', ...problems.map((problem) => `  - ${problem}`)].join(
        '\n',
      ),
    );
    this.name = 'EnvValidationError';
  }
}

/**
 * Validates raw environment variables and applies defaults.
 *
 * The error only ever names the offending variables and the rule they break:
 * received values are never included, because they may be secrets.
 */
export function validateEnv(raw: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => {
      const name = issue.path.length > 0 ? issue.path.join('.') : '(environment)';
      return `${name}: ${describeIssue(issue)}`;
    });
    throw new EnvValidationError(problems);
  }

  const parsed = result.data;
  return Object.freeze({
    NODE_ENV: parsed.NODE_ENV,
    API_PORT: parsed.API_PORT,
    API_CORS_ORIGINS: Object.freeze([...parsed.API_CORS_ORIGINS]),
    API_DOCS_ENABLED: parsed.API_DOCS_ENABLED ?? parsed.NODE_ENV !== 'production',
    LOG_LEVEL: parsed.LOG_LEVEL ?? (parsed.NODE_ENV === 'test' ? 'silent' : 'info'),
    DATABASE_URL: parsed.DATABASE_URL,
    DATABASE_POOL_MAX: parsed.DATABASE_POOL_MAX,
    API_TRUST_PROXY: parsed.API_TRUST_PROXY,
    AUTH_JWT_SECRET: parsed.AUTH_JWT_SECRET,
    AUTH_JWT_SECRET_PREVIOUS: parsed.AUTH_JWT_SECRET_PREVIOUS,
    AUTH_ACCESS_TOKEN_TTL_SECONDS: parsed.AUTH_ACCESS_TOKEN_TTL_SECONDS,
    AUTH_SESSION_MAX_DAYS: parsed.AUTH_SESSION_MAX_DAYS,
    AUTH_REFRESH_IDLE_DAYS: parsed.AUTH_REFRESH_IDLE_DAYS,
    AUTH_DEVICE_SESSION_MAX_DAYS: parsed.AUTH_DEVICE_SESSION_MAX_DAYS,
    AUTH_DEVICE_REFRESH_IDLE_DAYS: parsed.AUTH_DEVICE_REFRESH_IDLE_DAYS,
    AUTH_REFRESH_GRACE_SECONDS: parsed.AUTH_REFRESH_GRACE_SECONDS,
    AUTH_COOKIE_SECURE: parsed.AUTH_COOKIE_SECURE ?? parsed.NODE_ENV === 'production',
    IDEMPOTENCY_KEY_TTL_DAYS: parsed.IDEMPOTENCY_KEY_TTL_DAYS,
    WEB_APP_URL: parsed.WEB_APP_URL,
    MAIL_TRANSPORT: parsed.MAIL_TRANSPORT,
    SMTP_URL: parsed.SMTP_URL,
    MAIL_FROM: parsed.MAIL_FROM,
    API_PUBLIC_URL: parsed.API_PUBLIC_URL,
    STORAGE_DRIVER: parsed.STORAGE_DRIVER,
    STORAGE_S3_ENDPOINT: parsed.STORAGE_S3_ENDPOINT,
    STORAGE_S3_REGION: parsed.STORAGE_S3_REGION,
    STORAGE_S3_BUCKET: parsed.STORAGE_S3_BUCKET,
    STORAGE_S3_ACCESS_KEY_ID: parsed.STORAGE_S3_ACCESS_KEY_ID,
    STORAGE_S3_SECRET_ACCESS_KEY: parsed.STORAGE_S3_SECRET_ACCESS_KEY,
    FILE_MAX_BYTES: parsed.FILE_MAX_BYTES,
    FILE_ALLOWED_TYPES: Object.freeze([
      ...((parsed.FILE_ALLOWED_TYPES as FileMediaType[] | undefined) ?? FILE_MEDIA_TYPE_LIST),
    ]),
    FILE_DOWNLOAD_URL_TTL_SECONDS: parsed.FILE_DOWNLOAD_URL_TTL_SECONDS,
  });
}

/** Maps a zod issue to a message that is guaranteed not to echo the received value. */
function describeIssue(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case 'custom':
      return issue.message;
    case 'invalid_value':
      return `must be one of: ${issue.values.map(String).join(', ')}`;
    case 'invalid_type':
      return issue.message === 'is required' ? issue.message : `must be a valid ${issue.expected}`;
    case 'too_small':
      return `must be at least ${String(issue.minimum)}`;
    case 'too_big':
      return `must be at most ${String(issue.maximum)}`;
    default:
      return 'is invalid';
  }
}
