import sqlite3
from datetime import date, datetime
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent / "streaming_ventas.db"

DEFAULT_PLATFORMS = [
    ("NETFLIX", "#E50914", 1),
    ("DISNEY+ Estandar", "#113CCF", 2),
    ("DISNEY+ Premium", "#0A1E7A", 3),
    ("MAX", "#002BE7", 4),
    ("PRIME VIDEO", "#00A8E1", 5),
    ("VIX+", "#FF5500", 6),
    ("PARAMOUNT+", "#0064FF", 7),
    ("CRUNCHYROLL", "#F47521", 8),
    ("SPOTIFY 1 mes", "#1DB954", 9),
    ("SPOTIFY 3 meses", "#15803D", 10),
    ("CANVA PRO", "#00C4CC", 11),
    ("CAPCUT", "#111827", 12),
    ("FLUJO TV", "#7C3AED", 13),
    ("CANVA", "#06B6D4", 14),
]

DEFAULT_SETTINGS = {
    "currency": "$",
    "weekly_goal_accounts": "20",
    "weekly_goal_profit": "0",
    "monthly_goal_accounts": "80",
    "partner_name": "Socio",
    "owner_name": "Yo",
}


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db() -> None:
    with get_connection() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS platforms (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                color TEXT NOT NULL DEFAULT '#2563EB',
                sort_order INTEGER NOT NULL DEFAULT 100,
                active INTEGER NOT NULL DEFAULT 1
            );

            CREATE TABLE IF NOT EXISTS weeks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                week_number INTEGER NOT NULL,
                label TEXT NOT NULL,
                start_date TEXT NOT NULL,
                end_date TEXT,
                status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'closed')),
                closed_at TEXT,
                note TEXT DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS sales (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                week_id INTEGER NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
                platform_id INTEGER NOT NULL REFERENCES platforms(id),
                sale_date TEXT NOT NULL,
                email TEXT NOT NULL DEFAULT '',
                buyer_name TEXT NOT NULL DEFAULT '',
                buyer_type TEXT NOT NULL DEFAULT 'cliente' CHECK(buyer_type IN ('cliente', 'revendedor')),
                sale_type TEXT NOT NULL DEFAULT 'nueva' CHECK(sale_type IN ('nueva', 'renovacion')),
                profit REAL NOT NULL DEFAULT 0,
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
            );

            CREATE INDEX IF NOT EXISTS idx_sales_week ON sales(week_id);
            CREATE INDEX IF NOT EXISTS idx_sales_platform ON sales(platform_id);
            CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(sale_date);
            CREATE INDEX IF NOT EXISTS idx_sales_buyer ON sales(buyer_name);
            """
        )

        for key, value in DEFAULT_SETTINGS.items():
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)",
                (key, value),
            )

        existing_platforms = conn.execute("SELECT COUNT(*) FROM platforms").fetchone()[0]
        if existing_platforms == 0:
            conn.executemany(
                "INSERT INTO platforms (name, color, sort_order) VALUES (?, ?, ?)",
                DEFAULT_PLATFORMS,
            )

        open_week = conn.execute(
            "SELECT * FROM weeks WHERE status = 'open' ORDER BY id DESC LIMIT 1"
        ).fetchone()
        if open_week is None:
            max_num = conn.execute(
                "SELECT COALESCE(MAX(week_number), 0) FROM weeks"
            ).fetchone()[0]
            next_num = max_num + 1
            today_str = date.today().isoformat()
            conn.execute(
                "INSERT INTO weeks (week_number, label, start_date, status) VALUES (?, ?, ?, 'open')",
                (next_num, f"Semana {next_num}", today_str),
            )


def get_settings() -> dict:
    with get_connection() as conn:
        rows = conn.execute("SELECT key, value FROM settings").fetchall()
        data = dict(DEFAULT_SETTINGS)
        for row in rows:
            data[row["key"]] = row["value"]
        return data


def update_settings(updates: dict) -> dict:
    allowed = set(DEFAULT_SETTINGS.keys())
    with get_connection() as conn:
        for key, val in updates.items():
            if key in allowed:
                conn.execute(
                    "INSERT INTO settings (key, value) VALUES (?, ?) "
                    "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (key, str(val)),
                )
    return get_settings()


def list_platforms(include_inactive: bool = False) -> list[dict]:
    with get_connection() as conn:
        query = "SELECT * FROM platforms"
        if not include_inactive:
            query += " WHERE active = 1"
        query += " ORDER BY sort_order ASC, id ASC"
        return [dict(r) for r in conn.execute(query).fetchall()]


def create_platform(name: str, color: str = "#2563EB") -> dict:
    clean_name = name.strip()
    if not clean_name:
        raise ValueError("El nombre de la plataforma es obligatorio.")
    with get_connection() as conn:
        existing = conn.execute(
            "SELECT * FROM platforms WHERE LOWER(name) = LOWER(?)", (clean_name,)
        ).fetchone()
        if existing:
            if existing["active"] == 0:
                conn.execute(
                    "UPDATE platforms SET active = 1, color = ?, name = ? WHERE id = ?",
                    (color, clean_name, existing["id"]),
                )
                return dict(
                    conn.execute(
                        "SELECT * FROM platforms WHERE id = ?", (existing["id"],)
                    ).fetchone()
                )
            raise ValueError(f"La plataforma '{clean_name}' ya existe.")
        max_order = conn.execute(
            "SELECT COALESCE(MAX(sort_order), 0) FROM platforms"
        ).fetchone()[0]
        cur = conn.execute(
            "INSERT INTO platforms (name, color, sort_order) VALUES (?, ?, ?)",
            (clean_name, color or "#2563EB", max_order + 1),
        )
        return dict(
            conn.execute(
                "SELECT * FROM platforms WHERE id = ?", (cur.lastrowid,)
            ).fetchone()
        )


def update_platform(platform_id: int, data: dict) -> dict:
    with get_connection() as conn:
        row = conn.execute(
            "SELECT * FROM platforms WHERE id = ?", (platform_id,)
        ).fetchone()
        if not row:
            raise ValueError("Plataforma no encontrada.")
        name = data.get("name", row["name"]).strip()
        if not name:
            raise ValueError("El nombre no puede estar vacío.")
        color = data.get("color", row["color"])
        active = int(data.get("active", row["active"]))
        conn.execute(
            "UPDATE platforms SET name = ?, color = ?, active = ? WHERE id = ?",
            (name, color, active, platform_id),
        )
        return dict(
            conn.execute(
                "SELECT * FROM platforms WHERE id = ?", (platform_id,)
            ).fetchone()
        )


def get_open_week(conn: sqlite3.Connection | None = None) -> dict:
    owns_conn = conn is None
    if owns_conn:
        conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM weeks WHERE status = 'open' ORDER BY id DESC LIMIT 1"
        ).fetchone()
        if not row:
            max_num = conn.execute(
                "SELECT COALESCE(MAX(week_number), 0) FROM weeks"
            ).fetchone()[0]
            next_num = max_num + 1
            today_str = date.today().isoformat()
            cur = conn.execute(
                "INSERT INTO weeks (week_number, label, start_date, status) VALUES (?, ?, ?, 'open')",
                (next_num, f"Semana {next_num}", today_str),
            )
            if owns_conn:
                conn.commit()
            row = conn.execute(
                "SELECT * FROM weeks WHERE id = ?", (cur.lastrowid,)
            ).fetchone()
        return dict(row)
    finally:
        if owns_conn:
            conn.close()


def list_weeks() -> list[dict]:
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT w.*,
                   COUNT(s.id) AS total_accounts,
                   COALESCE(SUM(s.profit), 0) AS total_profit,
                   COALESCE(SUM(CASE WHEN s.sale_type = 'renovacion' THEN 1 ELSE 0 END), 0) AS renewals_count,
                   COALESCE(SUM(CASE WHEN s.buyer_type = 'revendedor' THEN 1 ELSE 0 END), 0) AS reseller_sales_count
            FROM weeks w
            LEFT JOIN sales s ON s.week_id = w.id
            GROUP BY w.id
            ORDER BY w.week_number DESC, w.id DESC
            """
        ).fetchall()
        result = []
        for r in rows:
            item = dict(r)
            item["owner_share"] = round(item["total_profit"] / 2.0, 2)
            item["partner_share"] = round(item["total_profit"] / 2.0, 2)
            result.append(item)
        return result


