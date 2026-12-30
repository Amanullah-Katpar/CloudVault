import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const s3 = new S3Client({});
const { TABLE_NAME, BUCKET_NAME } = process.env;

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export const handler = async (event) => {
  const token = event.pathParameters?.token;
  if (!token || !/^[A-Za-z0-9_-]{10,64}$/.test(token)) {
    return json(400, { error: 'Invalid share link.' });
  }

  const { Item } = await db.send(new GetCommand({
    TableName: TABLE_NAME,
    Key: { PK: `SHARE#${token}`, SK: 'META' },
  }));

  if (!Item || new Date(Item.expiresAt).getTime() <= Date.now()) {
    return json(404, { error: 'This share link has expired or does not exist.' });
  }

  const path = event.rawPath || event.requestContext?.http?.path || '';
  if (path.endsWith('/download')) {
    const url = await getSignedUrl(s3, new GetObjectCommand({
      Bucket: BUCKET_NAME,
      Key: Item.s3Key,
      ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(Item.name)}`,
    }), { expiresIn: 60 });
    return json(200, { url });
  }

  return json(200, {
    name: Item.name,
    size: Item.size,
    type: Item.type,
    expiresAt: Item.expiresAt,
  });
};
