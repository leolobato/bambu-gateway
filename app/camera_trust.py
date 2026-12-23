"""Bind the actual P2S media socket to the printer's authenticated TLS identity."""

from __future__ import annotations

import asyncio
import hashlib
import socket
import ssl
from datetime import datetime, timezone
from pathlib import Path

from cryptography import x509
from pydantic import BaseModel

from app.hls_camera import private_address

_CA = Path(__file__).resolve().parents[1] / "tools/bambu_cloud_host/certs/bbl_printer_ca.cer"
if not _CA.is_file():  # Installed by the Gateway Dockerfile.
    _CA = Path("/usr/local/share/ca-certificates/bbl_printer_ca.pem")


class TrustError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status


class Certificate(BaseModel):
    serial: str
    issuer: str
    fingerprint: str
    valid_from: datetime
    expires_at: datetime


def _connect(ip: str, port: int, context: ssl.SSLContext) -> ssl.SSLSocket:
    with socket.create_connection((ip, port), timeout=2.5) as raw:
        return context.wrap_socket(raw, server_hostname=ip)


def verified_socket(ip: str, serial: str) -> ssl.SSLSocket:
    """Return an authenticated media socket. Send no application bytes on either port."""
    if not private_address(ip) or not serial:
        raise TrustError(404, "Camera unavailable.")
    try:
        # Port 8883 supplies the intermediate that the camera may omit.
        # Only the bundled printer CAs are trusted. The serial identifies the
        # device, so the LAN address is never used as its certificate name.
        printer = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        printer.check_hostname = False
        printer.load_verify_locations(cafile=str(_CA))
        with _connect(ip, 8883, printer) as peer:
            der = peer.getpeercert(binary_form=True)
        cert = x509.load_der_x509_certificate(der)
        names = cert.subject.get_attributes_for_oid(x509.NameOID.COMMON_NAME)
        if len(names) != 1 or names[0].value != serial:
            raise TrustError(409, "The certificate does not match this printer’s serial number.")

        # Require the identical authenticated leaf on the socket that will carry RTSP.
        # Never reconnect between this check and sending the first RTSP request.
        camera = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        camera.check_hostname = False
        camera.verify_mode = ssl.CERT_NONE
        sock = _connect(ip, 322, camera)
        try:
            if sock.getpeercert(binary_form=True) != der:
                raise TrustError(409, "The camera and printer presented different certificates.")
            if not cert.not_valid_before_utc <= datetime.now(timezone.utc) <= cert.not_valid_after_utc:
                raise TrustError(409, "The camera certificate is outside its validity dates.")
            sock.settimeout(5)
            return sock
        except BaseException:
            sock.close()
            raise
    except (ssl.SSLError, ValueError) as exc:
        raise TrustError(409, "Could not verify the Bambu certificate. Check its dates and issuer.") from exc
    except OSError as exc:
        raise TrustError(503, "Check the printer’s LAN address and access to ports 8883 and 322.") from exc


def _details(ip: str, serial: str) -> Certificate:
    with verified_socket(ip, serial) as sock:
        der = sock.getpeercert(binary_form=True)
    cert = x509.load_der_x509_certificate(der)
    return Certificate(serial=serial, issuer=cert.issuer.rfc4514_string(),
                       fingerprint=hashlib.sha256(der).hexdigest(),
                       valid_from=cert.not_valid_before_utc, expires_at=cert.not_valid_after_utc)


async def inspect(ip: str, serial: str) -> Certificate:
    return await asyncio.to_thread(_details, ip, serial)
