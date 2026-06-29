"""ZeroMQ ZMTP 3.0 helpers."""
import struct

CLIENT_GREETING = bytes.fromhex(
    "ff00000000000000017f03004e554c4c"
    "00000000000000000000000000000000"
    "00000000000000000000000000000000"
    "00000000000000000000000000000000"
)
MAX_ZMTP_FRAME_BYTES = 8 * 1024 * 1024


def _validate_greeting(greeting: bytes):
    if (
        len(greeting) != 64
        or greeting[0] != 0xFF
        or greeting[9] != 0x7F
        or greeting[12:16] != b"NULL"
    ):
        raise ConnectionError("invalid ZMTP greeting from server")


def _command_name(payload: bytes):
    if not payload:
        return None
    size = payload[0]
    if 1 + size > len(payload):
        return None
    try:
        return payload[1:1 + size].decode("ascii")
    except UnicodeDecodeError:
        return None


class ZMTPStream:
    def __init__(self, sock):
        self.sock = sock
        self.buf = b""

    def send_frame(self, payload: bytes, flags: int = 0x00):
        if len(payload) > MAX_ZMTP_FRAME_BYTES:
            raise ValueError("ZMTP frame payload is too large")
        if len(payload) < 256:
            frame = bytes([flags, len(payload)]) + payload
        else:
            frame = bytes([flags | 0x02]) + struct.pack(">Q", len(payload)) + payload
        self.sock.sendall(frame)

    def recv_frame(self):
        while True:
            if len(self.buf) >= 2:
                flags = self.buf[0]
                if flags & 0x02:
                    if len(self.buf) < 9:
                        pass
                    else:
                        size = int.from_bytes(self.buf[1:9], "big")
                        if size > MAX_ZMTP_FRAME_BYTES:
                            raise ConnectionError("ZMTP frame payload is too large")
                        off = 9
                        if len(self.buf) >= off + size:
                            payload = self.buf[off:off+size]
                            self.buf = self.buf[off+size:]
                            return flags, payload
                else:
                    size = self.buf[1]
                    if size > MAX_ZMTP_FRAME_BYTES:
                        raise ConnectionError("ZMTP frame payload is too large")
                    off = 2
                    if len(self.buf) >= off + size:
                        payload = self.buf[off:off+size]
                        self.buf = self.buf[off+size:]
                        return flags, payload
            try:
                data = self.sock.recv(4096)
            except TimeoutError:
                return None, None
            if not data:
                return None, None
            self.buf += data


def recv_exact(sock, size: int) -> bytes:
    buf = b""
    while len(buf) < size:
        chunk = sock.recv(size - len(buf))
        if not chunk:
            raise ConnectionError("socket closed during handshake")
        buf += chunk
    return buf


def zmtp_ready_payload(socket_type: str, identity: bytes | None):
    payload = bytes([len("READY")]) + b"READY"
    payload += bytes([len("Socket-Type")]) + b"Socket-Type"
    payload += struct.pack(">I", len(socket_type)) + socket_type.encode()
    if identity is not None:
        payload += bytes([len("Identity")]) + b"Identity"
        payload += struct.pack(">I", len(identity)) + identity
    return payload


def zmtp_handshake(stream: ZMTPStream, socket_type: str, identity: bytes | None):
    stream.sock.sendall(CLIENT_GREETING)
    greeting = recv_exact(stream.sock, 64)
    _validate_greeting(greeting)
    ready = zmtp_ready_payload(socket_type, identity)
    stream.send_frame(ready, flags=0x04)
    flags, payload = stream.recv_frame()
    if flags is None:
        raise ConnectionError("no READY from server")
    if payload is None or not flags & 0x04 or _command_name(payload) != "READY":
        raise ConnectionError("expected READY from server")
