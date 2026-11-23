import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { AppException } from '../common/errors/app.exception.js';
import { ERROR_CODES } from '@qhse/shared';

/**
 * Port to the object storage holding file contents. Only the API talks to it: no file
 * is ever served by the storage itself, so its bucket stays private.
 */
export interface ObjectStorage {
  readonly configured: boolean;
  /** Creates the bucket when it does not exist yet (development, tests). */
  ensureReady(): Promise<void>;
  put(key: string, content: Uint8Array, mediaType: string): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  delete(key: string): Promise<void>;
}

export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');

export interface S3StorageOptions {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** Any S3-compatible storage: MinIO in development and on-premise. */
export class S3ObjectStorage implements ObjectStorage {
  readonly configured = true;
  private readonly client: S3Client;

  constructor(private readonly options: S3StorageOptions) {
    this.client = new S3Client({
      endpoint: options.endpoint,
      region: options.region,
      forcePathStyle: true,
      credentials: {
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
      },
      // Integrity is checked by the API with its own SHA-256; only send what every
      // S3-compatible server understands.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  async ensureReady(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.options.bucket }));
    } catch (error) {
      if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode !== 404)
        throw error;
      await this.client.send(new CreateBucketCommand({ Bucket: this.options.bucket }));
    }
  }

  async put(key: string, content: Uint8Array, mediaType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.options.bucket,
        Key: key,
        Body: content,
        ContentType: mediaType,
        ContentLength: content.byteLength,
      }),
    );
  }

  async get(key: string): Promise<Uint8Array> {
    const answer = await this.client.send(
      new GetObjectCommand({ Bucket: this.options.bucket, Key: key }),
    );
    if (!answer.Body) throw new Error('Empty answer from the object storage');
    return answer.Body.transformToByteArray();
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.options.bucket, Key: key }));
  }
}

export const storageNotConfigured = () =>
  new AppException(ERROR_CODES.SERVICE_UNAVAILABLE, 'File storage is not configured');

/** STORAGE_DRIVER=none: the rest of the application works, file routes answer 503. */
export class UnconfiguredStorage implements ObjectStorage {
  readonly configured = false;
  ensureReady(): Promise<void> {
    return Promise.resolve();
  }
  put(): Promise<void> {
    return Promise.reject(storageNotConfigured());
  }
  get(): Promise<Uint8Array> {
    return Promise.reject(storageNotConfigured());
  }
  delete(): Promise<void> {
    return Promise.reject(storageNotConfigured());
  }
}