def close_current_week(note: str = "", end_date: str | None = None) -> dict:
    close_date = end_date or date.today().isoformat()
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with get_connection() as conn:
        open_week = get_open_week(conn)
        conn.execute(
            """
            UPDATE weeks
            SET status = 'closed',
                end_date = ?,
                closed_at = ?,
                note = ?
            WHERE id = ?
            """,
            (close_date, now_str, note.strip(), open_week["id"]),
        )
        next_num = open_week["week_number"] + 1
        cur = conn.execute(
            "INSERT INTO weeks (week_number, label, start_date, status) VALUES (?, ?, ?, 'open')",
            (next_num, f"Semana {next_num}", date.today().isoformat()),
        )
        closed = conn.execute(
            """
            SELECT w.*,
                   COUNT(s.id) AS total_accounts,
                   COALESCE(SUM(s.profit), 0) AS total_profit
            FROM weeks w
            LEFT JOIN sales s ON s.week_id = w.id
            WHERE w.id = ?
            GROUP BY w.id
            """,
            (open_week["id"],),
        ).fetchone()
        new_week = conn.execute(
            "SELECT * FROM weeks WHERE id = ?", (cur.lastrowid,)
        ).fetchone()
        return {
            "closed_week": dict(closed),
            "new_week": dict(new_week),
        }


