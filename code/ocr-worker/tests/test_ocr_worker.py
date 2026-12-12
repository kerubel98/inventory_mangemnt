import base64
import json
import struct
import threading
import unittest
import urllib.error
import urllib.request
import zlib

from pipeline import (
    SecurityQuarantineError,
    compute_dhash_64,
    hamming_distance_64,
    process_receipt_bytes,
    validate_magic_bytes,
)
from worker import create_server


def make_test_png(width: int = 16, height: int = 16, shift: int = 0) -> bytes:
    def chunk(ctype: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(ctype + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0)
    raw_rows = bytearray()
    for y in range(height):
        raw_rows.append(0)  # filter type 0
        for x in range(width):
            raw_rows.append(((x * 16 + y * 8 + shift) % 256))
    idat = zlib.compress(bytes(raw_rows))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


class OcrWorkerTests(unittest.TestCase):
    def test_magic_bytes_and_quarantine_ac_img_02(self) -> None:
        png = make_test_png()
        self.assertEqual(validate_magic_bytes(png), "image/png")
        with self.assertRaises(SecurityQuarantineError):
            validate_magic_bytes(b"MZ_EXECUTABLE_PAYLOAD")

    def test_dhash_similarity_detects_rephoto_ac_img_01(self) -> None:
        png1 = make_test_png(shift=0)
        png2 = make_test_png(shift=1)
        h1 = compute_dhash_64(png1)
        h2 = compute_dhash_64(png2)
        self.assertEqual(len(h1), 16)
        self.assertLessEqual(hamming_distance_64(h1, h2), 6)

    def test_http_process_receipt_and_health(self) -> None:
        server = create_server("127.0.0.1", 0)
        port = server.server_address[1]
        t = threading.Thread(target=server.serve_forever, daemon=True)
        t.start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/health/ready") as resp:
                self.assertEqual(resp.status, 200)

            payload = json.dumps({
                "imageBase64": base64.b64encode(make_test_png()).decode("ascii"),
                "clientOcrHint": "Telebirr ETB 500.00 Ref TB123",
            }).encode("utf-8")
            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/process-receipt",
                data=payload,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(data["mimeType"], "image/png")
                self.assertEqual(len(data["sha256"]), 64)
                self.assertEqual(len(data["perceptualHash"]), 16)

            bad_payload = json.dumps({
                "imageBase64": base64.b64encode(b"NOT_AN_IMAGE").decode("ascii"),
            }).encode("utf-8")
            bad_req = urllib.request.Request(
                f"http://127.0.0.1:{port}/process-receipt",
                data=bad_payload,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(bad_req)
            self.assertEqual(ctx.exception.code, 422)
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
