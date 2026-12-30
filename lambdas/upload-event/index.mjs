import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const { TABLE_NAME } = process.env;

export const handler = async (event) => {
  for (const record of event.Records || []) {
    const key = decodeURIComponent(record.s3?.object?.key?.replace(/\+/g, ' ') || '');
    const size = record.s3?.object?.size;
    const [userId, fileId] = key.split('/');
    if (!userId || !fileId) continue;

    const pk = `USER#${userId}`;
    const sk = `FILE#${fileId}`;
    const { Item } = await db.send(new GetCommand({ TableName: TABLE_NAME, Key: { PK: pk, SK: sk } }));
    if (!Item || Item.status !== 'pending') continue;

    if (typeof size === 'number' && size !== Item.size) {
      console.warn(`Size mismatch for ${key}: expected ${Item.size}, got ${size}`);
      continue;
    }

    await db.send(new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { PK: pk, SK: sk },
      UpdateExpression: 'SET #s = :r',
      ConditionExpression: '#s = :p',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: { ':r': 'ready', ':p': 'pending' },
    })).catch((e) => console.warn('Update skipped:', e.message));

    console.log(`Marked ${key} ready via S3 event`);
  }
};