def update_week(week_id: int, data: dict) -> dict:
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM weeks WHERE id = ?", (week_id,)).fetchone()
        if not row:
            raise ValueError("Semana no encontrada.")
        label = str(data.get("label", row["label"])).strip() or row["label"]
        note = str(data.get("note", row["note"])).strip()
        conn.execute(
            "UPDATE weeks SET label = ?, note = ? WHERE id = ?",
            (label, note, week_id),
        )
        return dict(
            conn.execute("SELECT * FROM weeks WHERE id = ?", (week_id,)).fetchone()
        )


def clear_all_sales_and_reset_weeks() -> dict:
    with get_connection() as conn:
        conn.execute("DELETE FROM sales")
        conn.execute("DELETE FROM weeks")
        today_str = date.today().isoformat()
        conn.execute(
            "INSERT INTO weeks (week_number, label, start_date, status) VALUES (1, 'Semana 1', ?, 'open')",
            (today_str,),
        )
    return {"ok": True}


def load_demo_data() -> dict:
    from datetime import timedelta

    with get_connection() as conn:
        existing_sales = conn.execute("SELECT COUNT(*) FROM sales").fetchone()[0]
        if existing_sales > 0:
            raise ValueError("Ya existen ventas registradas. Usa 'Reiniciar datos' primero si deseas cargar ejemplos.")

        platforms = {
            r["name"].upper(): r["id"]
            for r in conn.execute("SELECT id, name FROM platforms WHERE active = 1").fetchall()
        }
        if not platforms:
            raise ValueError("No hay plataformas activas para cargar ejemplos.")
        fallback_pid = next(iter(platforms.values()))

        def pid(name: str) -> int:
            return platforms.get(name.upper(), fallback_pid)

        today = date.today()
        w1_start = (today - timedelta(days=10)).isoformat()
        w1_end = (today - timedelta(days=4)).isoformat()
        w2_start = (today - timedelta(days=3)).isoformat()

        conn.execute("DELETE FROM weeks")
        cur1 = conn.execute(
            "INSERT INTO weeks (week_number, label, start_date, end_date, status, closed_at, note) VALUES (1, 'Semana 1 (Ejemplo)', ?, ?, 'closed', ?, 'Cierre de ejemplo')",
            (w1_start, w1_end, f"{w1_end} 20:00:00"),
        )
        w1_id = cur1.lastrowid
        cur2 = conn.execute(
            "INSERT INTO weeks (week_number, label, start_date, status) VALUES (2, 'Semana 2 (Actual)', ?, 'open')",
            (w2_start,),
        )
        w2_id = cur2.lastrowid

        demo_rows = [
            # Semana 1 (cerrada)
            (w1_id, pid("NETFLIX"), w1_start, "ana.stream1@gmail.com", "María González", "cliente", "nueva", 3.5, "Perfil 1"),
            (w1_id, pid("NETFLIX"), w1_start, "ana.stream2@gmail.com", "María González", "cliente", "renovacion", 3.5, "Cuenta para su mamá"),
            (w1_id, pid("DISNEY+ Estandar"), w1_start, "dis.01@hotmail.com", "Carlos Revendedor", "revendedor", "nueva", 2.0, "Pack x2"),
            (w1_id, pid("DISNEY+ Premium"), w1_start, "dis.02@hotmail.com", "Carlos Revendedor", "revendedor", "nueva", 2.5, ""),
            (w1_id, pid("MAX"), w1_end, "max.10@gmail.com", "Sofía Méndez", "cliente", "renovacion", 2.5, ""),
            (w1_id, pid("SPOTIFY 1 mes"), w1_end, "spot.22@gmail.com", "Luis Torres", "cliente", "renovacion", 2.0, "Renovó 1 mes"),
            (w1_id, pid("NETFLIX"), w1_end, "nfx.88@gmail.com", "Valeria Revendedora", "revendedor", "renovacion", 3.0, ""),
            (w1_id, pid("PRIME VIDEO"), w1_end, "prime.04@gmail.com", "María González", "cliente", "nueva", 2.0, "3ra cuenta del mes"),
            # Semana 2 (actual)
            (w2_id, pid("NETFLIX"), w2_start, "nfx.99@gmail.com", "María González", "cliente", "renovacion", 3.5, "4ta cuenta del mes"),
            (w2_id, pid("NETFLIX"), today.isoformat(), "nfx.105@gmail.com", "Carlos Revendedor", "revendedor", "nueva", 3.0, ""),
            (w2_id, pid("NETFLIX"), today.isoformat(), "nfx.106@gmail.com", "Carlos Revendedor", "revendedor", "renovacion", 3.0, ""),
            (w2_id, pid("DISNEY+ Premium"), today.isoformat(), "dis.15@gmail.com", "Sofía Méndez", "cliente", "renovacion", 2.5, ""),
            (w2_id, pid("CANVA PRO"), today.isoformat(), "canva.31@gmail.com", "Valeria Revendedora", "revendedor", "nueva", 2.2, ""),
            (w2_id, pid("SPOTIFY 3 meses"), today.isoformat(), "spot.40@gmail.com", "Pedro Ruiz", "cliente", "nueva", 3.0, ""),
            (w2_id, pid("FLUJO TV"), today.isoformat(), "flujo.07@gmail.com", "Elena Castro", "cliente", "renovacion", 2.5, ""),
        ]
        conn.executemany(
            """
            INSERT INTO sales (week_id, platform_id, sale_date, email, buyer_name, buyer_type, sale_type, profit, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            demo_rows,
        )
    return {"ok": True, "inserted": len(demo_rows)}


def list_sales(
    week_id: int | None = None,
    month: str | None = None,
    platform_id: int | None = None,
    buyer_name: str | None = None,
    search: str | None = None,
) -> list[dict]:
    with get_connection() as conn:
        clauses = ["1=1"]
        params: list = []

        if week_id is not None:
            clauses.append("s.week_id = ?")
            params.append(week_id)
        if month:
            clauses.append("substr(s.sale_date, 1, 7) = ?")
            params.append(month)
        if platform_id is not None:
            clauses.append("s.platform_id = ?")
            params.append(platform_id)
        if buyer_name:
            clauses.append("LOWER(TRIM(s.buyer_name)) = LOWER(TRIM(?))")
            params.append(buyer_name)
        if search:
            q = f"%{search.strip()}%"
            clauses.append(
                "(s.email LIKE ? OR s.buyer_name LIKE ? OR s.notes LIKE ? OR p.name LIKE ?)"
            )
            params.extend([q, q, q, q])

        query = f"""
            SELECT s.*,
                   p.name AS platform_name,
                   p.color AS platform_color,
                   w.week_number,
                   w.label AS week_label,
                   w.status AS week_status,
                   w.end_date AS week_end_date
            FROM sales s
            JOIN platforms p ON p.id = s.platform_id
            JOIN weeks w ON w.id = s.week_id
            WHERE {' AND '.join(clauses)}
            ORDER BY w.week_number DESC, p.sort_order ASC, s.id ASC
        """
        return [dict(r) for r in conn.execute(query, params).fetchall()]


def create_sale(data: dict) -> dict:
    with get_connection() as conn:
        week_id = data.get("week_id")
        if week_id is None:
            week_id = get_open_week(conn)["id"]

        platform_id = int(data["platform_id"])
        sale_date = (data.get("sale_date") or date.today().isoformat()).strip()
        email = (data.get("email") or "").strip()
        buyer_name = (data.get("buyer_name") or "").strip()
        buyer_type = data.get("buyer_type") or "cliente"
        if buyer_type not in ("cliente", "revendedor"):
            buyer_type = "cliente"
        sale_type = data.get("sale_type") or "nueva"
        if sale_type not in ("nueva", "renovacion"):
            sale_type = "nueva"
        try:
            profit = float(data.get("profit") or 0)
        except (TypeError, ValueError):
            profit = 0.0
        notes = (data.get("notes") or "").strip()

        cur = conn.execute(
            """
            INSERT INTO sales (
                week_id, platform_id, sale_date, email,
                buyer_name, buyer_type, sale_type, profit, notes
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                week_id,
                platform_id,
                sale_date,
                email,
                buyer_name,
                buyer_type,
                sale_type,
                profit,
                notes,
            ),
        )
        row = conn.execute(
            """
            SELECT s.*, p.name AS platform_name, p.color AS platform_color,
                   w.week_number, w.label AS week_label, w.status AS week_status
            FROM sales s
            JOIN platforms p ON p.id = s.platform_id
            JOIN weeks w ON w.id = s.week_id
            WHERE s.id = ?
            """,
            (cur.lastrowid,),
        ).fetchone()
        return dict(row)


