import { HeadObjectCommand, GetObjectCommand, PutObjectCommand, S3Client, S3ServiceException } from "@aws-sdk/client-s3";
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { Config } from "./config";

export interface ObjectStorage {
  presignUpload(key: string, contentType: string, ttlSeconds: number): Promise<string>;
  presignDownload(key: string, ttlSeconds: number): Promise<string>;
  /** Size of the stored object, or null if it does not exist. */
  head(key: string): Promise<{ sizeBytes: number } | null>;
}

export interface ProcessJob {
  documentId: string;
  key: string;
}

export interface JobQueue {
  send(job: ProcessJob): Promise<void>;
}

/**
 * Two S3 clients on purpose:
 *  - `internal` makes real calls from the API (HeadObject). Locally that is the emulator's address.
 *  - `signer` only builds presigned URLs. The browser uses those, so they must point at an address
 *    the browser can reach (S3_PUBLIC_ENDPOINT). In AWS both are the normal S3 endpoint.
 * Credentials come from the default AWS chain (env vars, shared config, or an IAM role).
 */
export class S3Storage implements ObjectStorage {
  private readonly internal: S3Client;
  private readonly signer: S3Client;

  constructor(private readonly config: Config) {
    this.internal = new S3Client({
      region: config.awsRegion,
      endpoint: config.awsEndpointUrl,
      forcePathStyle: config.s3ForcePathStyle,
    });
    this.signer = new S3Client({
      region: config.awsRegion,
      endpoint: config.s3PublicEndpoint ?? config.awsEndpointUrl,
      forcePathStyle: config.s3ForcePathStyle,
    });
  }

  presignUpload(key: string, contentType: string, ttlSeconds: number): Promise<string> {
    const command = new PutObjectCommand({ Bucket: this.config.s3Bucket, Key: key, ContentType: contentType });
    return getSignedUrl(this.signer, command, { expiresIn: ttlSeconds });
  }

  presignDownload(key: string, ttlSeconds: number): Promise<string> {
    const command = new GetObjectCommand({ Bucket: this.config.s3Bucket, Key: key });
    return getSignedUrl(this.signer, command, { expiresIn: ttlSeconds });
  }

  async head(key: string): Promise<{ sizeBytes: number } | null> {
    try {
      const result = await this.internal.send(new HeadObjectCommand({ Bucket: this.config.s3Bucket, Key: key }));
      return { sizeBytes: result.ContentLength ?? 0 };
    } catch (error) {
      if (error instanceof S3ServiceException && (error.name === "NotFound" || error.$metadata.httpStatusCode === 404)) {
        return null;
      }
      throw error;
    }
  }
}

export class SqsJobQueue implements JobQueue {
  private readonly client: SQSClient;

  constructor(private readonly config: Config) {
    this.client = new SQSClient({ region: config.awsRegion, endpoint: config.awsEndpointUrl });
  }

  async send(job: ProcessJob): Promise<void> {
    await this.client.send(
      new SendMessageCommand({
        QueueUrl: this.config.sqsQueueUrl,
        MessageBody: JSON.stringify({ version: 1, ...job }),
      }),
    );
  }
}
