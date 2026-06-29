import { Buffer } from 'buffer';
import TcpSocket from 'react-native-tcp-socket';
import { MAX_ZMTP_FRAME_BYTES } from './zmtpCore';

export { CLIENT_GREETING, MAX_ZMTP_FRAME_BYTES, zmtpHandshake } from './zmtpCore';

type Socket = ReturnType<typeof TcpSocket.createConnection>;

const readUint64BE = (buf: Buffer) => {
  let val = 0n;
  for (const byte of buf) {
    val = (val << 8n) + BigInt(byte);
  }
  return Number(val);
};

const writeUint64BE = (value: number) => {
  const buf = Buffer.alloc(8);
  let v = BigInt(value);
  for (let i = 7; i >= 0; i -= 1) {
    buf[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return buf;
};

class BufferQueue {
  private buffer = Buffer.alloc(0);
  private waiters: Array<{ size: number; resolve: (b: Buffer) => void }> = [];

  push(data: Buffer) {
    this.buffer = Buffer.concat([this.buffer, data]);
    this.flush();
  }

  read(size: number) {
    if (this.buffer.length >= size) {
      const out = this.buffer.subarray(0, size);
      this.buffer = this.buffer.subarray(size);
      return Promise.resolve(out);
    }
    return new Promise<Buffer>((resolve) => {
      this.waiters.push({ size, resolve });
    });
  }

  private flush() {
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < this.waiters.length; i += 1) {
        const waiter = this.waiters[i];
        if (this.buffer.length >= waiter.size) {
          const out = this.buffer.subarray(0, waiter.size);
          this.buffer = this.buffer.subarray(waiter.size);
          waiter.resolve(out);
          this.waiters.splice(i, 1);
          changed = true;
          break;
        }
      }
    }
  }
}

export class ZmtpSocket {
  private socket: Socket | null = null;
  private queue = new BufferQueue();

  async connect(host: string, port: number) {
    if (this.socket) return;
    await new Promise<void>((resolve, reject) => {
      const sock = TcpSocket.createConnection({ host, port }, () => undefined);
      this.socket = sock;
      sock.once('connect', () => resolve());
      sock.once('error', (err) => reject(err));
      sock.on('data', (data) => this.queue.push(Buffer.from(data)));
      sock.on('error', (err) => console.warn('socket error', err));
    });
  }

  close() {
    if (!this.socket) return;
    this.socket.destroy();
    this.socket = null;
  }

  write(payload: Buffer) {
    if (!this.socket) throw new Error('socket not connected');
    this.socket.write(payload);
  }

  async readBytes(size: number) {
    return this.queue.read(size);
  }

  sendFrame(payload: Buffer, flags = 0x00) {
    if (payload.length > MAX_ZMTP_FRAME_BYTES) {
      throw new Error('ZMTP frame payload is too large');
    }
    if (payload.length < 256) {
      this.write(Buffer.concat([Buffer.from([flags, payload.length]), payload]));
    } else {
      this.write(Buffer.concat([Buffer.from([flags | 0x02]), writeUint64BE(payload.length), payload]));
    }
  }

  async readFrame() {
    const flagsBuf = await this.readBytes(1);
    const flags = flagsBuf[0];
    let size = 0;
    if (flags & 0x02) {
      const lenBuf = await this.readBytes(8);
      size = readUint64BE(lenBuf);
    } else {
      const lenBuf = await this.readBytes(1);
      size = lenBuf[0];
    }
    if (size > MAX_ZMTP_FRAME_BYTES) {
      throw new Error('ZMTP frame payload is too large');
    }
    const payload = await this.readBytes(size);
    return { flags, payload };
  }
}