def update_sale(sale_id: int, data: dict) -> dict:
    with get_connection() as conn:
        existing = conn.execute(
            "SELECT * FROM sales WHERE id = ?", (sale_id,)
        ).fetchone()
        if not existing:
            raise ValueError("Registro no encontrado.")

        platform_id = int(data.get("platform_id", existing["platform_id"]))
        sale_date = str(data.get("sale_date", existing["sale_date"])).strip()
        email = str(data.get("email", existing["email"])).strip()
        buyer_name = str(data.get("buyer_name", existing["buyer_name"])).strip()
        buyer_type = data.get("buyer_type", existing["buyer_type"])
        if buyer_type not in ("cliente", "revendedor"):
            buyer_type = existing["buyer_type"]
        sale_type = data.get("sale_type", existing["sale_type"])
        if sale_type not in ("nueva", "renovacion"):
            sale_type = existing["sale_type"]
        try:
            profit = float(data.get("profit", existing["profit"]))
        except (TypeError, ValueError):
            profit = existing["profit"]
        notes = str(data.get("notes", existing["notes"])).strip()

        conn.execute(
            """
            UPDATE sales
            SET platform_id = ?, sale_date = ?, email = ?,
                buyer_name = ?, buyer_type = ?, sale_type = ?,
                profit = ?, notes = ?
            WHERE id = ?
            """,
            (
                platform_id,
                sale_date,
                email,
                buyer_name,
                buyer_type,
                sale_type,
                profit,
                notes,
                sale_id,
            ),
        )
        row = conn.execute(
            """
            SELECT s.*, p.name AS platform_name, p.color AS platform_color,
                   w.week_number, w.label AS week_label, w.status AS week_status
            FROM sales s
            JOIN platforms p ON p.id = s.platform_id
            JOIN weeks w ON w.id = s.week_id
            WHERE s.id = ?
            """,
            (sale_id,),
        ).fetchone()
        return dict(row)


