import csv
import io
import json
import mimetypes
import os
import sys
import threading
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import db

PUBLIC_DIR = Path(__file__).resolve().parent / "public"
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = int(os.environ.get("PORT", "8765"))


class AppHandler(BaseHTTPRequestHandler):
    server_version = "StreamingControl/1.0"

    def log_message(self, format: str, *args) -> None:
        # Keep console output clean and readable
        sys.stderr.write(f"[API] {self.address_string()} - {format % args}\n")

    def _send_json(self, payload: object, status: int = HTTPStatus.OK) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_error_json(self, message: str, status: int = HTTPStatus.BAD_REQUEST) -> None:
        self._send_json({"error": message}, status=status)

    def _read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length).decode("utf-8")
        return json.loads(raw) if raw.strip() else {}

    def _serve_static(self, rel_path: str) -> None:
        if rel_path in ("", "/"):
            rel_path = "/index.html"
        target = (PUBLIC_DIR / rel_path.lstrip("/")).resolve()
        if not str(target).startswith(str(PUBLIC_DIR.resolve())) or not target.is_file():
            self.send_error(HTTPStatus.NOT_FOUND, "Archivo no encontrado")
            return
        mime, _ = mimetypes.guess_type(str(target))
        content = target.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", f"{mime or 'application/octet-stream'}; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(content)

    def _handle_export_csv(self, query: dict) -> None:
        week_id = int(query["week_id"][0]) if query.get("week_id") and query["week_id"][0] else None
        month = query.get("month", [None])[0] or None
        platform_id = int(query["platform_id"][0]) if query.get("platform_id") and query["platform_id"][0] else None
        sales = db.list_sales(week_id=week_id, month=month, platform_id=platform_id)
        settings = db.get_settings()
        partner_name = settings.get("partner_name", "Socio")

        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow([
            "Semana",
            "Estado Semana",
            "Plataforma",
            "Fecha",
            "Correo / Cuenta",
            "Cliente / Persona",
            "Tipo de Cliente",
            "Tipo de Venta",
            "Ganancia Total",
            "Tu Parte (50%)",
            f"Parte {partner_name} (50%)",
            "Notas",
        ])
        for row in sales:
            profit = float(row["profit"] or 0)
            half = round(profit / 2.0, 2)
            writer.writerow([
                row["week_label"],
                "Cerrada" if row["week_status"] == "closed" else "Abierta",
                row["platform_name"],
                row["sale_date"],
                row["email"],
                row["buyer_name"],
                "Revendedor" if row["buyer_type"] == "revendedor" else "Cliente Final",
                "Renovación" if row["sale_type"] == "renovacion" else "Nueva",
                f"{profit:.2f}",
                f"{half:.2f}",
                f"{half:.2f}",
                row["notes"],
            ])

        # UTF-8 with BOM so Excel on Windows opens accents cleanly
        csv_bytes = ("\ufeff" + buf.getvalue()).encode("utf-8")
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "text/csv; charset=utf-8")
        self.send_header("Content-Disposition", 'attachment; filename="ventas_streaming.csv"')
        self.send_header("Content-Length", str(len(csv_bytes)))
        self.end_headers()
        self.wfile.write(csv_bytes)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)

        try:
            if path == "/api/health":
                self._send_json({"ok": True, "mode": "local-sqlite"})
            elif path == "/api/auth/status":
                self._send_json({
                    "protected": False,
                    "authorized": True,
                    "canSetPin": False,
                    "envPinManaged": False,
                })
            elif path == "/api/backup.json":
                payload = json.dumps(db.export_backup_json(), ensure_ascii=False, indent=2).encode("utf-8")
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Disposition", 'attachment; filename="respaldo_streaming.json"')
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
            elif path == "/api/dashboard":
                month = query.get("month", [None])[0] or None
                week_id = int(query["week_id"][0]) if query.get("week_id") and query["week_id"][0] else None
                self._send_json(db.get_dashboard(month=month, week_id=week_id))
            elif path == "/api/platforms":
                include_inactive = query.get("all", ["0"])[0] == "1"
                self._send_json({"platforms": db.list_platforms(include_inactive=include_inactive)})
            elif path == "/api/weeks":
                self._send_json({"weeks": db.list_weeks()})
            elif path == "/api/sales":
                week_id = int(query["week_id"][0]) if query.get("week_id") and query["week_id"][0] else None
                month = query.get("month", [None])[0] or None
                platform_id = int(query["platform_id"][0]) if query.get("platform_id") and query["platform_id"][0] else None
                buyer_name = query.get("buyer_name", [None])[0] or None
                search = query.get("search", [None])[0] or None
                self._send_json({
                    "sales": db.list_sales(
                        week_id=week_id,
                        month=month,
                        platform_id=platform_id,
                        buyer_name=buyer_name,
                        search=search,
                    )
                })
            elif path == "/api/settings":
                self._send_json({"settings": db.get_settings()})
            elif path == "/api/export.csv":
                self._handle_export_csv(query)
            else:
                self._serve_static(path)
        except Exception as exc:
            self._send_error_json(str(exc), HTTPStatus.INTERNAL_SERVER_ERROR)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        try:
            body = self._read_json_body()
            if path == "/api/sales":
                sale = db.create_sale(body)
                self._send_json({"sale": sale}, HTTPStatus.CREATED)
            elif path == "/api/weeks/close":
                res = db.close_current_week(
                    note=body.get("note", ""),
                    end_date=body.get("end_date"),
                )
                self._send_json(res)
            elif path == "/api/platforms":
                platform = db.create_platform(
                    name=body.get("name", ""),
                    color=body.get("color", "#2563EB"),
                )
                self._send_json({"platform": platform}, HTTPStatus.CREATED)
            elif path == "/api/demo/load":
                self._send_json(db.load_demo_data())
            elif path == "/api/demo/reset":
                self._send_json(db.clear_all_sales_and_reset_weeks())
            elif path == "/api/backup.json":
                self._send_json(db.import_backup_json(body))
            else:
                self._send_error_json("Ruta no encontrada", HTTPStatus.NOT_FOUND)
        except ValueError as exc:
            self._send_error_json(str(exc), HTTPStatus.BAD_REQUEST)
        except Exception as exc:
            self._send_error_json(str(exc), HTTPStatus.INTERNAL_SERVER_ERROR)

    def do_PUT(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        try:
            body = self._read_json_body()
            if path == "/api/settings":
                self._send_json({"settings": db.update_settings(body)})
            elif path.startswith("/api/sales/"):
                sale_id = int(path.split("/")[-1])
                self._send_json({"sale": db.update_sale(sale_id, body)})
            elif path.startswith("/api/platforms/"):
                platform_id = int(path.split("/")[-1])
                self._send_json({"platform": db.update_platform(platform_id, body)})
            elif path.startswith("/api/weeks/"):
                week_id = int(path.split("/")[-1])
                self._send_json({"week": db.update_week(week_id, body)})
            else:
                self._send_error_json("Ruta no encontrada", HTTPStatus.NOT_FOUND)
        except ValueError as exc:
            self._send_error_json(str(exc), HTTPStatus.BAD_REQUEST)
        except Exception as exc:
            self._send_error_json(str(exc), HTTPStatus.INTERNAL_SERVER_ERROR)

    def do_DELETE(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        try:
            if path.startswith("/api/sales/"):
                sale_id = int(path.split("/")[-1])
                db.delete_sale(sale_id)
                self._send_json({"ok": True})
            else:
                self._send_error_json("Ruta no encontrada", HTTPStatus.NOT_FOUND)
        except Exception as exc:
            self._send_error_json(str(exc), HTTPStatus.INTERNAL_SERVER_ERROR)


def run_server(host: str = DEFAULT_HOST, port: int = DEFAULT_PORT, open_browser: bool = False) -> None:
    db.init_db()
    server = ThreadingHTTPServer((host, port), AppHandler)
    url = f"http://{host}:{port}"
    print(f"Sistema de Cuentas Streaming corriendo en {url}")
    print("Presiona Ctrl+C para detener el servidor.")
    if open_browser:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServidor detenido.")
    finally:
        server.server_close()


if __name__ == "__main__":
    should_open = "--open" in sys.argv
    run_server(open_browser=should_open)
