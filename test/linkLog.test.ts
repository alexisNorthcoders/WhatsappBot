import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendLinkEvent } from '../whatsapp/linkHealth/linkLog.ts';

test('link events append as JSON lines, and the file stays bounded keeping the newest', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'linklog-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'nested', 'link.jsonl');
  const reason = 'x'.repeat(500);
  for (let i = 0; i < 2000; i++) {
    await appendLinkEvent(file, { event: 'close', statusCode: i, reason, at: Date.UTC(2026, 0, 1) + i });
  }
  const lines = (await readFile(file, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
  assert.ok((await stat(file)).size <= 512 * 1024);
  assert.equal(lines.at(-1).statusCode, 1999);
  assert.equal(lines[0].at.slice(0, 10), '2026-01-01');
  assert.ok(lines.length > 500);
});