def delete_sale(sale_id: int) -> None:
    with get_connection() as conn:
        conn.execute("DELETE FROM sales WHERE id = ?", (sale_id,))


def _summarize_period(conn: sqlite3.Connection, where_sql: str, params: list) -> dict:
    row = conn.execute(
        f"""
        SELECT COUNT(*) AS total_accounts,
               COALESCE(SUM(profit), 0) AS total_profit,
               COALESCE(SUM(CASE WHEN sale_type = 'nueva' THEN 1 ELSE 0 END), 0) AS new_sales_count,
               COALESCE(SUM(CASE WHEN sale_type = 'renovacion' THEN 1 ELSE 0 END), 0) AS renewals_count,
               COUNT(DISTINCT CASE WHEN sale_type = 'renovacion' AND TRIM(buyer_name) != '' THEN LOWER(TRIM(buyer_name)) END) AS unique_renewing_people,
               COALESCE(SUM(CASE WHEN buyer_type = 'cliente' THEN 1 ELSE 0 END), 0) AS direct_client_sales,
               COALESCE(SUM(CASE WHEN buyer_type = 'revendedor' THEN 1 ELSE 0 END), 0) AS reseller_sales,
               COUNT(DISTINCT CASE WHEN TRIM(buyer_name) != '' THEN LOWER(TRIM(buyer_name)) END) AS unique_buyers
        FROM sales
        WHERE {where_sql}
        """,
        params,
    ).fetchone()
    total_profit = round(float(row["total_profit"] or 0), 2)
    total_accounts = int(row["total_accounts"] or 0)
    renewals_count = int(row["renewals_count"] or 0)
    return {
        "total_accounts": total_accounts,
        "total_profit": total_profit,
        "owner_share": round(total_profit / 2.0, 2),
        "partner_share": round(total_profit / 2.0, 2),
        "new_sales_count": int(row["new_sales_count"] or 0),
        "renewals_count": renewals_count,
        "renewal_rate": round((renewals_count / total_accounts) * 100, 1) if total_accounts else 0.0,
        "unique_renewing_people": int(row["unique_renewing_people"] or 0),
        "direct_client_sales": int(row["direct_client_sales"] or 0),
        "reseller_sales": int(row["reseller_sales"] or 0),
        "unique_buyers": int(row["unique_buyers"] or 0),
    }


