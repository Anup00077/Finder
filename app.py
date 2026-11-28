#!/usr/bin/env python3
"""Finder - Campus Lost and Found.

Run:          python app.py
Phone access: python app.py --host 0.0.0.0
Make admin:   python app.py make-admin you@example.com

Uses only the Python standard library (Python 3.8+). No packages to install.
"""
import argparse
import base64
import datetime
import hashlib
import hmac
import json
import mimetypes
import os
import re
import secrets
import sqlite3
import time
from contextlib import contextmanager
from http import HTTPStatus
from http.cookies import SimpleCookie
from pathlib import Path
from socketserver import ThreadingMixIn
from urllib.parse import urlsplit
from wsgiref.simple_server import WSGIRequestHandler, WSGIServer, make_server

BASE = Path(__file__).resolve().parent
STATIC = BASE / "static"
DATA = Path(os.environ.get("FINDER_DATA", BASE / "data")).resolve()
UPLOADS = DATA / "uploads"
DB_PATH = DATA / "finder.db"

# Optional: set FINDER_EMAIL_DOMAIN=yourcollege.edu to limit who can sign up.
EMAIL_DOMAIN = os.environ.get("FINDER_EMAIL_DOMAIN", "").lower().lstrip("@")

CATEGORIES = ["Electronics", "ID Cards & Documents", "Books & Stationery",
              "Clothing", "Accessories", "Keys", "Bags & Wallets", "Other"]
SESSION_DAYS = 30
MAX_BODY = 20 * 1024 * 1024
MAX_PHOTO = 5 * 1024 * 1024
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
FAILED_LOGINS = {}

SCHEMA = """
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, first TEXT NOT NULL, last TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE, pw TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS reports(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'form',
  name TEXT NOT NULL DEFAULT '', category TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  brand TEXT NOT NULL DEFAULT '', colour TEXT NOT NULL DEFAULT '', marks TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL, time TEXT NOT NULL DEFAULT '', location TEXT NOT NULL,
  first TEXT NOT NULL DEFAULT '', last TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', share INTEGER NOT NULL DEFAULT 0,
  photos TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'Open',
  hidden INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS flags(
  report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL, created TEXT NOT NULL, PRIMARY KEY(report_id, user_id));
CREATE TABLE IF NOT EXISTS notes(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  text TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL);
"""


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status, self.message = status, message


@contextmanager
def database():
    conn = sqlite3.connect(str(DB_PATH), timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    try:
        with conn:  # commits on success, rolls back on error
            yield conn
    finally:
        conn.close()


def init_storage():
    UPLOADS.mkdir(parents=True, exist_ok=True)
    with database() as db:
        db.executescript(SCHEMA)


def now():
    return datetime.datetime.now().isoformat(timespec="seconds")


# ---------------------------------------------------------------- accounts
def hash_password(password, salt=None):
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 310000)
    return salt + "$" + digest.hex()


def check_password(password, stored):
    return hmac.compare_digest(hash_password(password, stored.split("$")[0]), stored)


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def public_user(u):
    if not u:
        return None
    return {k: u[k] for k in ("id", "first", "last", "email", "is_admin")}


def text(data, key, label, limit=200, required=False):
    value = data.get(key, "")
    if not isinstance(value, str):
        raise ApiError(400, label + " is not valid.")
    value = value.strip()
    if required and not value:
        raise ApiError(400, label + " is required.")
    if len(value) > limit:
        raise ApiError(400, "%s is too long (maximum %d characters)." % (label, limit))
    return value


def need_user(req):
    if not req["user"]:
        raise ApiError(401, "Please sign in first.")
    return req["user"]


def need_admin(req):
    if not need_user(req)["is_admin"]:
        raise ApiError(403, "Only campus administrators can do this.")
    return req["user"]


def start_session(req, db, user_id):
    token = secrets.token_urlsafe(32)
    db.execute("DELETE FROM sessions WHERE expires < ?", (int(time.time()),))
    db.execute("INSERT INTO sessions VALUES(?,?,?)",
               (token_hash(token), user_id, int(time.time()) + SESSION_DAYS * 86400))
    set_cookie(req, token, SESSION_DAYS * 86400)


