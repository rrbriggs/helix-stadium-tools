import assert from 'node:assert/strict';
import test from 'node:test';
import { Buffer } from 'buffer';

import { CLIENT_GREETING, readyPayload, validateGreeting, zmtpHandshake, type ZmtpFrame } from './zmtpCore';

class FakeHandshakeSocket {
  writes: Buffer[] = [];
  sentFrames: Array<{ flags?: number; payload: Buffer }> = [];

  constructor(
    private greeting: Buffer,
    private frame: ZmtpFrame | null = { flags: 0x04, payload: readyPayload('DEALER') }
  ) {}

  write(payload: Buffer) {
    this.writes.push(payload);
  }

  async readBytes(size: number) {
    assert.equal(size, 64);
    return this.greeting;
  }

  sendFrame(payload: Buffer, flags?: number) {
    this.sentFrames.push({ flags, payload });
  }

  async readFrame() {
    return this.frame;
  }
}

test('validateGreeting accepts the expected 64-byte NULL greeting', () => {
  assert.doesNotThrow(() => validateGreeting(CLIENT_GREETING));
});

test('validateGreeting rejects malformed greetings', () => {
  const greeting = Buffer.from(CLIENT_GREETING);
  greeting[12] = 0x78;

  assert.throws(() => validateGreeting(greeting), /invalid ZMTP greeting/);
  assert.throws(() => validateGreeting(Buffer.from('short')), /invalid ZMTP greeting/);
});

test('zmtpHandshake sends client greeting and READY frame', async () => {
  const sock = new FakeHandshakeSocket(CLIENT_GREETING);

  await zmtpHandshake(sock, 'DEALER', Buffer.from(''));

  assert.equal(sock.writes.length, 1);
  assert.deepEqual(sock.writes[0], CLIENT_GREETING);
  assert.equal(sock.sentFrames.length, 1);
  assert.equal(sock.sentFrames[0].flags, 0x04);
  assert.equal(sock.sentFrames[0].payload[0], 5);
  assert.equal(sock.sentFrames[0].payload.subarray(1, 6).toString('ascii'), 'READY');
});

test('zmtpHandshake rejects invalid server greeting', async () => {
  const sock = new FakeHandshakeSocket(Buffer.alloc(64));

  await assert.rejects(() => zmtpHandshake(sock, 'DEALER', Buffer.from('')), /invalid ZMTP greeting/);
});

test('zmtpHandshake requires a server READY command frame', async () => {
  await assert.rejects(() => zmtpHandshake(new FakeHandshakeSocket(CLIENT_GREETING, null), 'DEALER'), /no READY/);

  await assert.rejects(
    () => zmtpHandshake(new FakeHandshakeSocket(CLIENT_GREETING, { flags: 0x00, payload: readyPayload('DEALER') }), 'DEALER'),
    /expected READY/
  );

  await assert.rejects(
    () => zmtpHandshake(new FakeHandshakeSocket(CLIENT_GREETING, { flags: 0x04, payload: Buffer.from([5, ...Buffer.from('ERROR')]) }), 'DEALER'),
    /expected READY/
  );
});