def _top_buyers(
    conn: sqlite3.Connection,
    where_sql: str,
    params: list,
    buyer_type: str | None = None,
    limit: int = 20,
) -> list[dict]:
    extra = ""
    full_params = list(params)
    if buyer_type:
        extra = " AND buyer_type = ?"
        full_params.append(buyer_type)

    rows = conn.execute(
        f"""
        SELECT MIN(TRIM(buyer_name)) AS buyer_name,
               buyer_type,
               COUNT(*) AS accounts_count,
               COALESCE(SUM(profit), 0) AS total_profit,
               COALESCE(SUM(CASE WHEN sale_type = 'renovacion' THEN 1 ELSE 0 END), 0) AS renewals_count,
               COALESCE(SUM(CASE WHEN sale_type = 'nueva' THEN 1 ELSE 0 END), 0) AS new_count,
               MAX(sale_date) AS last_sale_date
        FROM sales
        WHERE TRIM(buyer_name) != '' AND {where_sql}{extra}
        GROUP BY LOWER(TRIM(buyer_name)), buyer_type
        ORDER BY accounts_count DESC, total_profit DESC
        LIMIT ?
        """,
        (*full_params, limit),
    ).fetchall()

    results = []
    for r in rows:
        item = dict(r)
        item["total_profit"] = round(float(item["total_profit"] or 0), 2)
        results.append(item)
    return results


