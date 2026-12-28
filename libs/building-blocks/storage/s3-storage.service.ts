import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import { Readable } from 'stream';

export interface S3StorageConfig {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  region?: string;
  allowedOrigins?: string[];
}

export function createS3Client(cfg: S3StorageConfig): S3Client {
  return new S3Client({
    region: cfg.region ?? 'us-east-1',
    endpoint: cfg.endpoint,
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
  });
}

export async function ensureS3BucketAndCors(cfg: S3StorageConfig): Promise<S3Client> {
  const client = createS3Client(cfg);

  // 1. Ensure bucket exists
  try {
    await client.send(new HeadBucketCommand({ Bucket: cfg.bucket }));
  } catch {
    await client.send(new CreateBucketCommand({ Bucket: cfg.bucket }));
  }

  // 2. Configure CORS to allow direct browser PUT via Presigned URLs
  await client.send(
    new PutBucketCorsCommand({
      Bucket: cfg.bucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: cfg.allowedOrigins ?? [
              'http://localhost:5173',
              'http://localhost:3000',
            ],
            AllowedMethods: ['GET', 'PUT', 'POST', 'HEAD'],
            AllowedHeaders: ['*'],
            ExposeHeaders: ['ETag', 'x-amz-request-id'],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    }),
  );

  return client;
}

@Injectable()
export class S3StorageService implements OnModuleInit {
  private readonly logger = new Logger(S3StorageService.name);
  private readonly cfg: S3StorageConfig;
  private readonly client: S3Client;

  constructor(private readonly config: ConfigService) {
    this.cfg = {
      endpoint: this.config.get<string>('MINIO_ENDPOINT', 'http://localhost:9000'),
      accessKeyId: this.config.get<string>('MINIO_ACCESS_KEY', 'unilms_minio'),
      secretAccessKey: this.config.get<string>('MINIO_SECRET_KEY', 'unilms_minio_secret'),
      bucket: this.config.get<string>('MINIO_BUCKET', 'unilms-files'),
      region: 'us-east-1',
      allowedOrigins: ['http://localhost:5173', 'http://localhost:3000'],
    };
    this.client = createS3Client(this.cfg);
  }

  public async onModuleInit(): Promise<void> {
    try {
      await ensureS3BucketAndCors(this.cfg);
      this.logger.log(
        `S3 bucket '${this.cfg.bucket}' & CORS (PUT from http://localhost:5173) verified at ${this.cfg.endpoint}.`,
      );
    } catch (err) {
      this.logger.warn(
        `S3 storage initialization skipped (service unreachable at ${this.cfg.endpoint}): ${(err as Error).message}`,
      );
    }
  }

  public async ping(): Promise<{ ok: boolean; latencyMs: number; details: string }> {
    const t0 = Date.now();
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.cfg.bucket }));
      return {
        ok: true,
        latencyMs: Date.now() - t0,
        details: `SeaweedFS S3 bucket '${this.cfg.bucket}' ready`,
      };
    } catch (err) {
      return { ok: false, latencyMs: Date.now() - t0, details: (err as Error).message };
    }
  }

  public async getPresignedPutUrl(
    objectKey: string,
    contentType = 'application/octet-stream',
    expiresInSeconds = 300,
  ): Promise<string> {
    const command = new PutObjectCommand({
      Bucket: this.cfg.bucket,
      Key: objectKey,
      ContentType: contentType,
    });
    return getSignedUrl(this.client, command, { expiresIn: expiresInSeconds });
  }

  public async getPresignedGetUrl(
    objectKey: string,
    expiresInSeconds = 300,
  ): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.cfg.bucket,
      Key: objectKey,
      ResponseContentDisposition: 'inline',
    });
    return getSignedUrl(this.client, command, { expiresIn: expiresInSeconds });
  }

  public async objectExists(objectKey: string): Promise<boolean> {
    try {
      await this.client.send(
        new HeadObjectCommand({
          Bucket: this.cfg.bucket,
          Key: objectKey,
        }),
      );
      return true;
    } catch {
      return false;
    }
  }

  public async getObjectBuffer(objectKey: string): Promise<Buffer> {
    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: this.cfg.bucket,
        Key: objectKey,
      }),
    );
    const body = response.Body as Readable | undefined;
    if (!body) {
      throw new Error(`S3 object '${objectKey}' has empty body.`);
    }
    const parts: Buffer[] = [];
    for await (const chunk of body) {
      parts.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    }
    return Buffer.concat(parts);
  }

  public async verifyUploadedObject(objectKey: string): Promise<{
    sha256: string;
    sizeBytes: number;
    malwareDetected: boolean;
  }> {
    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: this.cfg.bucket,
        Key: objectKey,
      }),
    );

    const hash = createHash('sha256');
    let sizeBytes = 0;
    let malwareDetected = false;
    const body = response.Body as Readable | undefined;

    if (!body) {
      throw new Error(`S3 object '${objectKey}' has empty body.`);
    }

    for await (const chunk of body) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      sizeBytes += buf.length;
      hash.update(buf);
      if (buf.toString('utf8').includes('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR')) {
        malwareDetected = true;
      }
    }

    return {
      sha256: hash.digest('hex'),
      sizeBytes,
      malwareDetected,
    };
  }
}
