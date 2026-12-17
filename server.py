#!/usr/bin/env python3
"""
Gerenciador pessoal de favoritos/links — Backend Python puro (stdlib + SQLite).
Sem dependências externas; pronto para rodar localmente ou via Docker no Dokploy.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import mimetypes
import os
import secrets
import sqlite3
import threading
import time
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

BASE_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = BASE_DIR / "public"
DATA_DIR = Path(os.environ.get("DATA_DIR", str(BASE_DIR / "data"))).resolve()
DB_PATH = DATA_DIR / "bookmarks.db"

HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8080"))
ENV_PASSWORD = os.environ.get("APP_PASSWORD", "").strip()

SESSION_COOKIE = "hub_session"
SESSION_TTL_SECONDS = 60 * 60 * 24 * 30  # 30 dias
MAX_BODY_BYTES = 1024 * 1024  # 1 MB

# Rate limit simples em memória para /api/auth/login (por IP)
LOGIN_WINDOW_SECONDS = 300
LOGIN_MAX_ATTEMPTS = 10
_login_attempts: dict[str, list[float]] = {}
_login_lock = threading.Lock()
_db_lock = threading.Lock()


def get_db() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


def hash_password(password: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 200_000)
    return f"pbkdf2_sha256${base64.b64encode(salt).decode()}${base64.b64encode(dk).decode()}"


def verify_password_hash(password: str, stored: str) -> bool:
    try:
        scheme, salt_b64, dk_b64 = stored.split("$", 2)
        if scheme != "pbkdf2_sha256":
            return False
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(dk_b64)
        actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 200_000)
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def init_db() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with _db_lock, get_db() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS categories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE COLLATE NOCASE,
                position INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS links (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                url TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                category_id INTEGER NULL REFERENCES categories(id) ON DELETE SET NULL,
                pinned INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                updated_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            """
        )

        # Garante um segredo persistente para assinatura dos cookies de sessão
        row = conn.execute("SELECT value FROM settings WHERE key = 'session_secret'").fetchone()
        if not row:
            conn.execute(
                "INSERT INTO settings (key, value) VALUES ('session_secret', ?)",
                (secrets.token_hex(32),),
            )

        # Seed inicial apenas na primeira criação do banco
        seeded = conn.execute("SELECT value FROM settings WHERE key = 'seeded'").fetchone()
        if not seeded:
            starter_categories = ["Trabalho", "Estudos", "Ferramentas"]
            cat_ids: dict[str, int] = {}
            for idx, name in enumerate(starter_categories):
                cur = conn.execute(
                    "INSERT INTO categories (name, position) VALUES (?, ?)",
                    (name, idx),
                )
                cat_ids[name] = cur.lastrowid

            starter_links = [
                (
                    "GitHub",
                    "https://github.com",
                    "Repositórios, projetos e código aberto",
                    cat_ids["Trabalho"],
                    1,
                ),
                (
                    "MDN Web Docs",
                    "https://developer.mozilla.org",
                    "Documentação de referência para HTML, CSS e JavaScript",
                    cat_ids["Estudos"],
                    0,
                ),
                (
                    "Excalidraw",
                    "https://excalidraw.com",
                    "Quadro branco rápido para diagramas e rascunhos",
                    cat_ids["Ferramentas"],
                    0,
                ),
            ]
            conn.executemany(
                """
                INSERT INTO links (title, url, description, category_id, pinned)
                VALUES (?, ?, ?, ?, ?)
                """,
                starter_links,
            )
            conn.execute("INSERT INTO settings (key, value) VALUES ('seeded', '1')")
        conn.commit()


def get_setting(conn: sqlite3.Connection, key: str) -> str | None:
    row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else None


def get_session_secret() -> bytes:
    with get_db() as conn:
        secret = get_setting(conn, "session_secret")
        if not secret:
            secret = secrets.token_hex(32)
            conn.execute(
                "INSERT OR REPLACE INTO settings (key, value) VALUES ('session_secret', ?)",
                (secret,),
            )
            conn.commit()
        return secret.encode("utf-8")


def needs_initial_setup() -> bool:
    if ENV_PASSWORD:
        return False
    with get_db() as conn:
        return get_setting(conn, "password_hash") is None