def get_dashboard(month: str | None = None, week_id: int | None = None) -> dict:
    target_month = month or date.today().strftime("%Y-%m")
    settings = get_settings()

    with get_connection() as conn:
        open_week = get_open_week(conn)
        active_week_id = week_id if week_id is not None else open_week["id"]
        active_week_row = conn.execute(
            "SELECT * FROM weeks WHERE id = ?", (active_week_id,)
        ).fetchone()
        active_week = dict(active_week_row) if active_week_row else open_week

        week_summary = _summarize_period(conn, "week_id = ?", [active_week["id"]])
        month_summary = _summarize_period(
            conn, "substr(sale_date, 1, 7) = ?", [target_month]
        )
        all_time_summary = _summarize_period(conn, "1=1", [])

        # Breakdown by platform for the target month and for the active week
        platform_month_rows = conn.execute(
            """
            SELECT p.id, p.name, p.color,
                   COUNT(s.id) AS accounts_count,
                   COALESCE(SUM(s.profit), 0) AS total_profit,
                   COALESCE(SUM(CASE WHEN s.sale_type = 'renovacion' THEN 1 ELSE 0 END), 0) AS renewals_count
            FROM platforms p
            LEFT JOIN sales s ON s.platform_id = p.id AND substr(s.sale_date, 1, 7) = ?
            WHERE p.active = 1
            GROUP BY p.id
            ORDER BY accounts_count DESC, p.sort_order ASC
            """,
            (target_month,),
        ).fetchall()

        platform_week_rows = conn.execute(
            """
            SELECT p.id, p.name, p.color,
                   COUNT(s.id) AS accounts_count,
                   COALESCE(SUM(s.profit), 0) AS total_profit,
                   COALESCE(SUM(CASE WHEN s.sale_type = 'renovacion' THEN 1 ELSE 0 END), 0) AS renewals_count
            FROM platforms p
            LEFT JOIN sales s ON s.platform_id = p.id AND s.week_id = ?
            WHERE p.active = 1
            GROUP BY p.id
            ORDER BY accounts_count DESC, p.sort_order ASC
            """,
            (active_week["id"],),
        ).fetchall()

        # Monthly history (last 12 months that have data, plus target_month)
        monthly_history = [
            dict(r)
            for r in conn.execute(
                """
                SELECT substr(sale_date, 1, 7) AS month,
                       COUNT(*) AS accounts_count,
                       COALESCE(SUM(profit), 0) AS total_profit,
                       COALESCE(SUM(CASE WHEN sale_type = 'renovacion' THEN 1 ELSE 0 END), 0) AS renewals_count
                FROM sales
                GROUP BY substr(sale_date, 1, 7)
                ORDER BY month DESC
                LIMIT 12
                """
            ).fetchall()
        ]

        # Top clients and resellers for selected month, active week, and all time
        top_clients_month = _top_buyers(
            conn, "substr(sale_date, 1, 7) = ?", [target_month], "cliente", 30
        )
        top_resellers_month = _top_buyers(
            conn, "substr(sale_date, 1, 7) = ?", [target_month], "revendedor", 30
        )
        top_clients_week = _top_buyers(
            conn, "week_id = ?", [active_week["id"]], "cliente", 10
        )
        top_resellers_week = _top_buyers(
            conn, "week_id = ?", [active_week["id"]], "revendedor", 10
        )
        top_clients_all = _top_buyers(conn, "1=1", [], "cliente", 30)
        top_resellers_all = _top_buyers(conn, "1=1", [], "revendedor", 30)

        # Autocomplete directory of known buyers with their most common buyer_type
        known_buyers = [
            dict(r)
            for r in conn.execute(
                """
                SELECT MIN(TRIM(buyer_name)) AS name,
                       buyer_type,
                       COUNT(*) AS count
                FROM sales
                WHERE TRIM(buyer_name) != ''
                GROUP BY LOWER(TRIM(buyer_name))
                ORDER BY count DESC, name ASC
                """
            ).fetchall()
        ]

        # Available months list
        months_rows = conn.execute(
            "SELECT DISTINCT substr(sale_date, 1, 7) AS m FROM sales ORDER BY m DESC"
        ).fetchall()
        available_months = [r["m"] for r in months_rows if r["m"]]
        if target_month not in available_months:
            available_months.insert(0, target_month)

    weekly_goal_accounts = int(float(settings.get("weekly_goal_accounts") or 20))
    weekly_goal_profit = float(settings.get("weekly_goal_profit") or 0)
    monthly_goal_accounts = int(float(settings.get("monthly_goal_accounts") or 80))

    goal_progress_pct = (
        round((week_summary["total_accounts"] / weekly_goal_accounts) * 100, 1)
        if weekly_goal_accounts > 0
        else 0.0
    )

    return {
        "settings": settings,
        "target_month": target_month,
        "available_months": available_months,
        "open_week": open_week,
        "active_week": active_week,
        "week_summary": {
            **week_summary,
            "weekly_goal_accounts": weekly_goal_accounts,
            "weekly_goal_profit": weekly_goal_profit,
            "goal_progress_pct": goal_progress_pct,
            "accounts_remaining": max(0, weekly_goal_accounts - week_summary["total_accounts"]),
        },
        "month_summary": {
            **month_summary,
            "monthly_goal_accounts": monthly_goal_accounts,
            "suggested_weekly_goal": max(1, round(monthly_goal_accounts / 4)),
        },
        "all_time_summary": all_time_summary,
        "platforms_month": [dict(r) for r in platform_month_rows],
        "platforms_week": [dict(r) for r in platform_week_rows],
        "monthly_history": monthly_history,
        "top_clients_month": top_clients_month,
        "top_resellers_month": top_resellers_month,
        "top_clients_week": top_clients_week,
        "top_resellers_week": top_resellers_week,
        "top_clients_all": top_clients_all,
        "top_resellers_all": top_resellers_all,
        "known_buyers": known_buyers,
    }


