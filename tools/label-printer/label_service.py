"""Local label print service for a TSC TTP-244 Pro (203 dpi, 40 x 25 mm labels).

Listens on 127.0.0.1 only. The CMMS web app (https://cmms.sugidigital.org) calls it
from the browser to print spare-part QR labels as raw TSPL.

Endpoints
  GET  /health -> {"ok": true, "printer": "<name>", "online": true|false}
  POST /print  -> {"part_code": "S-ME-RF-GENL-B004", "qty": 1}
                  optional "url" to override the QR link,
                  optional "items": [{"part_code": ..., "qty": ..., "url": ...}, ...] for a batch
"""

from __future__ import annotations

import json
import logging
import os
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from logging.handlers import RotatingFileHandler
from pathlib import Path
from threading import Lock
from typing import Any

APP_NAME = "CMMS Label Service"
VERSION = "1.0.0"

PART_CODE_RE = re.compile(r"^[A-Z0-9\-]{1,40}$")
MAX_QTY = 100
MAX_ITEMS = 200
MAX_BODY_BYTES = 64 * 1024

DEFAULT_CONFIG: dict[str, Any] = {
    "printer_name": "TSC TTP-244 Pro",
    "host": "127.0.0.1",
    "port": 9123,
    "allowed_origin": "https://cmms.sugidigital.org",
    "url_template": "https://cmms.sugidigital.org/spare-parts/issue/{PART_CODE}",
    "print_token": "",
    "log_file": "label_service.log",
    "label": {
        "width_mm": 40,
        "height_mm": 25,
        "gap_mm": 3,
        "direction": 1,
        "qr_x": 10,
        "qr_y": 10,
        "qr_ecc": "L",
        "qr_cell_width": 4,
        "text_x": 10,
        "text_y": 150,
        "text_font": "2",
        "text_x_mul": 1,
        "text_y_mul": 1,
        "speed": 4,
        "density": 8,
    },
}


def app_dir() -> Path:
    """Folder next to the .exe when frozen by PyInstaller, else next to this file."""
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


def load_config(path: Path | None = None) -> dict[str, Any]:
    path = path or app_dir() / "config.json"
    config = json.loads(json.dumps(DEFAULT_CONFIG))
    if path.exists():
        with path.open("r", encoding="utf-8-sig") as handle:
            user = json.load(handle)
        label = {**config["label"], **(user.get("label") or {})}
        config.update(user)
        config["label"] = label
    else:
        path.write_text(json.dumps(DEFAULT_CONFIG, indent=2) + "\n", encoding="utf-8")
    return config


# ---------------------------------------------------------------- validation


class JobError(ValueError):
    """Bad input from the caller (HTTP 400)."""


def _clean_text(name: str, value: Any, limit: int) -> str:
    if not isinstance(value, str):
        raise JobError(f"{name} must be a string")
    if '"' in value or "\r" in value or "\n" in value:
        raise JobError(f"{name} must not contain double quotes or newlines")
    if not value or len(value) > limit:
        raise JobError(f"{name} must be 1-{limit} characters")
    if any(ord(ch) < 32 or ord(ch) > 126 for ch in value):
        raise JobError(f"{name} must be plain ASCII")
    return value


