"""One pinned P2S connection, video only. No URLs or credentials in libav.

The only outbound socket is owned by this module. Handle the narrow interleaved
RTP subset here because libav's RTSP client can follow redirects and its TLS
verification options depend on the build. Reject other transports and codecs.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import io
import json
import re
import socket
import ssl
import struct
import sys
from datetime import datetime, timezone
from fractions import Fraction
from itertools import chain
from urllib.request import (
    HTTPDigestAuthHandler, Request, parse_http_list, parse_keqv_list,
)

from cryptography import x509

from app.hls_camera import MAX_ASSET, Source, private_address

PATH = "/streaming/live/1"
START = b"\x00\x00\x00\x01"
CLOCK = Fraction(1, 90000)


class InvalidVideo(Exception):
    pass


class VerificationError(Exception):
    pass


class Discontinuity(Exception):
    pass


def pinned_socket(source: Source):
    if not private_address(source.ip):
        raise VerificationError
    # Per-serial leaf pin replaces public PKI on this socket only. Do not send
    # even an RTSP request until identity and validity have both been checked.
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE
    with socket.create_connection((source.ip, 322), timeout=5) as raw:
        sock = context.wrap_socket(raw, server_hostname=source.ip)
    try:
        der = sock.getpeercert(binary_form=True)
        if not hmac.compare_digest(hashlib.sha256(der).hexdigest(), source.pin):
            raise VerificationError
        cert = x509.load_der_x509_certificate(der)
        if not cert.not_valid_before_utc <= datetime.now(timezone.utc) <= cert.not_valid_after_utc:
            raise VerificationError
        return sock
    except BaseException:
        sock.close()
        raise


def read_exact(stream, length):
    data = stream.read(length)
    if len(data) != length:
        raise EOFError
    return data


def interleaved_packet(stream):
    magic, channel, size = struct.unpack(">BBH", read_exact(stream, 4))
    if magic != 36 or channel not in (0, 1) or not size:
        raise InvalidVideo
    return channel, read_exact(stream, size)


def response(stream, early=None):
    # Some P2S firmware sends interleaved media before the PLAY response.
    # Keep the first picture intact, but only consume it after PLAY succeeds.
    if early is not None:
        size = 0
        while stream.peek(1)[:1] == b"$":
            if len(early) >= 64:
                raise InvalidVideo
            channel, packet = interleaved_packet(stream)
            size += len(packet)
            if size > 1024 * 1024:
                raise InvalidVideo
            early.append((channel, packet))
    status = stream.readline(1024).split()
    if len(status) < 2 or status[0] != b"RTSP/1.0":
        raise InvalidVideo
    headers = {}
    for _ in range(64):
        line = stream.readline(8192)
        if line == b"\r\n":
            break
        if not line.endswith(b"\r\n"):
            raise EOFError
        key, value = line.decode("ascii").strip().split(":", 1)
        headers[key.lower()] = value.strip()
    else:
        raise InvalidVideo
    size = int(headers.get("content-length", 0))
    if not 0 <= size <= 65536:
        raise InvalidVideo
    return int(status[1]), headers, read_exact(stream, size)


class Camera:
    def __init__(self, source: Source, sock, stream):
        self.base = f"rtsps://{source.ip}:322{PATH}"
        self.sock = sock
        self.stream = stream
        self.digest = HTTPDigestAuthHandler()
        self.password = source.access_code
        self.challenge = None
        self.seq = 0
        self.early = []

    def request(self, method, url, extra):
        for attempt in range(2):
            self.seq += 1
            msg = f"{method} {url} RTSP/1.0\r\nCSeq: {self.seq}\r\n{extra}\r\n"
            if self.challenge:
                req = Request(url, method=method)
                req.selector = url  # RTSP Digest uses an absolute request URI
                auth = self.digest.get_authorization(req, self.challenge)
                if not auth or "\r" in auth or "\n" in auth:
                    raise PermissionError
                msg += f"Authorization: Digest {auth}\r\n"
            self.sock.sendall((msg + "\r\n").encode("ascii"))
            self.early.clear()
            code, headers, body = response(self.stream, self.early if method == "PLAY" else None)
            if int(headers["cseq"]) != self.seq:
                raise InvalidVideo
            if code == 200:
                return headers, body
            if 300 <= code < 400:
                raise VerificationError
            if code != 401:
                if code == 403:
                    raise PermissionError
                raise ConnectionError
            challenge = headers.get("www-authenticate", "")
            if attempt or not challenge.lower().startswith("digest "):
                raise PermissionError
            self.challenge = parse_keqv_list(parse_http_list(challenge[7:]))
            self.digest.add_password(self.challenge["realm"], self.base, "bblp", self.password)

    def play(self):
        _, sdp = self.request("DESCRIBE", self.base, "Accept: application/sdp")
        video = next((part for part in re.split(r"(?m)^m=", sdp.decode("ascii"))
                      if part.startswith("video ")), "")
        codec = re.search(r"(?im)^a=rtpmap:(\d+) H264/90000\s*$", video)
        control = re.search(r"(?m)^a=control:(\S+)", video)
        if not codec or not control:
            raise InvalidVideo
        track = control[1].removeprefix(self.base + "/")
        if not re.fullmatch(r"[A-Za-z0-9_.=-]{1,96}", track) or track in (".", ".."):
            raise VerificationError
        headers, _ = self.request("SETUP", self.base + "/" + track,
                                  "Transport: RTP/AVP/TCP;unicast;interleaved=0-1")
        session = headers["session"].split(";")[0]
        if (not re.fullmatch(r"[\w.-]+", session)
                or "interleaved=0-1" not in headers["transport"].lower()):
            raise InvalidVideo
        self.request("PLAY", self.base, f"Session: {session}")
        params = re.search(r"sprop-parameter-sets=([a-zA-Z0-9/+=,]+)", video)
        initial = [base64.b64decode(s, validate=True) for s in params[1].split(",")] if params else []
        return units(self.stream, int(codec[1]), initial, self.early)


def rtp(stream, payload_type, early=()):
    previous = None
    for channel, packet in chain(early, iter(lambda: interleaved_packet(stream), None)):
        if channel == 1:  # RTCP
            continue
        flags, kind, seq, timestamp, ssrc = struct.unpack_from(">BBHII", packet)
        if flags >> 6 != 2 or kind & 127 != payload_type:
            raise InvalidVideo
        if previous and previous != (ssrc, seq):
            raise Discontinuity
        previous = (ssrc, (seq+1) % 65536)
        offset = 12 + 4 * (flags & 15)
        if flags & 16:
            offset += 4 + 4 * struct.unpack_from(">H", packet, offset + 2)[0]
        end = len(packet) - (packet[-1] if flags & 32 else 0)
        if offset >= end:
            raise InvalidVideo
        yield timestamp, bool(kind & 128), packet[offset:end]


def units(stream, payload_type, initial, early=()):
    """RFC 6184 non-interleaved H.264. Yield one Annex B access unit per marker."""
    params = {}
    nals = list(initial)
    fragment = bytearray()
    total = 0
    last = first = None
    timestamp = None
    for stamp, marker, payload in rtp(stream, payload_type, early):
        if timestamp is not None and timestamp != stamp:
            raise Discontinuity
        timestamp = stamp
        total += len(payload)
        if total > MAX_ASSET:
            raise InvalidVideo
        kind = payload[0] & 31
        if kind == 28:  # FU-A
            if len(payload) < 3 or bool(payload[1] & 128) == bool(fragment):
                raise InvalidVideo
            if not fragment:
                fragment.append((payload[0] & 224) | (payload[1] & 31))
            fragment.extend(payload[2:])
            if payload[1] & 64:
                nals.append(bytes(fragment))
                fragment.clear()
        elif fragment:
            raise InvalidVideo
        elif kind == 24:  # STAP-A
            pos = 1
            while pos < len(payload):
                size = struct.unpack_from(">H", payload, pos)[0]
                pos += 2
                if not size or pos + size > len(payload):
                    raise InvalidVideo
                nals.append(payload[pos:pos+size])
                pos += size
        elif 1 <= kind <= 23:
            nals.append(payload)
        else:
            raise InvalidVideo
        if not marker:
            continue
        if fragment:
            raise InvalidVideo
        picture = []
        key = False
        for nal in nals:
            typ = nal[0] & 31
            if typ in (7, 8):
                if first is not None and params[typ] != nal:
                    raise Discontinuity
                params[typ] = nal
            elif typ in (1, 5):
                key |= typ == 5
                picture.append(START + nal)
            # Discard non-picture metadata including SEI and user data.
        nals.clear()
        timestamp = None
        total = 0
        if not picture:
            continue
        if first is None:
            if not key or len(params) != 2:
                continue
            first = stamp
            last = 0
            prefix = START + params[7] + START + params[8]
        else:
            delta = (stamp - first - last) % (2**32)
            if not 0 < delta <= 90000:  # no inferred decode times for B frames
                raise Discontinuity
            last += delta
            prefix = b""
        yield last, key, prefix + b"".join(picture)


class ObjectWriter(io.BytesIO):
    """PyAV custom I/O. Only transfer a complete closed object to the parent."""

    def __init__(self, url, flags, options):
        super().__init__()
        self.name = url.removeprefix("mem://live/")

    def write(self, data):
        if self.tell() + len(data) > MAX_ASSET:
            raise MemoryError
        return super().write(data)

    def close(self):
        if not self.closed:
            with self.getbuffer() as data:
                sys.stdout.buffer.write(f"{self.name} {len(data)}\n".encode())
                sys.stdout.buffer.write(data)
                sys.stdout.buffer.flush()
        super().close()


def remux(av, frames):
    """Probe one IDR for the stream template. Copy compressed RTP access units."""
    previous = next(frames)
    with av.open(io.BytesIO(previous[2]), format="h264") as probe, av.open(
        "mem://live/index.m3u8", "w", format="hls", io_open=ObjectWriter,
        # P2S keyframes can be about 998 ms apart. A hard 1 s minimum
        # doubles the first segment and changes TARGETDURATION when it
        # expires. Cut on the first nearby IDR without retiming packets.
        options={"hls_time": "0.95", "hls_segment_type": "fmp4", "hls_list_size": "6",
                 "hls_segment_filename": "mem://live/%d.m4s",
                 "hls_flags": "independent_segments+program_date_time+omit_endlist"},
    ) as output:
        video = probe.streams.video[0]
        if (not video.width or not video.height or video.pix_fmt != "yuv420p"
                or video.has_b_frames or video.profile not in
                {"Constrained Baseline", "Baseline", "Main", "High"}):
            raise InvalidVideo
        stream = output.add_stream_from_template(video)
        stream.time_base = CLOCK  # keep the native 90 kHz RTP timing in fMP4
        last_key = 0
        for current in frames:
            pts, key, data = previous
            if key:
                last_key = pts
            if current[0] - last_key > 3 * 90000:
                raise InvalidVideo
            packet = av.Packet(data)
            packet.stream = stream
            packet.time_base = CLOCK
            packet.pts = packet.dts = pts
            packet.duration = current[0] - pts
            packet.is_keyframe = key
            output.mux(packet)
            previous = current


def main():
    if sys.platform != "win32":
        import resource
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    try:
        import av
        av.logging.set_level(av.logging.PANIC)
    except (ImportError, OSError):
        return 5
    try:
        source = Source(**json.load(sys.stdin))
        with pinned_socket(source) as sock, sock.makefile("rb") as stream:
            print("ready", flush=True)
            remux(av, Camera(source, sock, stream).play())
    except PermissionError:
        return 2
    except (VerificationError, ssl.SSLError):
        return 3
    except (InvalidVideo, KeyError, IndexError, ValueError, struct.error):
        return 4
    except MemoryError:
        return 6
    except Exception:
        return 1
    return 1


if __name__ == "__main__":
    sys.exit(main())
