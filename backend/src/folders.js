import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { GetCommand, PutCommand, QueryCommand, UpdateCommand, DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { db, TABLE_NAME, fail, userKey } from './db.js';

const nameSchema = z.string().trim().min(1).max(120).regex(/^[^\/\\\x00-\x1f]+$/);
const parentSchema = z.union([z.literal('root'), z.string().uuid()]);
const folderKey = (req) => ({ PK: userKey(req), SK: `FOLDER#${z.string().uuid().parse(req.params.id)}` });

export const folders = Router();

folders.post('/', async (req, res) => {
  const name = nameSchema.parse(req.body.name);
  const parentId = parentSchema.optional().parse(req.body.parentId) ?? 'root';
  if (parentId !== 'root') {
    const parent = await db.send(new GetCommand({ TableName: TABLE_NAME, Key: { PK: userKey(req), SK: `FOLDER#${parentId}` } }));
    if (!parent.Item) throw fail(404, 'Parent folder not found.');
  }
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  await db.send(new PutCommand({
    TableName: TABLE_NAME,
    Item: { PK: userKey(req), SK: `FOLDER#${id}`, id, name, parentId, createdAt },
  }));
  res.status(201).json({ id, name, parentId, createdAt });
});

folders.get('/', async (req, res) => {
  const parentId = parentSchema.optional().parse(req.query.parentId);
  const out = await db.send(new QueryCommand({
    TableName: TABLE_NAME,
    KeyConditionExpression: 'PK = :p AND begins_with(SK, :f)',
    ExpressionAttributeValues: { ':p': userKey(req), ':f': 'FOLDER#' },
  }));
  const all = (out.Items || []).map(({ id, name, parentId: pid, createdAt }) => ({
    id, name, parentId: pid || 'root', createdAt,
  }));
  res.json({ folders: parentId ? all.filter((f) => f.parentId === parentId) : all });
});

folders.patch('/:id', async (req, res) => {
  const name = nameSchema.parse(req.body.name);
  const { Item } = await db.send(new GetCommand({ TableName: TABLE_NAME, Key: folderKey(req) }));
  if (!Item) throw fail(404, 'Folder not found.');
  await db.send(new UpdateCommand({
    TableName: TABLE_NAME, Key: folderKey(req),
    UpdateExpression: 'SET #n = :n',
    ExpressionAttributeNames: { '#n': 'name' },
    ExpressionAttributeValues: { ':n': name },
  }));
  res.json({ ok: true });
});

folders.delete('/:id', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { Item } = await db.send(new GetCommand({ TableName: TABLE_NAME, Key: { PK: userKey(req), SK: `FOLDER#${id}` } }));
  if (!Item) throw fail(404, 'Folder not found.');
  const [childFolders, childFiles] = await Promise.all([
    db.send(new QueryCommand({
      TableName: TABLE_NAME,
      KeyConditionExpression: 'PK = :p AND begins_with(SK, :f)',
      ExpressionAttributeValues: { ':p': userKey(req), ':f': 'FOLDER#' },
    })),
    db.send(new QueryCommand({
      TableName: TABLE_NAME,
      KeyConditionExpression: 'PK = :p AND begins_with(SK, :f)',
      ExpressionAttributeValues: { ':p': userKey(req), ':f': 'FILE#' },
    })),
  ]);
  const hasChildFolder = (childFolders.Items || []).some((f) => f.parentId === id);
  const hasChildFile = (childFiles.Items || []).some((f) => f.folderId === id);
  if (hasChildFolder || hasChildFile) throw fail(409, 'Folder is not empty.');
  await db.send(new DeleteCommand({ TableName: TABLE_NAME, Key: { PK: userKey(req), SK: `FOLDER#${id}` } }));
  res.status(204).end();
});
