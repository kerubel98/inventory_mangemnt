"""
Stateless HTTP server for EIMPS Python OCR, QR Re-Decode, and Perceptual Hash Worker.
"""
from __future__ import annotations

import base64
import json
import os
import signal
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from pipeline import SecurityQuarantineError, process_receipt_bytes


class OcrWorkerHandler(BaseHTTPRequestHandler):
    def _send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path == "/health/live":
            self._send_json(200, {"status": "alive", "service": "eimps-ocr-worker"})
            return
        if self.path == "/health/ready":
            self._send_json(200, {"status": "ready", "service": "eimps-ocr-worker"})
            return
        self._send_json(404, {"error": "NOT_FOUND"})

    def do_POST(self) -> None:
        if self.path != "/process-receipt":
            self._send_json(404, {"error": "NOT_FOUND"})
            return
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length)
        try:
            body = json.loads(raw.decode("utf-8"))
            img_bytes = base64.b64decode(body["imageBase64"], validate=True)
            hint = str(body.get("clientOcrHint", ""))
            result = process_receipt_bytes(img_bytes, client_ocr_hint=hint)
            self._send_json(
                200,
                {
                    "mimeType": result.mime_type,
                    "sha256": result.sha256,
                    "perceptualHash": result.perceptual_hash,
                    "qrRaw": result.qr_raw,
                    "rawOcrText": result.raw_ocr_text,
                    "confidence": result.confidence,
                    "enginesUsed": result.engines_used,
                },
            )
        except SecurityQuarantineError as exc:
            self._send_json(422, {"error": str(exc), "quarantined": True})
        except Exception as exc:
            self._send_json(400, {"error": str(exc)})

    def log_message(self, format: str, *args: object) -> None:
        # Suppress PII-risky default HTTP access logs
        return


def create_server(host: str = "0.0.0.0", port: int = 8100) -> ThreadingHTTPServer:
    return ThreadingHTTPServer((host, port), OcrWorkerHandler)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8100"))
    server = create_server(port=port)

    def _shutdown(_signum: int, _frame: object) -> None:
        server.shutdown()
        sys.exit(0)

    signal.signal(signal.SIGTERM, _shutdown)
    signal.signal(signal.SIGINT, _shutdown)
    print(f"[EIMPS OCR Worker] listening on :{port}", flush=True)
    server.serve_forever()
