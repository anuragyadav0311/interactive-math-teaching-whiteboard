"""A disposable SMTP relay for tests.

Real socket, real SMTP dialogue, no dependency and no network: the suite needs to
prove that the application's own ``smtplib`` path works end to end, not that a
mock was called. ``aiosmtpd`` would do this too, but adding a package to exercise
forty lines of protocol is a worse trade than writing the forty lines.

It deliberately speaks plaintext only. That is the documented development and
test configuration (``SMTP_ALLOW_PLAINTEXT``), and it means the test proves the
plaintext branch is confined to that mode rather than accidentally reachable in
production — the production rules are covered separately by configuration tests.

``reject`` mode answers the envelope with a transient failure, which is how a
relay that is up but refusing mail behaves: the connection succeeds and the
message does not.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import email
import socketserver
import threading


@dataclass
class ReceivedMessage:
    mail_from: str
    recipients: list[str]
    data: str

    @property
    def parsed(self):
        """The message as the standard library parses it off the wire.

        The bytes on the wire are not the text the recipient reads: a long link
        is soft-wrapped with quoted-printable, so a test that greps ``data``
        directly sees a broken token. Decoding is what a mail client does.
        """
        return email.message_from_string(self.data)

    @property
    def body(self) -> str:
        """The decoded body."""
        payload = self.parsed.get_payload(decode=True)
        if isinstance(payload, bytes):
            return payload.decode(self.parsed.get_content_charset() or "utf-8", "replace")
        return self.parsed.get_payload()

    def header(self, name: str) -> str:
        return str(self.parsed.get(name, ""))


@dataclass
class Relay:
    messages: list[ReceivedMessage] = field(default_factory=list)
    reject: bool = False
    reject_code: int = 451
    connections: int = 0

    def last_message_for(self, recipient: str) -> ReceivedMessage:
        for message in reversed(self.messages):
            if recipient in message.recipients:
                return message
        raise AssertionError(f"no message was delivered to {recipient}")

    def clear(self) -> None:
        self.messages.clear()


class _Handler(socketserver.StreamRequestHandler):
    def handle(self) -> None:  # noqa: C901 - a protocol loop is a protocol loop
        relay: Relay = self.server.relay  # type: ignore[attr-defined]
        relay.connections += 1
        self._send("220 test-relay ESMTP")

        mail_from = ""
        recipients: list[str] = []
        while True:
            line = self.rfile.readline()
            if not line:
                return
            command = line.decode("utf-8", "replace").strip()
            verb = command.split(" ", 1)[0].upper()

            if verb in {"EHLO", "HELO"}:
                self._send("250-test-relay")
                self._send("250 HELP")
            elif verb == "MAIL":
                mail_from = command.partition(":")[2].strip().strip("<>")
                recipients = []
                self._send("250 OK")
            elif verb == "RCPT":
                if relay.reject:
                    self._send(f"{relay.reject_code} 4.7.1 temporarily refusing mail")
                    continue
                recipients.append(command.partition(":")[2].strip().strip("<>"))
                self._send("250 OK")
            elif verb == "DATA":
                self._send("354 End data with <CR><LF>.<CR><LF>")
                chunks: list[str] = []
                while True:
                    chunk = self.rfile.readline()
                    if not chunk or chunk in {b".\r\n", b".\n"}:
                        break
                    chunks.append(chunk.decode("utf-8", "replace"))
                relay.messages.append(
                    ReceivedMessage(mail_from=mail_from, recipients=list(recipients),
                                    data="".join(chunks))
                )
                self._send("250 OK queued")
            elif verb == "RSET":
                mail_from, recipients = "", []
                self._send("250 OK")
            elif verb == "NOOP":
                self._send("250 OK")
            elif verb == "QUIT":
                self._send("221 Bye")
                return
            else:
                self._send("250 OK")

    def _send(self, line: str) -> None:
        self.wfile.write(f"{line}\r\n".encode("utf-8"))


class _Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


class RelayServer:
    """Context manager around a relay listening on a free loopback port."""

    def __init__(self) -> None:
        self.relay = Relay()
        self._server = _Server(("127.0.0.1", 0), _Handler)
        self._server.relay = self.relay  # type: ignore[attr-defined]
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    @property
    def port(self) -> int:
        return self._server.server_address[1]

    @property
    def host(self) -> str:
        return "127.0.0.1"

    def __enter__(self) -> "RelayServer":
        self._thread.start()
        return self

    def __exit__(self, *_: object) -> None:
        self._server.shutdown()
        self._server.server_close()
        self._thread.join(timeout=5)