def export_backup_json() -> dict:
    with get_connection() as conn:
        platforms = [
            dict(r) for r in conn.execute("SELECT * FROM platforms ORDER BY sort_order, id").fetchall()
        ]
        weeks = [dict(r) for r in conn.execute("SELECT * FROM weeks ORDER BY id").fetchall()]
        sales = [dict(r) for r in conn.execute("SELECT * FROM sales ORDER BY id").fetchall()]
    return {
        "exported_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "settings": get_settings(),
        "platforms": platforms,
        "weeks": weeks,
        "sales": sales,
    }


def import_backup_json(payload: dict) -> dict:
    platforms = payload.get("platforms")
    weeks = payload.get("weeks")
    sales = payload.get("sales")
    if not isinstance(platforms, list) or not isinstance(weeks, list) or not isinstance(sales, list):
        raise ValueError("Archivo de respaldo inválido.")

    with get_connection() as conn:
        conn.execute("DELETE FROM sales")
        conn.execute("DELETE FROM weeks")
        conn.execute("DELETE FROM platforms")

        for k, v in {**DEFAULT_SETTINGS, **(payload.get("settings") or {})}.items():
            if k in DEFAULT_SETTINGS:
                conn.execute(
                    "INSERT INTO settings (key, value) VALUES (?, ?) "
                    "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (k, str(v)),
                )

        for p in platforms:
            conn.execute(
                "INSERT INTO platforms (id, name, color, sort_order, active) VALUES (?, ?, ?, ?, ?)",
                (p["id"], p["name"], p.get("color", "#2563EB"), p.get("sort_order", 100), p.get("active", 1)),
            )

        for w in weeks:
            conn.execute(
                "INSERT INTO weeks (id, week_number, label, start_date, end_date, status, closed_at, note) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    w["id"],
                    w["week_number"],
                    w["label"],
                    w["start_date"],
                    w.get("end_date"),
                    w.get("status", "open"),
                    w.get("closed_at"),
                    w.get("note", ""),
                ),
            )

        for s in sales:
            conn.execute(
                "INSERT INTO sales (id, week_id, platform_id, sale_date, email, buyer_name, buyer_type, sale_type, profit, notes, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    s["id"],
                    s["week_id"],
                    s["platform_id"],
                    s["sale_date"],
                    s.get("email", ""),
                    s.get("buyer_name", ""),
                    s.get("buyer_type", "cliente"),
                    s.get("sale_type", "nueva"),
                    float(s.get("profit", 0) or 0),
                    s.get("notes", ""),
                    s.get("created_at", datetime.now().strftime("%Y-%m-%d %H:%M:%S")),
                ),
            )
        get_open_week(conn)
    return {"ok": True, "sales": len(sales)}