def check_credentials(password: str) -> bool:
    if not password:
        return False
    if ENV_PASSWORD:
        return hmac.compare_digest(password.encode("utf-8"), ENV_PASSWORD.encode("utf-8"))
    with get_db() as conn:
        stored = get_setting(conn, "password_hash")
        if not stored:
            return False
        return verify_password_hash(password, stored)


def create_session_token() -> str:
    exp = int(time.time()) + SESSION_TTL_SECONDS
    nonce = secrets.token_urlsafe(12)
    payload = f"{exp}.{nonce}"
    sig = hmac.new(get_session_secret(), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{payload}.{sig}"


def verify_session_token(token: str | None) -> bool:
    if not token:
        return False
    try:
        exp_str, nonce, sig = token.split(".", 2)
        exp = int(exp_str)
        if exp < int(time.time()):
            return False
        payload = f"{exp_str}.{nonce}"
        expected = hmac.new(
            get_session_secret(), payload.encode("utf-8"), hashlib.sha256
        ).hexdigest()
        return hmac.compare_digest(sig, expected)
    except Exception:
        return False


def normalize_url(raw_url: str) -> str | None:
    if not isinstance(raw_url, str):
        return None
    url = raw_url.strip()
    if not url or len(url) > 2048:
        return None
    if not any(url.lower().startswith(p) for p in ("http://", "https://", "mailto:", "tel:")):
        if "://" in url:
            return None
        url = "https://" + url
    parsed = urlparse(url)
    if parsed.scheme in ("http", "https") and not parsed.netloc:
        return None
    if parsed.scheme not in ("http", "https", "mailto", "tel"):
        return None
    return url


def derive_title_from_url(url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme == "mailto":
        return parsed.path or "E-mail"
    host = (parsed.netloc or url).removeprefix("www.")
    return host or "Link"


def is_rate_limited(client_ip: str) -> bool:
    now = time.time()
    with _login_lock:
        attempts = [t for t in _login_attempts.get(client_ip, []) if now - t < LOGIN_WINDOW_SECONDS]
        _login_attempts[client_ip] = attempts
        return len(attempts) >= LOGIN_MAX_ATTEMPTS


def record_failed_login(client_ip: str) -> None:
    now = time.time()
    with _login_lock:
        attempts = _login_attempts.setdefault(client_ip, [])
        attempts.append(now)


def clear_login_attempts(client_ip: str) -> None:
    with _login_lock:
        _login_attempts.pop(client_ip, None)


class HubRequestHandler(BaseHTTPRequestHandler):
    server_version = "HubBookmarks/1.0"

    def log_message(self, format: str, *args) -> None:
        # Log limpo no stdout (útil nos logs do Dokploy)
        print(f"[{self.log_date_time_string()}] {self.client_ip()} - {format % args}", flush=True)

    def client_ip(self) -> str:
        forwarded = self.headers.get("X-Forwarded-For", "").split(",")[0].strip()
        return forwarded or self.client_address[0]

    def is_https(self) -> bool:
        return self.headers.get("X-Forwarded-Proto", "").lower() == "https"

    def get_session_cookie(self) -> str | None:
        raw = self.headers.get("Cookie")
        if not raw:
            return None
        jar = cookies.SimpleCookie()
        try:
            jar.load(raw)
        except Exception:
            return None
        morsel = jar.get(SESSION_COOKIE)
        return morsel.value if morsel else None

    def is_authenticated(self) -> bool:
        return verify_session_token(self.get_session_cookie())

    def send_json(self, status: int, payload: dict, extra_headers: dict[str, str] | None = None) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def build_cookie_header(self, value: str, max_age: int) -> str:
        parts = [
            f"{SESSION_COOKIE}={value}",
            "Path=/",
            "HttpOnly",
            "SameSite=Lax",
            f"Max-Age={max_age}",
        ]
        if self.is_https():
            parts.append("Secure")
        return "; ".join(parts)

    def read_json_body(self) -> dict | None:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_json(400, {"error": "Content-Length inválido."})
            return None
        if length <= 0 or length > MAX_BODY_BYTES:
            self.send_json(400, {"error": "Corpo da requisição inválido ou grande demais."})
            return None
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            self.send_json(400, {"error": "JSON inválido."})
            return None
        if not isinstance(data, dict):
            self.send_json(400, {"error": "Esperado objeto JSON."})
            return None
        return data

    def require_auth(self) -> bool:
        if not self.is_authenticated():
            self.send_json(401, {"error": "Autenticação necessária."})
            return False
        return True

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/health":
            self.send_json(200, {"status": "ok"})
            return

        if path == "/api/auth/status":
            self.send_json(
                200,
                {
                    "authenticated": self.is_authenticated(),
                    "needsSetup": needs_initial_setup(),
                },
            )
            return

        if path == "/api/data":
            if not self.require_auth():
                return
            self.handle_get_data()
            return

        if path == "/api/export":
            if not self.require_auth():
                return
            self.handle_export()
            return

        if path.startswith("/api/"):
            self.send_json(404, {"error": "Endpoint não encontrado."})
            return

        self.serve_static(path)

    def do_POST(self) -> None:
        path = urlparse(self.path).path

        if path == "/api/auth/setup":
            self.handle_setup()
            return
        if path == "/api/auth/login":
            self.handle_login()
            return
        if path == "/api/auth/logout":
            self.send_json(
                200,
                {"ok": True},
                {"Set-Cookie": self.build_cookie_header("", 0)},
            )
            return

        if not self.require_auth():
            return

        if path == "/api/categories":
            self.handle_create_category()
            return
        if path == "/api/links":
            self.handle_create_link()
            return
        if path == "/api/import":
            self.handle_import()
            return

        self.send_json(404, {"error": "Endpoint não encontrado."})

    def do_PUT(self) -> None:
        path = urlparse(self.path).path
        if not self.require_auth():
            return

        if path.startswith("/api/categories/"):
            cat_id = self.parse_id(path.removeprefix("/api/categories/"))
            if cat_id is not None:
                self.handle_update_category(cat_id)
                return

        if path.startswith("/api/links/"):
            link_id = self.parse_id(path.removeprefix("/api/links/"))
            if link_id is not None:
                self.handle_update_link(link_id)
                return

        self.send_json(404, {"error": "Endpoint não encontrado."})

    def do_PATCH(self) -> None:
        path = urlparse(self.path).path
        if not self.require_auth():
            return

        if path.startswith("/api/links/") and path.endswith("/pin"):
            raw_id = path.removeprefix("/api/links/").removesuffix("/pin")
            link_id = self.parse_id(raw_id)
            if link_id is not None:
                self.handle_toggle_pin(link_id)
                return

        self.send_json(404, {"error": "Endpoint não encontrado."})

    def do_DELETE(self) -> None:
        path = urlparse(self.path).path
        if not self.require_auth():
            return

        if path.startswith("/api/categories/"):
            cat_id = self.parse_id(path.removeprefix("/api/categories/"))
            if cat_id is not None:
                self.handle_delete_category(cat_id)
                return

        if path.startswith("/api/links/"):
            link_id = self.parse_id(path.removeprefix("/api/links/"))
            if link_id is not None:
                self.handle_delete_link(link_id)
                return

        self.send_json(404, {"error": "Endpoint não encontrado."})

    def parse_id(self, raw: str) -> int | None:
        if raw.isdigit():
            val = int(raw)
            if val > 0:
                return val
        self.send_json(400, {"error": "ID inválido."})
        return None

    # ---- Auth handlers ----

    def handle_setup(self) -> None:
        if not needs_initial_setup():
            self.send_json(409, {"error": "A senha de acesso já está configurada."})
            return
        body = self.read_json_body()
        if body is None:
            return
        password = str(body.get("password", "")).strip()
        if len(password) < 4:
            self.send_json(400, {"error": "A senha precisa ter pelo menos 4 caracteres."})
            return

        with _db_lock, get_db() as conn:
            if get_setting(conn, "password_hash") is not None:
                self.send_json(409, {"error": "A senha de acesso já está configurada."})
                return
            conn.execute(
                "INSERT INTO settings (key, value) VALUES ('password_hash', ?)",
                (hash_password(password),),
            )
            conn.commit()

        token = create_session_token()
        self.send_json(
            200,
            {"ok": True},
            {"Set-Cookie": self.build_cookie_header(token, SESSION_TTL_SECONDS)},
        )

    def handle_login(self) -> None:
        if needs_initial_setup():
            self.send_json(400, {"error": "Defina uma senha inicial antes de entrar."})
            return
        ip = self.client_ip()
        if is_rate_limited(ip):
            self.send_json(429, {"error": "Muitas tentativas incorretas. Aguarde alguns minutos."})
            return

        body = self.read_json_body()
        if body is None:
            return
        password = str(body.get("password", ""))
        if not check_credentials(password):
            record_failed_login(ip)
            self.send_json(401, {"error": "Senha incorreta."})
            return

        clear_login_attempts(ip)
        token = create_session_token()
        self.send_json(
            200,
            {"ok": True},
            {"Set-Cookie": self.build_cookie_header(token, SESSION_TTL_SECONDS)},
        )

    # ---- Data handlers ----

    def fetch_all_data(self) -> dict:
        with get_db() as conn:
            cats = conn.execute(
                "SELECT id, name, position, created_at FROM categories ORDER BY position ASC, name COLLATE NOCASE ASC"
            ).fetchall()
            links = conn.execute(
                """
                SELECT id, title, url, description, category_id, pinned, created_at, updated_at
                FROM links
                ORDER BY pinned DESC, updated_at DESC, id DESC
                """
            ).fetchall()
        return {
            "categories": [dict(row) for row in cats],
            "links": [
                {**dict(row), "pinned": bool(row["pinned"])}
                for row in links
            ],
        }

    def handle_get_data(self) -> None:
        self.send_json(200, self.fetch_all_data())

    def handle_create_category(self) -> None:
        body = self.read_json_body()
        if body is None:
            return
        name = str(body.get("name", "")).strip()
        if not name or len(name) > 40:
            self.send_json(400, {"error": "Informe um nome de pasta entre 1 e 40 caracteres."})
            return

        with _db_lock, get_db() as conn:
            try:
                next_pos = conn.execute("SELECT COALESCE(MAX(position), -1) + 1 FROM categories").fetchone()[0]
                cur = conn.execute(
                    "INSERT INTO categories (name, position) VALUES (?, ?)",
                    (name, next_pos),
                )
                conn.commit()
                row = conn.execute(
                    "SELECT id, name, position, created_at FROM categories WHERE id = ?",
                    (cur.lastrowid,),
                ).fetchone()
            except sqlite3.IntegrityError:
                self.send_json(409, {"error": "Já existe uma pasta com esse nome."})
                return

        self.send_json(201, {"category": dict(row)})

    def handle_update_category(self, cat_id: int) -> None:
        body = self.read_json_body()
        if body is None:
            return
        name = str(body.get("name", "")).strip()
        if not name or len(name) > 40:
            self.send_json(400, {"error": "Informe um nome de pasta entre 1 e 40 caracteres."})
            return

        with _db_lock, get_db() as conn:
            try:
                cur = conn.execute("UPDATE categories SET name = ? WHERE id = ?", (name, cat_id))
                conn.commit()
                if cur.rowcount == 0:
                    self.send_json(404, {"error": "Pasta não encontrada."})
                    return
                row = conn.execute(
                    "SELECT id, name, position, created_at FROM categories WHERE id = ?",
                    (cat_id,),
                ).fetchone()
            except sqlite3.IntegrityError:
                self.send_json(409, {"error": "Já existe outra pasta com esse nome."})
                return

        self.send_json(200, {"category": dict(row)})

    def handle_delete_category(self, cat_id: int) -> None:
        with _db_lock, get_db() as conn:
            cur = conn.execute("DELETE FROM categories WHERE id = ?", (cat_id,))
            conn.commit()
            if cur.rowcount == 0:
                self.send_json(404, {"error": "Pasta não encontrada."})
                return
        self.send_json(200, {"ok": True})

    def parse_category_id(self, conn: sqlite3.Connection, raw) -> tuple[bool, int | None]:
        if raw is None or raw == "":
            return True, None
        try:
            cat_id = int(raw)
        except (ValueError, TypeError):
            return False, None
        exists = conn.execute("SELECT 1 FROM categories WHERE id = ?", (cat_id,)).fetchone()
        if not exists:
            return False, None
        return True, cat_id

    def handle_create_link(self) -> None:
        body = self.read_json_body()
        if body is None:
            return
        url = normalize_url(body.get("url", ""))
        if not url:
            self.send_json(400, {"error": "Informe uma URL válida (ex.: https://exemplo.com)."})
            return

        title = str(body.get("title", "")).strip() or derive_title_from_url(url)
        if len(title) > 120:
            self.send_json(400, {"error": "O título pode ter no máximo 120 caracteres."})
            return
        description = str(body.get("description", "")).strip()[:280]
        pinned = 1 if bool(body.get("pinned", False)) else 0

        with _db_lock, get_db() as conn:
            ok, cat_id = self.parse_category_id(conn, body.get("category_id"))
            if not ok:
                self.send_json(400, {"error": "Pasta selecionada não encontrada."})
                return
            cur = conn.execute(
                """
                INSERT INTO links (title, url, description, category_id, pinned)
                VALUES (?, ?, ?, ?, ?)
                """,
                (title, url, description, cat_id, pinned),
            )
            conn.commit()
            row = conn.execute(
                "SELECT id, title, url, description, category_id, pinned, created_at, updated_at FROM links WHERE id = ?",
                (cur.lastrowid,),
            ).fetchone()

        self.send_json(201, {"link": {**dict(row), "pinned": bool(row["pinned"])}})

    def handle_update_link(self, link_id: int) -> None:
        body = self.read_json_body()
        if body is None:
            return
        url = normalize_url(body.get("url", ""))
        if not url:
            self.send_json(400, {"error": "Informe uma URL válida."})
            return

        title = str(body.get("title", "")).strip() or derive_title_from_url(url)
        if len(title) > 120:
            self.send_json(400, {"error": "O título pode ter no máximo 120 caracteres."})
            return
        description = str(body.get("description", "")).strip()[:280]
        pinned = 1 if bool(body.get("pinned", False)) else 0

        with _db_lock, get_db() as conn:
            ok, cat_id = self.parse_category_id(conn, body.get("category_id"))
            if not ok:
                self.send_json(400, {"error": "Pasta selecionada não encontrada."})
                return
            cur = conn.execute(
                """
                UPDATE links
                SET title = ?, url = ?, description = ?, category_id = ?, pinned = ?, updated_at = datetime('now')
                WHERE id = ?
                """,
                (title, url, description, cat_id, pinned, link_id),
            )
            conn.commit()
            if cur.rowcount == 0:
                self.send_json(404, {"error": "Link não encontrado."})
                return
            row = conn.execute(
                "SELECT id, title, url, description, category_id, pinned, created_at, updated_at FROM links WHERE id = ?",
                (link_id,),
            ).fetchone()

        self.send_json(200, {"link": {**dict(row), "pinned": bool(row["pinned"])}})

    def handle_toggle_pin(self, link_id: int) -> None:
        with _db_lock, get_db() as conn:
            row = conn.execute("SELECT pinned FROM links WHERE id = ?", (link_id,)).fetchone()
            if not row:
                self.send_json(404, {"error": "Link não encontrado."})
                return
            new_pinned = 0 if row["pinned"] else 1
            conn.execute(
                "UPDATE links SET pinned = ?, updated_at = datetime('now') WHERE id = ?",
                (new_pinned, link_id),
            )
            conn.commit()
            updated = conn.execute(
                "SELECT id, title, url, description, category_id, pinned, created_at, updated_at FROM links WHERE id = ?",
                (link_id,),
            ).fetchone()
        self.send_json(200, {"link": {**dict(updated), "pinned": bool(updated["pinned"])}})

    def handle_delete_link(self, link_id: int) -> None:
        with _db_lock, get_db() as conn:
            cur = conn.execute("DELETE FROM links WHERE id = ?", (link_id,))
            conn.commit()
            if cur.rowcount == 0:
                self.send_json(404, {"error": "Link não encontrado."})
                return
        self.send_json(200, {"ok": True})

    def handle_export(self) -> None:
        data = self.fetch_all_data()
        cat_by_id = {c["id"]: c["name"] for c in data["categories"]}
        export_payload = {
            "version": 1,
            "exported_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "categories": [c["name"] for c in data["categories"]],
            "links": [
                {
                    "title": item["title"],
                    "url": item["url"],
                    "description": item["description"],
                    "category": cat_by_id.get(item["category_id"]),
                    "pinned": item["pinned"],
                }
                for item in data["links"]
            ],
        }
        self.send_json(
            200,
            export_payload,
            {"Content-Disposition": 'attachment; filename="meus-links-backup.json"'},
        )

    def handle_import(self) -> None:
        body = self.read_json_body()
        if body is None:
            return
        raw_cats = body.get("categories", [])
        raw_links = body.get("links", [])
        if not isinstance(raw_cats, list) or not isinstance(raw_links, list):
            self.send_json(400, {"error": "Formato de backup inválido."})
            return

        added_cats = 0
        added_links = 0

        with _db_lock, get_db() as conn:
            existing_cats = {
                row["name"].lower(): row["id"]
                for row in conn.execute("SELECT id, name FROM categories").fetchall()
            }
            next_pos = conn.execute("SELECT COALESCE(MAX(position), -1) + 1 FROM categories").fetchone()[0]

            def ensure_cat(name: str | None) -> int | None:
                nonlocal added_cats, next_pos
                if not isinstance(name, str):
                    return None
                clean = name.strip()[:40]
                if not clean:
                    return None
                key = clean.lower()
                if key in existing_cats:
                    return existing_cats[key]
                cur = conn.execute(
                    "INSERT INTO categories (name, position) VALUES (?, ?)",
                    (clean, next_pos),
                )
                next_pos += 1
                added_cats += 1
                existing_cats[key] = cur.lastrowid
                return cur.lastrowid

            for c in raw_cats:
                ensure_cat(c["name"] if isinstance(c, dict) else c)

            existing_urls = {
                row["url"] for row in conn.execute("SELECT url FROM links").fetchall()
            }

            for item in raw_links:
                if not isinstance(item, dict):
                    continue
                url = normalize_url(item.get("url", ""))
                if not url or url in existing_urls:
                    continue
                title = str(item.get("title", "")).strip()[:120] or derive_title_from_url(url)
                description = str(item.get("description", "")).strip()[:280]
                cat_id = ensure_cat(item.get("category"))
                pinned = 1 if bool(item.get("pinned", False)) else 0
                conn.execute(
                    """
                    INSERT INTO links (title, url, description, category_id, pinned)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (title, url, description, cat_id, pinned),
                )
                existing_urls.add(url)
                added_links += 1

            conn.commit()

        self.send_json(200, {"addedCategories": added_cats, "addedLinks": added_links})

    # ---- Static file serving (somente dentro de /public) ----

    def serve_static(self, req_path: str) -> None:
        rel = req_path.lstrip("/")
        if not rel or rel == "/":
            rel = "index.html"

        target = (PUBLIC_DIR / rel).resolve()
        try:
            target.relative_to(PUBLIC_DIR.resolve())
        except ValueError:
            self.send_error(403)
            return

        if not target.is_file():
            self.send_error(404)
            return

        content_type, _ = mimetypes.guess_type(str(target))
        if not content_type:
            content_type = "application/octet-stream"
        if content_type.startswith(("text/", "application/javascript")):
            content_type += "; charset=utf-8"

        data = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        if target.suffix in (".svg", ".png", ".ico"):
            self.send_header("Cache-Control", "public, max-age=86400")
        else:
            self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)


def main() -> None:
    init_db()
    server = ThreadingHTTPServer((HOST, PORT), HubRequestHandler)
    mode = "APP_PASSWORD (env)" if ENV_PASSWORD else "Setup pela interface / SQLite"
    print(f"Meus Links rodando em http://{HOST}:{PORT} | Banco: {DB_PATH} | Auth: {mode}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nEncerrando servidor...", flush=True)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
