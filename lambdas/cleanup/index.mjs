import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { S3Client, DeleteObjectCommand } from '@aws-sdk/client-s3';

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const s3 = new S3Client({});
const { TABLE_NAME, BUCKET_NAME } = process.env;
const STALE_MS = 60 * 60 * 1000;

export const handler = async () => {
  const cutoff = new Date(Date.now() - STALE_MS).toISOString();
  let lastKey;
  let cleaned = 0;

  do {
    const out = await db.send(new QueryCommand({
      TableName: TABLE_NAME,
      IndexName: 'StatusIndex',
      KeyConditionExpression: '#s = :p AND createdAt < :c',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: { ':p': 'pending', ':c': cutoff },
      ExclusiveStartKey: lastKey,
    }));

    for (const item of out.Items || []) {
      await s3.send(new DeleteObjectCommand({ Bucket: BUCKET_NAME, Key: item.s3Key })).catch(() => {});
      try {
        await db.send(new TransactWriteCommand({
          TransactItems: [
            {
              Delete: {
                TableName: TABLE_NAME,
                Key: { PK: item.PK, SK: item.SK },
                ConditionExpression: '#s = :p',
                ExpressionAttributeNames: { '#s': 'status' },
                ExpressionAttributeValues: { ':p': 'pending' },
              },
            },
            {
              Update: {
                TableName: TABLE_NAME,
                Key: { PK: item.PK, SK: 'USAGE' },
                UpdateExpression: 'ADD used :s',
                ExpressionAttributeValues: { ':s': -item.size },
              },
            },
          ],
        }));
        cleaned++;
      } catch (e) {
        console.warn('Skip cleanup for', item.SK, e.message);
      }
    }
    lastKey = out.LastEvaluatedKey;
  } while (lastKey);

  console.log(`Cleaned up ${cleaned} abandoned uploads`);
  return { cleaned };
};