def set_cookie(req, value, max_age):
    cookie = "finder_session=%s; Path=/; HttpOnly; SameSite=Lax; Max-Age=%d" % (value, max_age)
    if req["secure"]:
        cookie += "; Secure"
    req["headers"].append(("Set-Cookie", cookie))


def register(req, db):
    d = req["data"]
    first = text(d, "first", "First name", 60, True)
    last = text(d, "last", "Last name", 60)
    email = text(d, "email", "Email", 120, True).lower()
    password = d.get("password", "")
    if not EMAIL_RE.match(email):
        raise ApiError(400, "Enter a valid email address.")
    if EMAIL_DOMAIN and not email.endswith("@" + EMAIL_DOMAIN):
        raise ApiError(400, "Please use your @%s email address." % EMAIL_DOMAIN)
    if not isinstance(password, str) or not 8 <= len(password) <= 200:
        raise ApiError(400, "Password must be at least 8 characters.")
    try:
        cur = db.execute("INSERT INTO users(first,last,email,pw,created) VALUES(?,?,?,?,?)",
                         (first, last, email, hash_password(password), now()))
    except sqlite3.IntegrityError:
        raise ApiError(409, "An account with this email already exists.")
    start_session(req, db, cur.lastrowid)
    return {"ok": True}


def login(req, db):
    d = req["data"]
    email = text(d, "email", "Email", 120, True).lower()
    password = d.get("password", "")
    key = (req["ip"], email)
    recent = [t for t in FAILED_LOGINS.get(key, []) if t > time.time() - 600]
    if len(recent) >= 8:
        raise ApiError(429, "Too many attempts. Try again in a few minutes.")
    user = db.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
    if not user or not isinstance(password, str) or not check_password(password[:200], user["pw"]):
        FAILED_LOGINS[key] = recent + [time.time()]
        raise ApiError(401, "Wrong email or password.")
    FAILED_LOGINS.pop(key, None)
    start_session(req, db, user["id"])
    return {"ok": True}


def logout(req, db):
    if req["token"]:
        db.execute("DELETE FROM sessions WHERE token=?", (token_hash(req["token"]),))
    set_cookie(req, "", 0)
    return {"ok": True}


def me(req, db):
    user = req["user"]
    unread = 0
    if user:
        unread = db.execute("SELECT COUNT(*) FROM notes n JOIN reports r ON r.id=n.report_id "
                            "WHERE n.user_id=? AND n.seen=0 AND r.hidden=0", (user["id"],)).fetchone()[0]
    return {"user": public_user(user), "unread": unread, "categories": CATEGORIES}


# ---------------------------------------------------------------- photos
def save_photo(data_url):
    match = re.match(r"^data:image/(?:jpeg|png|webp);base64,(.+)$", data_url, re.S)
    if not match:
        raise ApiError(400, "Photos must be JPG, PNG or WebP images.")
    try:
        raw = base64.b64decode(match.group(1), validate=True)
    except ValueError:
        raise ApiError(400, "A photo could not be read.")
    if len(raw) > MAX_PHOTO:
        raise ApiError(400, "Each photo must be under 5 MB.")
    if raw.startswith(b"\xff\xd8\xff"):
        ext = ".jpg"
    elif raw.startswith(b"\x89PNG\r\n\x1a\n"):
        ext = ".png"
    elif raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        ext = ".webp"
    else:
        raise ApiError(400, "Photos must be JPG, PNG or WebP images.")
    name = secrets.token_hex(16) + ext
    (UPLOADS / name).write_bytes(raw)
    return name


def delete_photos(names):
    for name in names:
        try:
            (UPLOADS / name).unlink()
        except FileNotFoundError:
            pass


