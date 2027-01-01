import { Router } from 'express';
import { randomUUID, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { GetCommand, QueryCommand, UpdateCommand, DeleteCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { HeadObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { db, s3, TABLE_NAME, BUCKET_NAME, QUOTA, MAX_FILE_BYTES, fail, userKey } from './db.js';

const fileKey = (req) => ({ PK: userKey(req), SK: `FILE#${z.string().uuid().parse(req.params.id)}` });

// The key is always built from the signed-in user, so another user's ID finds nothing.
async function ownFile(req) {
  const { Item } = await db.send(new GetCommand({ TableName: TABLE_NAME, Key: fileKey(req) }));
  if (!Item) throw fail(404, 'File not found.');
  return Item;
}

const nameSchema = z.string().trim().min(1).max(200).regex(/^[^\/\\\x00-\x1f]+$/);
const folderIdSchema = z.union([z.literal('root'), z.string().uuid()]);
const uploadSchema = z.object({
  name: nameSchema,
  size: z.number().int().positive().max(MAX_FILE_BYTES),
  type: z.string().max(100).regex(/^[\w.+-]+\/[\w.+-]+$/),
  folderId: folderIdSchema.optional(),
});
const patchSchema = z.object({
  name: nameSchema.optional(),
  folderId: folderIdSchema.optional(),
}).refine((d) => d.name !== undefined || d.folderId !== undefined, { message: 'Nothing to update.' });

export const files = Router();

files.get('/usage', async (req, res) => {
  const { Item } = await db.send(new GetCommand({ TableName: TABLE_NAME, Key: { PK: userKey(req), SK: 'USAGE' } }));
  res.json({ used: Math.max(0, Item?.used ?? 0), quota: QUOTA, maxFileSize: MAX_FILE_BYTES });
});

// Step 1: reserve quota and hand the browser a direct-to-S3 upload form.
files.post('/', async (req, res) => {
  const { name, size, type, folderId = 'root' } = uploadSchema.parse(req.body);
  if (size > QUOTA) throw fail(413, 'Storage quota exceeded.');
  if (folderId !== 'root') {
    const folder = await db.send(new GetCommand({ TableName: TABLE_NAME, Key: { PK: userKey(req), SK: `FOLDER#${folderId}` } }));
    if (!folder.Item) throw fail(404, 'Folder not found.');
  }
  const id = randomUUID();
  const s3Key = `${req.userId}/${id}`;
  try {
    await db.send(new TransactWriteCommand({ TransactItems: [
      { Update: {
        TableName: TABLE_NAME, Key: { PK: userKey(req), SK: 'USAGE' },
        UpdateExpression: 'ADD used :s',
        ConditionExpression: 'attribute_not_exists(used) OR used <= :room',
        ExpressionAttributeValues: { ':s': size, ':room': QUOTA - size },
      } },
      { Put: { TableName: TABLE_NAME, Item: {
        PK: userKey(req), SK: `FILE#${id}`, id, name, size, type, s3Key,
        folderId, status: 'pending', createdAt: new Date().toISOString(),
      } } },
    ] }));
  } catch (e) {
    if (e.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') throw fail(413, 'Storage quota exceeded.');
    throw e;
  }
  const upload = await createPresignedPost(s3, {
    Bucket: BUCKET_NAME, Key: s3Key, Expires: 300,
    Fields: { 'Content-Type': type },
    Conditions: [['content-length-range', size, size], ['eq', '$Content-Type', type]],
  });
  res.status(201).json({ id, upload });
});

// Step 2: confirm that the object really arrived.
files.post('/:id/complete', async (req, res) => {
  const file = await ownFile(req);
  try {
    await s3.send(new HeadObjectCommand({ Bucket: BUCKET_NAME, Key: file.s3Key }));
  } catch (e) {
    if (e.name === 'NotFound') throw fail(409, 'Upload has not finished.');
    throw e;
  }
  await db.send(new UpdateCommand({
    TableName: TABLE_NAME, Key: fileKey(req),
    UpdateExpression: 'SET #s = :r', ConditionExpression: 'attribute_exists(PK)',
    ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':r': 'ready' },
  }));
  res.json({ ok: true });
});

files.get('/', async (req, res) => {
  const cursor = z.string().uuid().optional().parse(req.query.cursor);
  const folderId = folderIdSchema.optional().parse(req.query.folderId);
  // A DynamoDB page mixes all folders, so read pages until 50 matches or the end.
  const filtered = [];
  let lastKey = cursor && { PK: userKey(req), SK: `FILE#${cursor}` };
  do {
    const out = await db.send(new QueryCommand({
      TableName: TABLE_NAME, Limit: 100,
      KeyConditionExpression: 'PK = :p AND begins_with(SK, :f)',
      ExpressionAttributeValues: { ':p': userKey(req), ':f': 'FILE#' },
      ExclusiveStartKey: lastKey,
    }));
    filtered.push(...out.Items.filter((f) => f.status === 'ready' && (!folderId || (f.folderId || 'root') === folderId)));
    lastKey = out.LastEvaluatedKey;
  } while (lastKey && filtered.length < 50);
  res.json({
    files: filtered.map(({ id, name, size, type, folderId: fid, createdAt }) => ({
      id, name, size, type, folderId: fid || 'root', createdAt,
    })),
    cursor: lastKey?.SK.slice(5) ?? null,
  });
});

files.get('/:id/download', async (req, res) => {
  const file = await ownFile(req);
  if (file.status !== 'ready') throw fail(404, 'File not found.');
  const url = await getSignedUrl(s3, new GetObjectCommand({
    Bucket: BUCKET_NAME, Key: file.s3Key,
    ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
  }), { expiresIn: 60 });
  res.json({ url });
});

files.patch('/:id', async (req, res) => {
  const { name, folderId } = patchSchema.parse(req.body);
  await ownFile(req);
  if (folderId && folderId !== 'root') {
    const folder = await db.send(new GetCommand({ TableName: TABLE_NAME, Key: { PK: userKey(req), SK: `FOLDER#${folderId}` } }));
    if (!folder.Item) throw fail(404, 'Folder not found.');
  }
  const sets = [];
  const names = {};
  const values = {};
  if (name !== undefined) { sets.push('#n = :n'); names['#n'] = 'name'; values[':n'] = name; }
  if (folderId !== undefined) { sets.push('folderId = :f'); values[':f'] = folderId; }
  await db.send(new UpdateCommand({
    TableName: TABLE_NAME, Key: fileKey(req),
    UpdateExpression: `SET ${sets.join(', ')}`,
    ConditionExpression: 'attribute_exists(PK)',
    ...(Object.keys(names).length ? { ExpressionAttributeNames: names } : {}),
    ExpressionAttributeValues: values,
  }));
  res.json({ ok: true });
});

// Create a public share link for a ready file.
files.post('/:id/share', async (req, res) => {
  const file = await ownFile(req);
  if (file.status !== 'ready') throw fail(409, 'File is not ready.');
  const hours = z.number().int().min(1).max(720).optional().parse(req.body?.expiresInHours) ?? 24;
  const token = randomBytes(18).toString('base64url');
  const now = Date.now();
  const expiresAtMs = now + hours * 3600_000;
  const expiresAt = new Date(expiresAtMs).toISOString();
  const ttl = Math.floor(expiresAtMs / 1000);
  await db.send(new TransactWriteCommand({ TransactItems: [
    { Put: { TableName: TABLE_NAME, Item: {
      PK: userKey(req), SK: `SHARE#${token}`, token, fileId: file.id,
      fileName: file.name, expiresAt, ttl, createdAt: new Date(now).toISOString(),
    } } },
    { Put: { TableName: TABLE_NAME, Item: {
      PK: `SHARE#${token}`, SK: 'META', ownerId: req.userId, fileId: file.id,
      s3Key: file.s3Key, name: file.name, size: file.size, type: file.type, expiresAt, ttl,
    } } },
  ] }));
  res.status(201).json({ token, expiresAt });
});

// List active share links for a file.
files.get('/:id/shares', async (req, res) => {
  const file = await ownFile(req);
  const out = await db.send(new QueryCommand({
    TableName: TABLE_NAME,
    KeyConditionExpression: 'PK = :p AND begins_with(SK, :s)',
    ExpressionAttributeValues: { ':p': userKey(req), ':s': 'SHARE#' },
  }));
  const now = Date.now();
  const shares = (out.Items || [])
    .filter((s) => s.fileId === file.id && new Date(s.expiresAt).getTime() > now)
    .map(({ token, expiresAt, createdAt }) => ({ token, expiresAt, createdAt }));
  res.json({ shares });
});

// Revoke a share link.
files.delete('/shares/:token', async (req, res) => {
  const token = z.string().min(10).max(64).regex(/^[A-Za-z0-9_-]+$/).parse(req.params.token);
  const { Item } = await db.send(new GetCommand({ TableName: TABLE_NAME, Key: { PK: userKey(req), SK: `SHARE#${token}` } }));
  if (!Item) throw fail(404, 'Share link not found.');
  await db.send(new TransactWriteCommand({ TransactItems: [
    { Delete: { TableName: TABLE_NAME, Key: { PK: userKey(req), SK: `SHARE#${token}` } } },
    { Delete: { TableName: TABLE_NAME, Key: { PK: `SHARE#${token}`, SK: 'META' } } },
  ] }));
  res.status(204).end();
});

// Also used to cancel an upload, which releases the reserved space.
files.delete('/:id', async (req, res) => {
  const file = await ownFile(req);
  await s3.send(new DeleteObjectCommand({ Bucket: BUCKET_NAME, Key: file.s3Key }));
  await db.send(new TransactWriteCommand({ TransactItems: [
    { Delete: { TableName: TABLE_NAME, Key: fileKey(req), ConditionExpression: 'attribute_exists(PK)' } },
    { Update: {
      TableName: TABLE_NAME, Key: { PK: userKey(req), SK: 'USAGE' },
      UpdateExpression: 'ADD used :s', ExpressionAttributeValues: { ':s': -file.size },
    } },
  ] }));
  // Clean up any shares pointing to this file.
  const out = await db.send(new QueryCommand({
    TableName: TABLE_NAME,
    KeyConditionExpression: 'PK = :p AND begins_with(SK, :s)',
    ExpressionAttributeValues: { ':p': userKey(req), ':s': 'SHARE#' },
  }));
  for (const s of (out.Items || []).filter((x) => x.fileId === file.id)) {
    await Promise.all([
      db.send(new DeleteCommand({ TableName: TABLE_NAME, Key: { PK: userKey(req), SK: `SHARE#${s.token}` } })),
      db.send(new DeleteCommand({ TableName: TABLE_NAME, Key: { PK: `SHARE#${s.token}`, SK: 'META' } })),
    ]).catch(() => {});
  }
  res.status(204).end();
});
