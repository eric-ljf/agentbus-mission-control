import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { start } from '../index.js';
import { createFileStore } from '../store/fileStore.js';
import { hostName, isLoopbackHost, isLoopbackOrigin } from './guard.js';
import { createApp } from './router.js';

let dataDir;
let app;

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentbus-guard-'));
  const store = createFileStore({ filePath: path.join(dataDir, 'agentbus.json') });
  store.load();
  app = createApp({ store, simulator: { isEnabled: () => false, setEnabled: async () => {} } });
});

afterEach(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('guard helpers', () => {
  it('reads the host name without the port', () => {
    expect(hostName('LocalHost:4000')).toBe('localhost');
    expect(hostName('[::1]:4000')).toBe('[::1]');
    expect(hostName('127.0.0.1')).toBe('127.0.0.1');
    expect(hostName('')).toBeNull();
    expect(hostName(undefined)).toBeNull();
  });

  it('accepts only loopback hosts and origins', () => {
    expect(isLoopbackHost('localhost:4000')).toBe(true);
    expect(isLoopbackHost('127.0.0.1:4000')).toBe(true);
    expect(isLoopbackHost('[::1]:4000')).toBe(true);
    expect(isLoopbackHost('evil.example:4000')).toBe(false);
    expect(isLoopbackHost('localhost.evil.example')).toBe(false);
    expect(isLoopbackOrigin('http://localhost:5173')).toBe(true);
    expect(isLoopbackOrigin('http://127.0.0.1:5174')).toBe(true);
    expect(isLoopbackOrigin('https://evil.example')).toBe(false);
    expect(isLoopbackOrigin('null')).toBe(false);
    expect(isLoopbackOrigin('file:///C:/page.html')).toBe(false);
  });
});

describe('local-only guard on the API', () => {
  it('serves requests from the local frontend', async () => {
    const res = await request(app).get('/api/agents').set('Origin', 'http://localhost:5173');
    expect(res.status).toBe(200);
  });

  it('rejects a rebound host name (DNS rebinding)', async () => {
    const res = await request(app).get('/api/tasks').set('Host', 'attacker.example:4000');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('forbidden');
  });

  it('rejects a reset posted from another site and leaves the data alone', async () => {
    const created = await request(app).post('/api/tasks').send({ title: 'Keep me', priority: 'Low' });
    expect(created.status).toBe(201);
    const res = await request(app)
      .post('/api/reset')
      .set('Origin', 'https://attacker.example')
      .send({ confirm: true });
    expect(res.status).toBe(403);
    const tasks = await request(app).get('/api/tasks');
    expect(tasks.body.map((t) => t.title)).toContain('Keep me');
  });

  it('rejects an opaque origin and a browser-marked cross-site request', async () => {
    expect((await request(app).post('/api/reset').set('Origin', 'null').send({ confirm: true })).status).toBe(403);
    expect(
      (await request(app).post('/api/reset').set('Sec-Fetch-Site', 'cross-site').send({ confirm: true })).status,
    ).toBe(403);
  });
});

describe('bound address', () => {
  it('listens on IPv4 loopback only', async () => {
    const running = await start({
      port: 0,
      filePath: path.join(dataDir, 'bound.json'),
      logger: { log: () => {} },
    });
    try {
      expect(running.server.address().address).toBe('127.0.0.1');
    } finally {
      await running.close();
    }
  });
});