# ---------------------------------------------------------------- reports
def serialize(row, user, full=False):
    mine = bool(user and (user["id"] == row["user_id"]))
    admin = bool(user and user["is_admin"])
    keys = ["id", "kind", "source", "name", "category", "description", "brand", "colour",
            "date", "time", "location", "status", "hidden", "created"]
    out = {k: row[k] for k in keys}
    out["photos"] = json.loads(row["photos"])
    out["reporter"] = (row["first"] + " " + row["last"]).strip()
    out["mine"] = mine
    if full:
        # Distinctive marks stay private so they can be used to verify ownership.
        if mine or admin:
            for k in ("marks", "first", "last", "email", "area", "phone", "share"):
                out[k] = row[k]
        elif user and row["share"]:
            out["contact"] = {"email": row["email"],
                              "phone": (row["area"] + " " + row["phone"]).strip()}
    return out


def find_report(db, req, report_id):
    row = db.execute("SELECT * FROM reports WHERE id=?", (report_id,)).fetchone()
    user = req["user"]
    if not row or (row["hidden"] and not (user and (user["is_admin"] or user["id"] == row["user_id"]))):
        raise ApiError(404, "This report was not found.")
    return row


def owned_report(db, req, report_id):
    user = need_user(req)
    row = find_report(db, req, report_id)
    if row["user_id"] != user["id"] and not user["is_admin"]:
        raise ApiError(403, "You can only change your own reports.")
    return row


def list_reports(req, db):
    rows = db.execute("SELECT * FROM reports WHERE hidden=0 ORDER BY id DESC LIMIT 500")
    return {"reports": [serialize(r, req["user"]) for r in rows]}


def my_reports(req, db):
    user = need_user(req)
    rows = db.execute("SELECT * FROM reports WHERE user_id=? ORDER BY id DESC", (user["id"],))
    return {"reports": [serialize(r, user) for r in rows]}


def get_report(req, db, report_id):
    row = find_report(db, req, report_id)
    if req["user"]:
        db.execute("UPDATE notes SET seen=1 WHERE user_id=? AND report_id=?",
                   (req["user"]["id"], report_id))
    return {"report": serialize(row, req["user"], full=True)}


def read_report_form(d, kind, source):
    scan = source == "scan"
    r = {"category": text(d, "category", "Category", 60, True),
         "location": text(d, "location", "Location", 200, True),
         "date": text(d, "date", "Date", 10, True),
         "time": text(d, "time", "Time", 5, not scan),
         "email": text(d, "email", "Email", 120, scan or kind == "lost")}
    if r["category"] not in CATEGORIES:
        raise ApiError(400, "Choose a category from the list.")
    try:
        day = datetime.datetime.strptime(r["date"], "%Y-%m-%d").date()
    except ValueError:
        raise ApiError(400, "Enter a valid date.")
    if day > datetime.date.today() + datetime.timedelta(days=1):
        raise ApiError(400, "The date cannot be in the future.")
    if r["time"] and not re.match(r"^([01]\d|2[0-3]):[0-5]\d$", r["time"]):
        raise ApiError(400, "Enter a valid time.")
    if r["email"] and not EMAIL_RE.match(r["email"]):
        raise ApiError(400, "Enter a valid email address.")
    if d.get("share") is not True:
        raise ApiError(400, "Please tick the box to share your contact details.")
    r["share"] = 1
    if scan:
        r["brand"] = text(d, "brand", "Brand or model", 100)
        r["colour"] = text(d, "colour", "Colour", 60)
        r["marks"] = text(d, "marks", "Distinctive marks", 1000)
        item = r["brand"] or r["category"]
        r["name"] = (r["colour"] + " " + item).strip()
        r["description"] = ""
    else:
        r["name"] = text(d, "name", "Name", 120, True)
        r["description"] = text(d, "description", "Description", 2000, True)
        r["first"] = text(d, "first", "First name", 60, True)
        r["last"] = text(d, "last", "Last name", 60, True)
        r["area"] = text(d, "area", "Area code", 8)
        r["phone"] = text(d, "phone", "Phone number", 20)
        if (r["area"] + r["phone"]) and not re.match(r"^[0-9+\- ]+$", r["area"] + r["phone"]):
            raise ApiError(400, "Phone number can contain only digits, spaces, + and -.")
    return r


