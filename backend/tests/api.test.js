import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';

process.env.USER_POOL_ID = 'ap-south-1_TestPool';
process.env.CLIENT_ID = 'testclientid';
process.env.TABLE_NAME = 'test-table';
process.env.BUCKET_NAME = 'test-bucket';
process.env.QUOTA_BYTES = '10485760';
process.env.MAX_FILE_BYTES = '5242880';
process.env.AWS_REGION = 'ap-south-1';
process.env.AWS_ACCESS_KEY_ID = 'test';
process.env.AWS_SECRET_ACCESS_KEY = 'test';
process.env.AWS_LAMBDA_FUNCTION_NAME = 'local-test';

const { db, s3 } = await import('../src/db.js');
const { app } = await import('../src/server.js');
const { CognitoJwtVerifier } = await import('aws-jwt-verify');

describe('CloudVault Backend API (local mock test)', () => {
  let server;
  let baseUrl;
  const store = new Map();

  before(async () => {
    // Mock Cognito JWT verification
    mock.method(CognitoJwtVerifier.prototype, 'verify', async (token) => {
      if (token === 'valid-token') return { sub: 'user-123' };
      throw new Error('Invalid token');
    });

    // In-memory mock for DynamoDB DocumentClient
    mock.method(db, 'send', async (cmd) => {
      const name = cmd.constructor.name;
      const input = cmd.input;
      const keyStr = (k) => `${k.PK}|${k.SK}`;

      if (name === 'GetCommand') {
        return { Item: store.get(keyStr(input.Key)) };
      }
      if (name === 'PutCommand') {
        store.set(keyStr(input.Item), { ...input.Item });
        return {};
      }
      if (name === 'QueryCommand') {
        const pk = input.ExpressionAttributeValues[':p'];
        const prefix = input.ExpressionAttributeValues[':f'] || input.ExpressionAttributeValues[':s'] || '';
        const Items = [...store.values()].filter((it) => it.PK === pk && it.SK.startsWith(prefix));
        return { Items };
      }
      if (name === 'UpdateCommand') {
        const k = keyStr(input.Key);
        const cur = store.get(k) || { ...input.Key };
        if (input.ExpressionAttributeValues?.[':r']) cur.status = input.ExpressionAttributeValues[':r'];
        if (input.ExpressionAttributeValues?.[':n']) cur.name = input.ExpressionAttributeValues[':n'];
        if (input.ExpressionAttributeValues?.[':f']) cur.folderId = input.ExpressionAttributeValues[':f'];
        store.set(k, cur);
        return {};
      }
      if (name === 'DeleteCommand') {
        store.delete(keyStr(input.Key));
        return {};
      }
      if (name === 'TransactWriteCommand') {
        for (const t of input.TransactItems) {
          if (t.Put) {
            store.set(keyStr(t.Put.Item), { ...t.Put.Item });
          } else if (t.Delete) {
            store.delete(keyStr(t.Delete.Key));
          } else if (t.Update) {
            const k = keyStr(t.Update.Key);
            const cur = store.get(k) || { ...t.Update.Key, used: 0 };
            const delta = t.Update.ExpressionAttributeValues[':s'] || 0;
            const room = t.Update.ExpressionAttributeValues[':room'];
            if (room !== undefined && cur.used > room) {
              const err = new Error('ConditionalCheckFailed');
              err.CancellationReasons = [{ Code: 'ConditionalCheckFailed' }];
              throw err;
            }
            cur.used = (cur.used || 0) + delta;
            store.set(k, cur);
          }
        }
        return {};
      }
      return {};
    });

    // Mock S3 client calls (HeadObject, DeleteObject)
    mock.method(s3, 'send', async () => ({}));

    await new Promise((resolve) => {
      server = app.listen(0, () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  after(() => {
    server?.close();
    mock.restoreAll();
  });

  const authHeaders = {
    Authorization: 'Bearer valid-token',
    'Content-Type': 'application/json',
  };

  it('GET /health returns ok', async () => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await fetch(`${baseUrl}/api/files`);
    assert.equal(res.status, 401);
  });

  it('creates, lists, renames, and deletes a folder', async () => {
    const createRes = await fetch(`${baseUrl}/api/folders`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Docs' }),
    });
    assert.equal(createRes.status, 201);
    const folder = await createRes.json();
    assert.equal(folder.name, 'Docs');

    const listRes = await fetch(`${baseUrl}/api/folders?parentId=root`, { headers: authHeaders });
    assert.equal(listRes.status, 200);
    const list = await listRes.json();
    assert.equal(list.folders.length, 1);

    const patchRes = await fetch(`${baseUrl}/api/folders/${folder.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Work Docs' }),
    });
    assert.equal(patchRes.status, 200);

    const delRes = await fetch(`${baseUrl}/api/folders/${folder.id}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(delRes.status, 204);
  });

  it('handles full file lifecycle: upload reserve -> complete -> list -> share -> delete', async () => {
    const initRes = await fetch(`${baseUrl}/api/files`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'hello.txt', size: 1024, type: 'text/plain' }),
    });
    assert.equal(initRes.status, 201);
    const { id, upload } = await initRes.json();
    assert.ok(id);
    assert.ok(upload.url.includes('test-bucket'));

    const completeRes = await fetch(`${baseUrl}/api/files/${id}/complete`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(completeRes.status, 200);

    const listRes = await fetch(`${baseUrl}/api/files`, { headers: authHeaders });
    const list = await listRes.json();
    assert.equal(list.files.length, 1);
    assert.equal(list.files[0].name, 'hello.txt');

    const usageRes = await fetch(`${baseUrl}/api/files/usage`, { headers: authHeaders });
    const usage = await usageRes.json();
    assert.equal(usage.used, 1024);

    const shareRes = await fetch(`${baseUrl}/api/files/${id}/share`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ expiresInHours: 24 }),
    });
    assert.equal(shareRes.status, 201);
    const share = await shareRes.json();
    assert.ok(share.token);

    const delRes = await fetch(`${baseUrl}/api/files/${id}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(delRes.status, 204);

    const usageAfter = await (await fetch(`${baseUrl}/api/files/usage`, { headers: authHeaders })).json();
    assert.equal(usageAfter.used, 0);
  });
});
