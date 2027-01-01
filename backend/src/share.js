import { Router } from 'express';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { db, s3, TABLE_NAME, BUCKET_NAME, fail } from './db.js';

// Public routes for local runs. On AWS, lambdas/share serves the same paths.
export const share = Router();

async function findShare(token) {
  if (!/^[A-Za-z0-9_-]{10,64}$/.test(token)) throw fail(400, 'Invalid share link.');
  const { Item } = await db.send(new GetCommand({ TableName: TABLE_NAME, Key: { PK: `SHARE#${token}`, SK: 'META' } }));
  if (!Item || new Date(Item.expiresAt).getTime() <= Date.now()) {
    throw fail(404, 'This share link has expired or does not exist.');
  }
  return Item;
}

share.get('/:token', async (req, res) => {
  const { name, size, type, expiresAt } = await findShare(req.params.token);
  res.json({ name, size, type, expiresAt });
});

share.get('/:token/download', async (req, res) => {
  const item = await findShare(req.params.token);
  const url = await getSignedUrl(s3, new GetObjectCommand({
    Bucket: BUCKET_NAME, Key: item.s3Key,
    ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(item.name)}`,
  }), { expiresIn: 60 });
  res.json({ url });
});
