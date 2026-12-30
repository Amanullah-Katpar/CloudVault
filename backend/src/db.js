import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';

export const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
export const s3 = new S3Client({});

export const TABLE_NAME = process.env.TABLE_NAME;
export const BUCKET_NAME = process.env.BUCKET_NAME;
export const QUOTA = Number(process.env.QUOTA_BYTES || 1073741824);
export const MAX_FILE_BYTES = Number(process.env.MAX_FILE_BYTES || 104857600);

export const fail = (status, message) => Object.assign(new Error(message), { status });
export const userKey = (req) => `USER#${req.userId}`;