def build_photos(d, old, source):
    items = d.get("photos", [])
    limit = 3 if source == "scan" else 1
    if not isinstance(items, list) or len(items) > limit:
        raise ApiError(400, "You can add up to %d photo(s)." % limit)
    if source == "scan" and not items:
        raise ApiError(400, "Item photos are required.")
    result, created = [], []
    try:
        for item in items:
            if isinstance(item, str) and item in old:
                result.append(item)
            elif isinstance(item, str):
                created.append(save_photo(item))
                result.append(created[-1])
            else:
                raise ApiError(400, "A photo could not be read.")
    except ApiError:
        delete_photos(created)
        raise
    return result


def notify(db, user_id, report_id, message):
    db.execute("INSERT INTO notes(user_id,report_id,text,created) VALUES(?,?,?,?)",
               (user_id, report_id, message, now()))


def create_report(req, db):
    user = need_user(req)
    d = req["data"]
    kind, source = d.get("kind"), d.get("source", "form")
    if kind not in ("lost", "found") or source not in ("form", "scan") or (source == "scan" and kind != "found"):
        raise ApiError(400, "Unknown report type.")
    r = read_report_form(d, kind, source)
    if source == "scan":
        r["first"], r["last"] = user["first"], user["last"]
    r.update(user_id=user["id"], kind=kind, source=source, created=now(),
             photos=json.dumps(build_photos(d, [], source)))
    cols = list(r)  # column names come from this file, never from the request
    cur = db.execute("INSERT INTO reports(%s) VALUES(%s)" % (",".join(cols), ",".join("?" * len(cols))),
                     [r[c] for c in cols])
    new_id = cur.lastrowid

    related = d.get("related")
    target = None
    if isinstance(related, int) and kind == "found":
        target = db.execute("SELECT * FROM reports WHERE id=? AND kind='lost' AND hidden=0",
                            (related,)).fetchone()
        if target and target["user_id"] != user["id"]:
            notify(db, target["user_id"], new_id, "Someone may have found your item: " + target["name"])

    # Tell owners of open reports in the same category about a possible match.
    other = "lost" if kind == "found" else "found"
    for row in db.execute("SELECT DISTINCT user_id FROM reports WHERE kind=? AND category=? AND "
                          "status='Open' AND hidden=0 AND user_id<>? LIMIT 100",
                          (other, r["category"], user["id"])).fetchall():
        if not (target and row["user_id"] == target["user_id"]):
            notify(db, row["user_id"], new_id,
                   "Possible match: a new %s report in %s." % (kind, r["category"]))
    return {"id": new_id}


def update_report(req, db, report_id):
    row = owned_report(db, req, report_id)
    r = read_report_form(req["data"], row["kind"], row["source"])
    old = json.loads(row["photos"])
    new = build_photos(req["data"], old, row["source"])
    r["photos"] = json.dumps(new)
    cols = list(r)
    db.execute("UPDATE reports SET %s WHERE id=?" % ",".join(c + "=?" for c in cols),
               [r[c] for c in cols] + [report_id])
    db.commit()
    delete_photos(set(old) - set(new))
    return {"id": report_id}


def delete_report(req, db, report_id):
    row = owned_report(db, req, report_id)
    db.execute("DELETE FROM reports WHERE id=?", (report_id,))
    db.commit()
    delete_photos(json.loads(row["photos"]))
    return {"ok": True}


def set_status(req, db, report_id):
    row = owned_report(db, req, report_id)
    closed = "Found" if row["kind"] == "lost" else "Returned"
    status = req["data"].get("status")
    if status not in ("Open", closed):
        raise ApiError(400, "Unknown status.")
    db.execute("UPDATE reports SET status=? WHERE id=?", (status, report_id))
    if row["user_id"] != req["user"]["id"]:
        notify(db, row["user_id"], report_id, "An admin changed your report status to %s." % status)
    return {"ok": True}


def flag_report(req, db, report_id):
    user = need_user(req)
    find_report(db, req, report_id)
    reason = text(req["data"], "reason", "Reason", 500, True)
    db.execute("INSERT OR REPLACE INTO flags VALUES(?,?,?,?)", (report_id, user["id"], reason, now()))
    return {"ok": True}


