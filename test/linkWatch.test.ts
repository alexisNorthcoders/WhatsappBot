import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLinkWatch, type LinkEvent } from '../whatsapp/linkHealth/linkWatch.ts';

const MIN = 60_000;

function setup({ email = true, failEmail = false } = {}) {
  let t = Date.UTC(2026, 11, 11, 9, 0);
  const emails: { subject: string; text: string }[] = [];
  const events: LinkEvent[] = [];
  let codes = 0;
  const watch = createLinkWatch({
    now: () => t,
    sendEmail: email
      ? async (subject, text) => {
          if (failEmail) throw new Error('smtp down');
          emails.push({ subject, text });
        }
      : null,
    recordEvent: async ({ at: _at, ...e }) => {
      events.push(e);
    },
    downAlertMs: 15 * MIN,
    codeValidMs: 18 * MIN,
    timeZone: 'UTC',
  });
  const requestCode = async () => `ABCD${String(++codes).padStart(4, '0')}`;
  return {
    watch,
    emails,
    events,
    requestCode,
    advance: (ms: number) => {
      t += ms;
    },
    codes: () => codes,
  };
}

const dropped = { statusCode: 408, reason: '408 timedOut: WebSocket Error', loggedOut: false };
const loggedOut = { statusCode: 401, reason: '401 loggedOut: Stream Errored (conflict)', loggedOut: true };

test('a short drop sends no email', async () => {
  const s = setup();
  await s.watch.opened();
  s.watch.closed(dropped);
  s.advance(5 * MIN);
  await s.watch.tick();
  await s.watch.opened();
  assert.deepEqual(s.emails, []);
});

test('down past the threshold emails once, then again when back', async () => {
  const s = setup();
  await s.watch.opened();
  s.watch.closed(dropped);
  s.advance(15 * MIN);
  await s.watch.tick();
  s.watch.closed({ statusCode: 405, reason: '405: Connection Failure', loggedOut: false });
  s.advance(MIN);
  await s.watch.tick();
  assert.equal(s.emails.length, 1);
  assert.equal(s.emails[0].subject, 'WhatsApp bot is offline');
  assert.match(s.emails[0].text, /since 09:00 \(15 min\)/);
  assert.match(s.emails[0].text, /408 timedOut/);

  s.advance(4 * MIN);
  await s.watch.opened();
  assert.equal(s.emails.length, 2);
  assert.equal(s.emails[1].subject, 'WhatsApp bot is back online');
  assert.match(s.emails[1].text, /after 20 min offline/);
});

test('a bot that never connects after starting is reported too', async () => {
  const s = setup();
  s.advance(15 * MIN);
  await s.watch.tick();
  assert.equal(s.emails[0]?.subject, 'WhatsApp bot is offline');
});

test('a failed alert email is retried on the next tick', async () => {
  const s = setup({ failEmail: true });
  await s.watch.opened();
  s.watch.closed(dropped);
  s.advance(15 * MIN);
  await s.watch.tick();
  assert.equal(s.watch.link.kind === 'down' && s.watch.link.alerted, false);
});

test('logout emails a pairing code and how to enter it', async () => {
  const s = setup();
  await s.watch.opened();
  s.watch.closed(loggedOut);
  await s.watch.pairingNeeded(s.requestCode);
  assert.equal(s.emails.length, 1);
  assert.equal(s.emails[0].subject, 'WhatsApp bot unlinked: pairing code ABCD-0001');
  assert.match(s.emails[0].text, /Use it before 09:18/);
  assert.match(s.emails[0].text, /Link with phone number instead/);
  assert.match(s.emails[0].text, /next code comes at 09:30/);
});

test('pairing codes thin out while nobody enters one', async () => {
  const s = setup();
  s.watch.closed(loggedOut);
  const sentAt: number[] = [];
  for (let m = 0; m <= 24 * 60; m += 3) {
    const before = s.codes();
    await s.watch.pairingNeeded(s.requestCode);
    if (s.codes() > before) sentAt.push(m);
    s.advance(3 * MIN);
  }
  assert.deepEqual(sentAt, [0, 30, 150, 510, 1230]);
  assert.equal(s.emails.length, 5);
});

test('the QR-timeout closes of an unpaired socket are not logged or alerted', async () => {
  const s = setup();
  await s.watch.opened();
  s.watch.closed(loggedOut);
  await s.watch.pairingNeeded(s.requestCode);
  for (let i = 0; i < 10; i++) {
    s.watch.closed({ statusCode: 408, reason: '408 timedOut: QR refs attempts ended', loggedOut: false });
    s.advance(20 * MIN);
    await s.watch.tick();
    await s.watch.pairingNeeded(s.requestCode);
  }
  assert.deepEqual(
    s.events.map((e) => e.event),
    ['open', 'close', 'unpaired', 'alert', 'alert', 'alert']
  );
  assert.ok(s.emails.every((e) => e.subject.startsWith('WhatsApp bot unlinked')));
});

test('relinking after a code reports back online and resets the code schedule', async () => {
  const s = setup();
  s.watch.closed(loggedOut);
  await s.watch.pairingNeeded(s.requestCode);
  s.advance(10 * MIN);
  await s.watch.opened();
  assert.equal(s.emails.at(-1)?.subject, 'WhatsApp bot is back online');

  s.watch.closed(loggedOut);
  await s.watch.pairingNeeded(s.requestCode);
  assert.equal(s.codes(), 2);
});

test('a QR on startup (no saved session) counts as unpaired', async () => {
  const s = setup();
  await s.watch.pairingNeeded(s.requestCode);
  assert.equal(s.watch.link.kind, 'unpaired');
  assert.equal(s.codes(), 1);
});

test('without email configured nothing requests a code or throws', async () => {
  const s = setup({ email: false });
  s.watch.closed(loggedOut);
  await s.watch.pairingNeeded(s.requestCode);
  s.advance(60 * MIN);
  await s.watch.tick();
  assert.equal(s.codes(), 0);
});
