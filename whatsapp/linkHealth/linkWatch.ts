import type { Logger } from '../types.ts';

/**
 * Watches the WhatsApp link and tells the owner by email, the one channel that still works
 * when WhatsApp doesn't: once it has been down for a while, with a pairing code when WhatsApp
 * unlinked the bot, and when it is back.
 */
export type Link =
  | { kind: 'linked'; since: number }
  | { kind: 'down'; since: number; reason: string; alerted: boolean }
  | { kind: 'unpaired'; since: number; codesSent: number; lastCodeAt: number | null };

export type CloseInfo = { statusCode?: number; reason: string; loggedOut: boolean };

export type LinkEvent =
  | { event: 'open' }
  | { event: 'close'; statusCode?: number; reason: string }
  | { event: 'unpaired' }
  | { event: 'alert'; kind: 'down' | 'pairing-code' | 'back' };

/** Minutes after the previous code, by codes already sent; the last gap repeats. Each code
 * request also pushes a notification to the owner's phone, so they thin out. */
export const PAIRING_CODE_GAPS_MIN = [0, 30, 120, 360, 720];

export type LinkWatchDeps = {
  now?: () => number;
  /** null when no email is configured: alerts are logged instead. */
  sendEmail: ((subject: string, text: string) => Promise<void>) | null;
  recordEvent: (e: LinkEvent & { at: number }) => Promise<void>;
  downAlertMs: number;
  /** How long a requested code stays usable: the unpaired socket's lifetime. */
  codeValidMs: number;
  timeZone?: string;
  logger?: Logger;
};

function clock(ms: number, timeZone?: string) {
  return new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone });
}

function minutes(ms: number) {
  const m = Math.round(ms / 60_000);
  return m < 120 ? `${m} min` : `${Math.round(m / 60)} h`;
}

export function nextCodeDueAt(link: Extract<Link, { kind: 'unpaired' }>): number {
  if (link.lastCodeAt === null) return link.since;
  const gaps = PAIRING_CODE_GAPS_MIN;
  return link.lastCodeAt + gaps[Math.min(link.codesSent, gaps.length - 1)] * 60_000;
}

export function createLinkWatch(deps: LinkWatchDeps) {
  const now = deps.now ?? Date.now;
  let link: Link = { kind: 'down', since: now(), reason: 'starting', alerted: false };
  let requesting = false;

  const record = (e: LinkEvent) =>
    deps.recordEvent({ at: now(), ...e }).catch((err) =>
      deps.logger?.warn({ err: (err as Error).message }, 'whatsapp link: could not record event')
    );

  async function email(kind: 'down' | 'pairing-code' | 'back', subject: string, text: string) {
    if (!deps.sendEmail) {
      deps.logger?.warn({ subject }, 'whatsapp link: no alert email configured');
      return false;
    }
    try {
      await deps.sendEmail(subject, text);
      void record({ event: 'alert', kind });
      return true;
    } catch (e) {
      deps.logger?.warn({ err: (e as Error).message, subject }, 'whatsapp link: alert email failed');
      return false;
    }
  }

  return {
    get link(): Link {
      return link;
    },

    async opened() {
      const was = link;
      link = { kind: 'linked', since: now() };
      void record({ event: 'open' });
      const told =
        (was.kind === 'down' && was.alerted) || (was.kind === 'unpaired' && was.codesSent > 0);
      if (told) {
        await email(
          'back',
          'WhatsApp bot is back online',
          `The WhatsApp bot reconnected at ${clock(now(), deps.timeZone)} after ${minutes(now() - was.since)} offline.`
        );
      }
    },

    closed(info: CloseInfo) {
      // while unpaired every socket closes on a QR timeout: noise, not news
      if (link.kind === 'unpaired') return;
      void record({ event: 'close', statusCode: info.statusCode, reason: info.reason });
      if (info.loggedOut) {
        const since = link.kind === 'down' ? link.since : now();
        link = { kind: 'unpaired', since, codesSent: 0, lastCodeAt: null };
        void record({ event: 'unpaired' });
      } else if (link.kind === 'linked') {
        link = { kind: 'down', since: now(), reason: info.reason, alerted: false };
      } else {
        link = { ...link, reason: info.reason };
      }
    },

    /** A socket is offering a QR, so there is no session to resume. */
    async pairingNeeded(requestCode: () => Promise<string>) {
      if (link.kind !== 'unpaired') {
        link = { kind: 'unpaired', since: link.kind === 'down' ? link.since : now(), codesSent: 0, lastCodeAt: null };
        void record({ event: 'unpaired' });
      }
      if (requesting || now() < nextCodeDueAt(link)) return;
      if (!deps.sendEmail) {
        deps.logger?.warn('whatsapp link: unpaired, no alert email configured; scan the QR in the log');
        link = { ...link, codesSent: link.codesSent + 1, lastCodeAt: now() };
        return;
      }
      requesting = true;
      try {
        const code = await requestCode();
        const at = now();
        const pretty = code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
        const next = { ...link, codesSent: link.codesSent + 1, lastCodeAt: at };
        await email(
          'pairing-code',
          `WhatsApp bot unlinked: pairing code ${pretty}`,
          [
            `WhatsApp unlinked the bot (offline since ${clock(link.since, deps.timeZone)}).`,
            '',
            `Pairing code: ${pretty}`,
            `Use it before ${clock(at + deps.codeValidMs, deps.timeZone)}. Your phone may also show a WhatsApp notification asking you to enter it.`,
            '',
            'On your phone: WhatsApp > Settings > Linked devices > Link a device > Link with phone number instead, then type the code.',
            '',
            `Missed it? The next code comes at ${clock(nextCodeDueAt(next), deps.timeZone)}, or restart the bot (pm2 restart whatsapp) for one straight away.`,
          ].join('\n')
        );
        link = link.kind === 'unpaired' ? next : link;
      } catch (e) {
        deps.logger?.warn({ err: (e as Error).message }, 'whatsapp link: pairing code request failed');
      } finally {
        requesting = false;
      }
    },

    async tick() {
      if (link.kind !== 'down' || link.alerted || now() - link.since < deps.downAlertMs) return;
      const down = link;
      const sent = await email(
        'down',
        'WhatsApp bot is offline',
        [
          `The WhatsApp bot has been disconnected since ${clock(down.since, deps.timeZone)} (${minutes(now() - down.since)}).`,
          `Last reason: ${down.reason}.`,
          'It keeps reconnecting on its own; you will get another email when it is back, or a pairing code if WhatsApp unlinked it.',
        ].join('\n')
      );
      if (sent && link === down) link = { ...down, alerted: true };
    },
  };
}

export type LinkWatch = ReturnType<typeof createLinkWatch>;