def notifications(req, db):
    user = need_user(req)
    rows = db.execute("SELECT n.report_id, n.text, n.seen, n.created FROM notes n "
                      "JOIN reports r ON r.id=n.report_id WHERE n.user_id=? AND r.hidden=0 "
                      "ORDER BY n.id DESC LIMIT 50", (user["id"],))
    result = [dict(r) for r in rows]
    db.execute("UPDATE notes SET seen=1 WHERE user_id=?", (user["id"],))
    return {"notifications": result}


# ---------------------------------------------------------------- admin
def admin_list(req, db):
    user = need_admin(req)
    reports = []
    for row in db.execute("SELECT * FROM reports ORDER BY id DESC").fetchall():
        item = serialize(row, user, full=True)
        item["flags"] = [dict(f) for f in db.execute(
            "SELECT f.reason, f.created, u.email AS by_email FROM flags f "
            "JOIN users u ON u.id=f.user_id WHERE report_id=?", (row["id"],))]
        reports.append(item)
    reports.sort(key=lambda x: -len(x["flags"]))
    return {"reports": reports,
            "users": db.execute("SELECT COUNT(*) FROM users").fetchone()[0]}


def admin_moderate(req, db, report_id):
    need_admin(req)
    row = find_report(db, req, report_id)
    action = req["data"].get("action")
    if action in ("hide", "show"):
        db.execute("UPDATE reports SET hidden=? WHERE id=?", (int(action == "hide"), report_id))
        if action == "hide":
            notify(db, row["user_id"], report_id, "An admin hid your report: " + row["name"])
    elif action == "clear":
        db.execute("DELETE FROM flags WHERE report_id=?", (report_id,))
    else:
        raise ApiError(400, "Unknown action.")
    return {"ok": True}


ROUTES = [
    ("GET", r"/api/me", me),
    ("POST", r"/api/register", register),
    ("POST", r"/api/login", login),
    ("POST", r"/api/logout", logout),
    ("GET", r"/api/reports", list_reports),
    ("POST", r"/api/reports", create_report),
    ("GET", r"/api/my-reports", my_reports),
    ("GET", r"/api/reports/(\d{1,12})", get_report),
    ("PUT", r"/api/reports/(\d{1,12})", update_report),
    ("DELETE", r"/api/reports/(\d{1,12})", delete_report),
    ("POST", r"/api/reports/(\d{1,12})/status", set_status),
    ("POST", r"/api/reports/(\d{1,12})/flag", flag_report),
    ("GET", r"/api/notifications", notifications),
    ("GET", r"/api/admin/reports", admin_list),
    ("POST", r"/api/admin/reports/(\d{1,12})", admin_moderate),
]


# ---------------------------------------------------------------- web server
def handle_api(environ, headers):
    method, path = environ["REQUEST_METHOD"], environ.get("PATH_INFO", "")
    handler = match = None
    for route_method, pattern, func in ROUTES:
        found = re.fullmatch(pattern, path)
        if found and route_method == method:
            handler, match = func, found
            break
    if not handler:
        raise ApiError(404, "Not found.")

    data = {}
    if method != "GET":
        # JSON-only requests plus an origin check block cross-site form posts.
        if not environ.get("CONTENT_TYPE", "").startswith("application/json"):
            raise ApiError(415, "Requests must be JSON.")
        origin = environ.get("HTTP_ORIGIN")
        if origin and urlsplit(origin).netloc != environ.get("HTTP_HOST"):
            raise ApiError(403, "Request blocked.")
        try:
            length = int(environ.get("CONTENT_LENGTH") or 0)
        except ValueError:
            raise ApiError(400, "Bad request.")
        if length < 0 or length > MAX_BODY:
            raise ApiError(413, "The upload is too large.")
        try:
            data = json.loads(environ["wsgi.input"].read(length) or b"{}")
        except (ValueError, UnicodeDecodeError):
            raise ApiError(400, "Bad request.")
        if not isinstance(data, dict):
            raise ApiError(400, "Bad request.")

    cookie = SimpleCookie()
    cookie.load(environ.get("HTTP_COOKIE", ""))
    token = cookie["finder_session"].value if "finder_session" in cookie else ""
    with database() as db:
        user = db.execute("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id "
                          "WHERE s.token=? AND s.expires>?",
                          (token_hash(token), int(time.time()))).fetchone() if token else None
        req = {"data": data, "user": user, "token": token, "headers": headers,
               "ip": environ.get("REMOTE_ADDR", ""),
               "secure": environ.get("wsgi.url_scheme") == "https"
               or environ.get("HTTP_X_FORWARDED_PROTO") == "https"}
        return handler(req, db, *[int(g) for g in match.groups()])


