"""SQLite storage for Level profiles and browser sessions."""
import level_security as security
import collections
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import threading
import time
from contextlib import closing
from http.cookies import CookieError, SimpleCookie

SESSION_AGE = 7 * 86400
AUTH_LOCK = threading.Lock()
AUTH_ATTEMPTS = collections.defaultdict(collections.deque)
ALL_ATTEMPTS = collections.deque()


def permit_auth(ip):
    now = time.monotonic()
    with AUTH_LOCK:
        for key in list(AUTH_ATTEMPTS):
            queue = AUTH_ATTEMPTS[key]
            while queue and queue[0] <= now - 60:
                queue.popleft()
            if not queue:
                del AUTH_ATTEMPTS[key]
        while ALL_ATTEMPTS and ALL_ATTEMPTS[0] <= now - 60:
            ALL_ATTEMPTS.popleft()
        if len(ALL_ATTEMPTS) >= 120 or len(AUTH_ATTEMPTS.get(ip, ())) >= 10:
            return False
        AUTH_ATTEMPTS[ip].append(now)
        ALL_ATTEMPTS.append(now)
        return True


def connect(path):
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db


def initialize(path):
    path.parent.mkdir(mode=0o700, exist_ok=True)
    path.parent.chmod(0o700)
    with closing(connect(path)) as db, db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS profiles (
                login TEXT PRIMARY KEY, salt BLOB NOT NULL, password_hash BLOB NOT NULL,
                state TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY, login TEXT NOT NULL REFERENCES profiles(login) ON DELETE CASCADE,
                expires INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS messages (
                login TEXT NOT NULL REFERENCES profiles(login) ON DELETE CASCADE,
                id INTEGER PRIMARY KEY, text TEXT NOT NULL, is_user INTEGER NOT NULL
            );
        """)
        security.initialize(db,path)
    path.chmod(0o600)


def password_hash(password, salt):
    return hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 600_000)


def state_json(data):
    if not isinstance(data, dict):
        raise ValueError
    return json.dumps(data, ensure_ascii=False, allow_nan=False)


def session_key(handler):
    cookies = SimpleCookie()
    try:
        cookies.load(handler.headers.get("Cookie", ""))
    except CookieError:
        return None
    token = cookies.get("level_session")
    if token and re.fullmatch(r"[A-Za-z0-9_-]{43}", token.value):
        return hashlib.sha256(token.value.encode()).hexdigest()
    return None


def session_cookie(handler, token="", age=0):
    secure = "; Secure" if handler.server.public else ""
    return {"Set-Cookie": f"level_session={token}; Path=/; Max-Age={age}; HttpOnly; SameSite=Strict{secure}"}


def profile_data(db, profile):
    login = profile["login"]
    messages = db.execute(
        "SELECT text, is_user FROM messages WHERE login=? ORDER BY id DESC LIMIT 200", (login,)
    ).fetchall()
    return {
        "login": login, "state": json.loads(security.decrypt(profile["state"],"state:"+login)), "revision": profile["revision"],
        "messages": [[security.decrypt(row["text"],"chat:"+login), bool(row["is_user"])] for row in reversed(messages)],
    }


def authenticate(handler, db, action, data):
    if not permit_auth(handler.public_ip()):
        return handler.reply(429, {"error": "Слишком много попыток. Подождите минуту."})
    login, password = data.get("login"), data.get("password")
    if not isinstance(login, str) or not re.fullmatch(r"[a-z0-9_.\-а-яё]{3,20}", login):
        raise ValueError
    if not isinstance(password, str) or not 1 <= len(password) <= 128:
        raise ValueError
    profile = db.execute("SELECT * FROM profiles WHERE login=?", (login,)).fetchone()
    if action == "register":
        if data.get("consent") is not True:
            return handler.reply(400,{"error":"Подтвердите согласие на обработку записей."})
        if len(password) < 10:
            return handler.reply(400, {"error": "Пароль должен содержать не менее 10 символов."})
        salt = secrets.token_bytes(16)
        digest = password_hash(password, salt)
        try:
            db.execute("INSERT INTO profiles(login,salt,password_hash,state) VALUES (?,?,?,?)",
                       (login, salt, digest, security.encrypt(state_json(data.get("guest",{})), "state:"+login)))
        except sqlite3.IntegrityError:
            return handler.reply(409, {"error": "Логин уже занят. Войдите в аккаунт или выберите другой логин."})
        db.execute("INSERT INTO consents VALUES (?,?,?)",(login,int(time.time()),"1"))
        profile = db.execute("SELECT * FROM profiles WHERE login=?", (login,)).fetchone()
    else:
        digest = password_hash(password, profile["salt"] if profile else bytes(16))
        if not profile or not hmac.compare_digest(profile["password_hash"], digest):
            return handler.reply(401, {"error": "Неверный логин или пароль."})

    if action=="login":
        if not security.check_factor(db,login,data.get("otp")):
            return handler.reply(401,{"error":"Введите свежий код из приложения или резервный код.","factor":True})
    token = secrets.token_urlsafe(32)
    now = int(time.time())
    db.execute("DELETE FROM sessions WHERE expires<=? OR token=?", (now, session_key(handler)))
    db.execute("INSERT INTO sessions VALUES (?,?,?)",
               (hashlib.sha256(token.encode()).hexdigest(), login, now + SESSION_AGE))
    result = dict(profile_data(db, profile), context=hashlib.sha256(token.encode()).hexdigest())
    db.commit()
    return handler.reply(200, result, headers=session_cookie(handler, token, SESSION_AGE))


def handle(handler, path, action):
    if handler.headers.get("Content-Type", "").split(";")[0] != "application/json":
        return handler.reply(415, {"error": "JSON required"})
    try:
        size = int(handler.headers.get("Content-Length", "0"))
        if not 0 < size <= 4_000_000:
            return handler.reply(413, {"error": "Данные превышают допустимый размер."})
        data = json.loads(handler.rfile.read(size))
        if not isinstance(data, dict):
            raise ValueError
        with closing(connect(path)) as db, db:
            if action in ("register", "login"):
                return authenticate(handler, db, action, data)
            if action != "session":
                db.execute("BEGIN IMMEDIATE")
            if action in security.OPEN_ACTIONS:
                return security.process(handler,db,action,data)
            key = session_key(handler)
            profile = db.execute(
                "SELECT profiles.* FROM sessions JOIN profiles USING(login) WHERE token=? AND expires>?",
                (key, int(time.time())),
            ).fetchone()
            if not profile:
                if action == "session":
                    return handler.reply(200, {"login": None})
                return handler.reply(401, {"error": "Войдите в аккаунт."})
            login = profile["login"]
            if action == "session":
                return handler.reply(200, dict(profile_data(db, profile), context=key))
            if data.get("context") != key:
                return handler.reply(401, {"error": "Сессия изменилась. Войдите снова."})
            if action in security.AUTH_ACTIONS:
                return security.process(handler,db,action,data,profile)
            cookie = None
            if action == "logout":
                db.execute("DELETE FROM sessions WHERE token=?", (key,))
                cookie = session_cookie(handler)
            if action == "delete":
                db.execute("DELETE FROM profiles WHERE login=?", (login,))
                cookie = session_cookie(handler)
            if action in ("save", "wipe"):
                revision = data.get("revision")
                if type(revision) is not int or not 0 <= revision < 2**53:
                    raise ValueError
                result = db.execute(
                    "UPDATE profiles SET state=?, revision=revision+1 WHERE login=? AND revision=?",
                    (security.encrypt(state_json(data.get("state")),"state:"+login), login, revision),
                )
                if not result.rowcount:
                    return handler.reply(409, {"error": "Данные обновились на другом устройстве. Повторите действие."})
                if action == "wipe":
                    db.execute("DELETE FROM reports WHERE login=?", (login,))
                    db.execute("DELETE FROM messages WHERE login=?", (login,))
                db.commit()
                return handler.reply(200, {"revision": revision + 1})
            if action == "message":
                message, is_user = data.get("text"), data.get("isUser")
                if not isinstance(message, str) or not 0 < len(message) <= 16000 or type(is_user) is not bool:
                    raise ValueError
                db.execute("INSERT INTO messages(login,text,is_user) VALUES (?,?,?)", (login, security.encrypt(message,"chat:"+login), is_user))
                db.execute("""DELETE FROM messages WHERE login=? AND id NOT IN
                    (SELECT id FROM messages WHERE login=? ORDER BY id DESC LIMIT 200)""", (login, login))
            db.commit()
            return handler.reply(200, {"ok": True}, headers=cookie)
    except (ValueError, UnicodeError, TimeoutError, RecursionError):
        return handler.reply(400, {"error": "Некорректные данные."})
    except sqlite3.Error:
        return handler.reply(503, {"error": "Хранилище временно недоступно."})
