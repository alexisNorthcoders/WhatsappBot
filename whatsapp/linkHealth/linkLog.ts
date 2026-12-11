import { promises as fs } from 'fs';
import { dirname, join } from 'path';
import { getRepoRoot } from '../repoRoot.ts';
import type { LinkEvent } from './linkWatch.ts';

/** Kept out of the pm2 logs, which rotate away the evidence of why a link dropped. */
export function linkLogPath(): string {
  return process.env.WHATSAPP_LINK_LOG_FILE?.trim() || join(getRepoRoot(), 'logs', 'whatsapp', 'link.jsonl');
}

const MAX_BYTES = 512 * 1024;

/** Appends one JSON line; past MAX_BYTES keeps the newer half. */
export async function appendLinkEvent(filePath: string, e: LinkEvent & { at: number }) {
  await fs.mkdir(dirname(filePath), { recursive: true });
  const line = JSON.stringify({ ...e, at: new Date(e.at).toISOString() }) + '\n';
  await fs.appendFile(filePath, line);
  const { size } = await fs.stat(filePath);
  if (size <= MAX_BYTES) return;
  const lines = (await fs.readFile(filePath, 'utf8')).split('\n').filter(Boolean);
  await fs.writeFile(filePath, lines.slice(Math.floor(lines.length / 2)).join('\n') + '\n');
}