def serve_file(path):
    if path.startswith("/uploads/"):
        name = path[len("/uploads/"):]
        if not re.fullmatch(r"[0-9a-f]{32}\.(jpg|png|webp)", name):
            return None
        target = UPLOADS / name
    else:
        target = (STATIC / (path.lstrip("/") or "index.html")).resolve()
        if STATIC not in target.parents:
            return None
    return target if target.is_file() else None


def application(environ, start_response):
    path = environ.get("PATH_INFO", "/")
    status, headers = 200, []
    if path.startswith("/api/"):
        try:
            result = handle_api(environ, headers)
        except ApiError as err:
            status, result = err.status, {"error": err.message}
        except Exception:
            import traceback
            traceback.print_exc()
            status, result = 500, {"error": "Something went wrong on the server."}
        body = json.dumps(result).encode()
        headers += [("Content-Type", "application/json; charset=utf-8"), ("Cache-Control", "no-store")]
    else:
        target = serve_file(path) if environ["REQUEST_METHOD"] in ("GET", "HEAD") else None
        if target:
            body = target.read_bytes()
            kind = {".js": "text/javascript", ".webp": "image/webp", ".svg": "image/svg+xml",
                    ".json": "application/json"}.get(target.suffix) or \
                mimetypes.guess_type(target.name)[0] or "application/octet-stream"
            headers += [("Content-Type", kind), ("Cache-Control", "no-cache")]
        else:
            status, body = 404, b"Not found"
            headers += [("Content-Type", "text/plain")]
    headers += [
        ("Content-Length", str(len(body))),
        ("X-Content-Type-Options", "nosniff"),
        ("X-Frame-Options", "DENY"),
        ("Referrer-Policy", "same-origin"),
        ("Content-Security-Policy",
         "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'"),
    ]
    start_response("%d %s" % (status, HTTPStatus(status).phrase), headers)
    return [b"" if environ["REQUEST_METHOD"] == "HEAD" else body]


class ThreadedServer(ThreadingMixIn, WSGIServer):
    daemon_threads = True


class QuietHandler(WSGIRequestHandler):
    def log_message(self, *args):
        pass


def main():
    parser = argparse.ArgumentParser(description="Finder - Campus Lost and Found")
    parser.add_argument("command", nargs="?", choices=["make-admin", "reset-password"])
    parser.add_argument("email", nargs="?")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", 8000)))
    args = parser.parse_args()
    init_storage()

    if args.command:
        if not args.email:
            parser.error("give the account's email address")
        with database() as db:
            user = db.execute("SELECT id FROM users WHERE email=?", (args.email,)).fetchone()
            if not user:
                raise SystemExit("No account with that email. Sign up in the app first.")
            if args.command == "make-admin":
                db.execute("UPDATE users SET is_admin=1 WHERE id=?", (user["id"],))
                print(args.email, "is now an admin.")
            else:
                password = secrets.token_urlsafe(9)
                db.execute("UPDATE users SET pw=? WHERE id=?", (hash_password(password), user["id"]))
                db.execute("DELETE FROM sessions WHERE user_id=?", (user["id"],))
                print("Temporary password:", password)
        return

    with make_server(args.host, args.port, application, ThreadedServer, QuietHandler) as server:
        print("Finder is running:  http://localhost:%d" % args.port)
        if args.host == "0.0.0.0":
            print("On your phone (same Wi-Fi), open http://<this computer's IP>:%d" % args.port)
        print("Press Ctrl+C to stop.")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\nStopped.")


if __name__ == "__main__":
    main()
else:
    init_storage()  # when imported by a hosting service as a WSGI app