def validate_item(raw: Any, config: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise JobError("each item must be an object")
    part_code = _clean_text("part_code", raw.get("part_code"), 40)
    if not PART_CODE_RE.match(part_code):
        raise JobError("part_code must match ^[A-Z0-9-]{1,40}$")

    qty = raw.get("qty", 1)
    if isinstance(qty, bool) or not isinstance(qty, int) or not 1 <= qty <= MAX_QTY:
        raise JobError(f"qty must be a whole number 1-{MAX_QTY}")

    if raw.get("url") is not None:
        url = _clean_text("url", raw["url"], 300)
        if not url.startswith(("https://", "http://")):
            raise JobError("url must start with http:// or https://")
    else:
        url = config["url_template"].replace("{PART_CODE}", part_code)
    return {"part_code": part_code, "qty": qty, "url": url}


def parse_job(body: Any, config: dict[str, Any]) -> list[dict[str, Any]]:
    if not isinstance(body, dict):
        raise JobError("body must be a JSON object")
    if "items" in body:
        items = body["items"]
        if not isinstance(items, list) or not items:
            raise JobError("items must be a non-empty list")
        if len(items) > MAX_ITEMS:
            raise JobError(f"at most {MAX_ITEMS} items per batch")
        return [validate_item(item, config) for item in items]
    return [validate_item(body, config)]


# ---------------------------------------------------------------- TSPL


def build_tspl(item: dict[str, Any], label: dict[str, Any]) -> str:
    lines = [
        f"SIZE {label['width_mm']} mm,{label['height_mm']} mm",
        f"GAP {label['gap_mm']} mm,0 mm",
        f"SPEED {label['speed']}",
        f"DENSITY {label['density']}",
        f"DIRECTION {label['direction']}",
        "REFERENCE 0,0",
        "CLS",
        f'QRCODE {label["qr_x"]},{label["qr_y"]},{label["qr_ecc"]},{label["qr_cell_width"]},A,0,"{item["url"]}"',
        f'TEXT {label["text_x"]},{label["text_y"]},"{label["text_font"]}",0,{label["text_x_mul"]},{label["text_y_mul"]},"{item["part_code"]}"',
        f"PRINT {item['qty']},1",
    ]
    return "\r\n".join(lines) + "\r\n"


def build_job_tspl(items: list[dict[str, Any]], label: dict[str, Any]) -> bytes:
    return "".join(build_tspl(item, label) for item in items).encode("ascii")


# ---------------------------------------------------------------- printer

_print_lock = Lock()

# PRINTER_STATUS_* flags that mean the printer cannot print right now.
_BAD_STATUS = (
    0x00000002  # ERROR
    | 0x00000008  # PAPER_JAM
    | 0x00000010  # PAPER_OUT
    | 0x00000080  # OFFLINE
    | 0x00000400  # NOT_AVAILABLE
    | 0x00400000  # DOOR_OPEN
    | 0x00001000  # USER_INTERVENTION
)
_PRINTER_ATTRIBUTE_WORK_OFFLINE = 0x00000400


def printer_online(name: str) -> bool:
    """Best effort. Windows often cannot tell that a USB printer is off, so
    online=true means "queue exists and is not paused/offline", not "light is green"."""
    try:
        import win32print  # type: ignore
    except ImportError:
        return False
    try:
        handle = win32print.OpenPrinter(name)
    except Exception:
        return False
    try:
        info = win32print.GetPrinter(handle, 2)
        if info["Status"] & _BAD_STATUS:
            return False
        if info["Attributes"] & _PRINTER_ATTRIBUTE_WORK_OFFLINE:
            return False
        return True
    except Exception:
        return False
    finally:
        win32print.ClosePrinter(handle)


def send_raw(name: str, data: bytes, doc_name: str = "CMMS Label") -> None:
    import win32print  # type: ignore

    with _print_lock:
        handle = win32print.OpenPrinter(name)
        try:
            win32print.StartDocPrinter(handle, 1, (doc_name, None, "RAW"))
            try:
                win32print.StartPagePrinter(handle)
                written = win32print.WritePrinter(handle, data)
                win32print.EndPagePrinter(handle)
            finally:
                win32print.EndDocPrinter(handle)
        finally:
            win32print.ClosePrinter(handle)
    if written != len(data):
        raise OSError(f"printer accepted {written} of {len(data)} bytes")


# ---------------------------------------------------------------- HTTP


def make_handler(config: dict[str, Any], log: logging.Logger):
    allowed_origin = config["allowed_origin"]
    token = str(config.get("print_token") or "")

    class Handler(BaseHTTPRequestHandler):
        server_version = f"CMMSLabel/{VERSION}"

        def log_message(self, fmt: str, *args: Any) -> None:  # quiet default stderr log
            log.debug("%s %s", self.address_string(), fmt % args)

        def _cors(self) -> None:
            origin = self.headers.get("Origin")
            if origin == allowed_origin:
                self.send_header("Access-Control-Allow-Origin", allowed_origin)
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Print-Token")
                self.send_header("Access-Control-Allow-Private-Network", "true")
                self.send_header("Access-Control-Max-Age", "600")

        def _json(self, status: int, payload: dict[str, Any]) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self._cors()
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _origin_ok(self) -> bool:
            # No Origin = local tool such as test_print.py or curl. A browser always
            # sends Origin on these requests, so other websites are refused here.
            origin = self.headers.get("Origin")
            return origin is None or origin == allowed_origin

        def _token_ok(self) -> bool:
            return not token or self.headers.get("X-Print-Token", "") == token

        def do_OPTIONS(self) -> None:
            if self.headers.get("Origin") != allowed_origin:
                self.send_response(403)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            self.send_response(204)
            self._cors()
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self) -> None:
            if not self._origin_ok():
                return self._json(403, {"ok": False, "error": "origin not allowed"})
            if self.path.split("?")[0] != "/health":
                return self._json(404, {"ok": False, "error": "not found"})
            name = config["printer_name"]
            self._json(200, {"ok": True, "printer": name, "online": printer_online(name), "version": VERSION})

        def do_POST(self) -> None:
            if not self._origin_ok():
                return self._json(403, {"ok": False, "error": "origin not allowed"})
            if self.path.split("?")[0] != "/print":
                return self._json(404, {"ok": False, "error": "not found"})
            if not self._token_ok():
                log.warning("print rejected: bad or missing X-Print-Token")
                return self._json(401, {"ok": False, "error": "invalid print token"})

            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = -1
            if length <= 0 or length > MAX_BODY_BYTES:
                return self._json(400, {"ok": False, "error": "missing or oversized body"})
            try:
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                items = parse_job(body, config)
            except (UnicodeDecodeError, json.JSONDecodeError):
                return self._json(400, {"ok": False, "error": "body must be JSON"})
            except JobError as error:
                log.info("print rejected: %s", error)
                return self._json(400, {"ok": False, "error": str(error)})

            summary = ", ".join(f"{item['part_code']} x{item['qty']}" for item in items)
            labels = sum(item["qty"] for item in items)
            try:
                send_raw(config["printer_name"], build_job_tspl(items, config["label"]))
            except Exception as error:  # pywin32 raises pywintypes.error
                log.error("print FAILED [%s]: %s", summary, error)
                return self._json(500, {"ok": False, "error": f"printer error: {error}"})
            log.info("print OK [%s] (%d labels)", summary, labels)
            self._json(200, {"ok": True, "printed": labels, "items": len(items)})

    return Handler


def setup_logging(config: dict[str, Any]) -> logging.Logger:
    log = logging.getLogger("label_service")
    log.setLevel(logging.INFO)
    log_path = Path(config["log_file"])
    if not log_path.is_absolute():
        log_path = app_dir() / log_path
    file_handler = RotatingFileHandler(log_path, maxBytes=1_000_000, backupCount=3, encoding="utf-8")
    file_handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    log.addHandler(file_handler)
    if sys.stderr is not None:  # None in a --noconsole PyInstaller build
        log.addHandler(logging.StreamHandler())
    return log


def main() -> None:
    config = load_config()
    log = setup_logging(config)
    host = config["host"]
    if host not in ("127.0.0.1", "localhost", "::1"):
        log.warning("host %s is not loopback; forcing 127.0.0.1", host)
        host = "127.0.0.1"
    server = ThreadingHTTPServer((host, int(config["port"])), make_handler(config, log))
    log.info("%s %s on http://%s:%s -> printer '%s' (pid %d)", APP_NAME, VERSION, host, config["port"], config["printer_name"], os.getpid())
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
