import { Buffer } from 'buffer';

export const CLIENT_GREETING = Buffer.from(
  'ff00000000000000017f03004e554c4c' +
    '00000000000000000000000000000000' +
    '00000000000000000000000000000000' +
    '00000000000000000000000000000000',
  'hex'
);
export const MAX_ZMTP_FRAME_BYTES = 8 * 1024 * 1024;

export type ZmtpFrame = {
  flags: number;
  payload: Buffer;
};

export type ZmtpHandshakeSocket = {
  write(payload: Buffer): void;
  readBytes(size: number): Promise<Buffer>;
  sendFrame(payload: Buffer, flags?: number): void;
  readFrame(): Promise<ZmtpFrame | null>;
};

export const validateGreeting = (greeting: Buffer) => {
  if (
    greeting.length !== 64 ||
    greeting[0] !== 0xff ||
    greeting[9] !== 0x7f ||
    !greeting.subarray(12, 16).equals(Buffer.from('NULL', 'ascii'))
  ) {
    throw new Error('invalid ZMTP greeting from server');
  }
};

const commandName = (payload: Buffer) => {
  if (payload.length === 0) return null;
  const size = payload[0];
  if (1 + size > payload.length) return null;
  const name = payload.subarray(1, 1 + size);
  for (const byte of name) {
    if (byte > 0x7f) return null;
  }
  return name.toString('ascii');
};

export const readyPayload = (socketType: string, identity?: Buffer | null) => {
  const parts: Buffer[] = [];
  const ready = Buffer.from('READY', 'utf8');
  parts.push(Buffer.from([ready.length]), ready);

  const socketKey = Buffer.from('Socket-Type', 'utf8');
  parts.push(Buffer.from([socketKey.length]), socketKey);
  const st = Buffer.from(socketType, 'utf8');
  const stLen = Buffer.alloc(4);
  stLen.writeUInt32BE(st.length, 0);
  parts.push(stLen, st);

  if (identity) {
    const idKey = Buffer.from('Identity', 'utf8');
    parts.push(Buffer.from([idKey.length]), idKey);
    const idLen = Buffer.alloc(4);
    idLen.writeUInt32BE(identity.length, 0);
    parts.push(idLen, identity);
  }

  return Buffer.concat(parts);
};

export const zmtpHandshake = async (
  sock: ZmtpHandshakeSocket,
  socketType: 'SUB' | 'DEALER',
  identity?: Buffer | null
) => {
  sock.write(CLIENT_GREETING);
  const greeting = await sock.readBytes(64);
  validateGreeting(greeting);
  const ready = readyPayload(socketType, identity ?? undefined);
  sock.sendFrame(ready, 0x04);
  const frame = await sock.readFrame();
  if (!frame) {
    throw new Error('no READY from server');
  }
  if (!(frame.flags & 0x04) || commandName(frame.payload) !== 'READY') {
    throw new Error('expected READY from server');
  }
};
