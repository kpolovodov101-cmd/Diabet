"""Authenticated encryption of journal fields, account factors and short-lived read-only reports."""
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import smtplib
import ssl
import struct
import threading
import time
from email.message import EmailMessage
from pathlib import Path
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

_key = None
PREFIX = "level:v1:"
AUTH_ACTIONS = {"security", "factor-start", "factor-on", "factor-off", "email-start",
                "email-check", "share", "shares", "revoke"}
OPEN_ACTIONS = {"reset-start", "reset-complete", "read-report"}


def encrypt(text, tag):
    nonce = secrets.token_bytes(12)
    return PREFIX + base64.urlsafe_b64encode(nonce + AESGCM(_key).encrypt(
        nonce, text.encode(), tag.encode())).decode()


def decrypt(value, tag):
    if not value.startswith(PREFIX):
        raise ValueError("Invalid encrypted field")
    raw = base64.urlsafe_b64decode(value[len(PREFIX):])
    return AESGCM(_key).decrypt(raw[:12], raw[12:], tag.encode()).decode()


def digest(text):
    return hmac.new(_key, text.encode(), hashlib.sha256).hexdigest()


def initialize(db, path):
    global _key
    db.executescript("""
        CREATE TABLE IF NOT EXISTS consents (
            login TEXT PRIMARY KEY REFERENCES profiles(login) ON DELETE CASCADE,
            created INTEGER, version TEXT
        );
        CREATE TABLE IF NOT EXISTS keycheck (fingerprint TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS security (
            login TEXT PRIMARY KEY REFERENCES profiles(login) ON DELETE CASCADE,
            email TEXT, secret TEXT, last_tick INTEGER DEFAULT -1, recovery TEXT, pending TEXT, until_at INTEGER
        );
        CREATE TABLE IF NOT EXISTS codes (
            login TEXT REFERENCES profiles(login) ON DELETE CASCADE, purpose TEXT,
            address TEXT, digest TEXT, expires INTEGER, tries INTEGER,
            PRIMARY KEY(login,purpose)
        );
        CREATE TABLE IF NOT EXISTS reports (
            id TEXT PRIMARY KEY, login TEXT REFERENCES profiles(login) ON DELETE CASCADE,
            token TEXT UNIQUE, pin TEXT, expires INTEGER, payload TEXT, attempts INTEGER DEFAULT 0
        );
    """)
    previous = db.execute("SELECT fingerprint FROM keycheck").fetchone()
    keyfile = path.parent / "level.key"
    if not keyfile.exists() and not previous:
        with os.fdopen(os.open(keyfile, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as stream:
            stream.write(secrets.token_bytes(32))
    if not keyfile.is_file():
        raise SystemExit("Нужен исходный файл level.key рядом с accounts.sqlite3.")
    _key = keyfile.read_bytes()
    if len(_key) != 32 or (previous and previous[0] != digest("level")):
        raise SystemExit("Ключ level.key не соответствует базе данных.")
    if not previous:
        db.execute("PRAGMA secure_delete=ON")
        with db:
            db.execute("INSERT INTO keycheck VALUES (?)", (digest("level"),))
            for login, state in db.execute("SELECT login,state FROM profiles").fetchall():
                db.execute("UPDATE profiles SET state=? WHERE login=?", (encrypt(state,"state:"+login), login))
            for rowid, login, text in db.execute("SELECT id,login,text FROM messages").fetchall():
                db.execute("UPDATE messages SET text=? WHERE id=?", (encrypt(text,"chat:"+login), rowid))
        db.execute("VACUUM")
    db.execute("DELETE FROM codes WHERE expires<=?", (time.time(),))
    db.execute("DELETE FROM reports WHERE expires<=?", (time.time(),))


def totp(secret, tick):
    raw = hmac.new(base64.b32decode(secret), struct.pack(">Q",tick), hashlib.sha1).digest()
    n = struct.unpack_from(">I", raw, raw[-1] & 15)[0] & 0x7fffffff
    return str(n % 1_000_000).zfill(6)


def check_factor(db, login, value):
    row = db.execute("SELECT * FROM security WHERE login=?", (login,)).fetchone()
    if not row or not row["secret"]:
        return True
    code = str(value).strip().upper()
    if row["recovery"] and hmac.compare_digest(digest(code),row["recovery"]):
        return bool(db.execute("UPDATE security SET recovery=NULL WHERE login=? AND recovery=?",
                               (login,row["recovery"])).rowcount)
    if not re.fullmatch("[0-9]{6}",code):
        return False
    secret = decrypt(row["secret"],"factor:"+login)
    now = int(time.time())//30
    for tick in (now, now-1, now+1):
        if hmac.compare_digest(totp(secret,tick),code):
            return bool(db.execute("UPDATE security SET last_tick=? WHERE login=? AND last_tick<?",
                                   (tick,login,tick)).rowcount)
    return False


def mail_ready():
    return bool(os.getenv("LEVEL_SMTP_HOST") and os.getenv("LEVEL_MAIL_FROM"))


def send_mail(address, code, purpose):
    msg = EmailMessage()
    msg["From"], msg["To"] = os.environ["LEVEL_MAIL_FROM"], address
    msg["Subject"] = "Level · " + ("Подтверждение почты" if purpose=="verify" else "Восстановление пароля")
    msg.set_content(f"Ваш код Level — {code}. Он действует 10 минут. Никому не передавайте этот код. "
                    "Если вы не запрашивали его, пропустите письмо.")
    context = ssl.create_default_context()
    port = int(os.getenv("LEVEL_SMTP_PORT","465"))
    host = os.environ["LEVEL_SMTP_HOST"]
    with (smtplib.SMTP_SSL(host,port,timeout=8,context=context) if port==465
          else smtplib.SMTP(host,port,timeout=8)) as smtp:
        if port != 465:
            smtp.starttls(context=context)
        if os.getenv("LEVEL_SMTP_USER"):
            smtp.login(os.environ["LEVEL_SMTP_USER"],os.environ["LEVEL_SMTP_PASSWORD"])
        smtp.send_message(msg)


def issue_code(db, login, purpose, address):
    now = int(time.time())
    row = db.execute("SELECT expires FROM codes WHERE login=? AND purpose=?", (login,purpose)).fetchone()
    if row and row[0] > now + 540:
        return
    code = str(secrets.randbelow(100_000_000)).zfill(8)
    db.execute("INSERT OR REPLACE INTO codes VALUES(?,?,?,?,?,5)",
               (login,purpose,encrypt(address,"email:"+login),digest(login+":"+purpose+":"+code),now+600))
    db.commit()
    def deliver():
        try:
            send_mail(address,code,purpose)
        except Exception:
            print("Level: SMTP delivery failed. Check mail settings.", flush=True)
    threading.Thread(target=deliver,daemon=True).start()


def verify_code(db, login, purpose, code):
    row = db.execute("SELECT * FROM codes WHERE login=? AND purpose=?", (login,purpose)).fetchone()
    if not row or row["expires"]<=time.time() or row["tries"]<=0:
        return None
    if not hmac.compare_digest(row["digest"],digest(login+":"+purpose+":"+str(code).strip())):
        db.execute("UPDATE codes SET tries=tries-1 WHERE login=? AND purpose=?", (login,purpose))
        db.commit()
        return None
    db.execute("DELETE FROM codes WHERE login=? AND purpose=?", (login,purpose))
    return row["address"]


def process(handler,db,action,data,profile=None):
    from level_accounts import password_hash, permit_auth, session_key
    def fail(message, code=400):
        db.rollback()
        return handler.reply(code,{"error":message})
    def ok(**kwargs):
        db.commit()
        return handler.reply(200,dict(ok=True,**kwargs))
    now = int(time.time())
    if action not in ("security","shares","revoke") and not permit_auth(handler.public_ip()):
        return fail("Слишком много попыток. Подождите минуту.",429)
    db.execute("DELETE FROM reports WHERE expires<=?",(now,))
    if action=="read-report":
        token = digest(str(data.get("token")))
        item = db.execute("SELECT * FROM reports WHERE token=?", (token,)).fetchone()
        if not item or item["attempts"]>=5 or not hmac.compare_digest(item["pin"],digest(token+str(data.get("pin")))):
            db.execute("UPDATE reports SET attempts=attempts+1 WHERE token=?", (token,))
            db.commit()
            return fail("Проверьте код. Ссылка могла истечь или быть отозвана.",403)
        return ok(report=json.loads(decrypt(item["payload"],"report:"+token)),expires=item["expires"])
    login = profile["login"] if profile else str(data.get("login","")).lower().strip()[:40]
    if action in ("reset-start","reset-complete","email-start") and not mail_ready():
        return fail("Почта не подключена на сервере.",503)
    if profile:
        db.execute("INSERT OR IGNORE INTO security(login) VALUES(?)",(login,))
    row = db.execute("SELECT * FROM security WHERE login=?",(login,)).fetchone()
    if action=="reset-start":
        if row and row["email"]:
            issue_code(db,login,"reset",decrypt(row["email"],"email:"+login))
        return ok()
    if action=="reset-complete":
        password = data.get("password")
        if not isinstance(password,str) or not 10<=len(password)<=128:
            return fail("Нужно от 10 до 128 символов.")
        if not verify_code(db,login,"reset",data.get("code")):
            return fail("Проверьте логин и код из письма.")
        salt=secrets.token_bytes(16)
        db.execute("UPDATE profiles SET salt=?,password_hash=? WHERE login=?",(salt,password_hash(password,salt),login))
        for table in ("sessions","reports","codes"):
            db.execute(f"DELETE FROM {table} WHERE login=?",(login,))
        return ok()
    if action=="security":
        return ok(factor=bool(row["secret"]), mail=mail_ready(),
                  email=decrypt(row["email"],"email:"+login) if row["email"] else "")
    if action in ("email-start","factor-start","factor-off"):
        pw=data.get("password")
        if not isinstance(pw,str) or len(pw)>128 or not hmac.compare_digest(password_hash(pw,profile["salt"]),profile["password_hash"]):
            return fail("Проверьте пароль.")
        if not check_factor(db,login,data.get("otp")):
            return fail("Введите новый код из приложения.")
    if action=="email-start":
        addr=str(data.get("email","")).strip()
        if len(addr)>254 or not re.fullmatch(r"[a-zA-Z0-9_.+%-]+@[a-zA-Z0-9.-]+\.[A-Za-z]{2,63}",addr):
            return fail("Проверьте адрес почты.")
        issue_code(db,login,"verify",addr)
    if action=="email-check":
        addr=verify_code(db,login,"verify",data.get("code"))
        if not addr:
            return fail("Код недействителен или истёк.")
        db.execute("UPDATE security SET email=? WHERE login=?",(addr,login))
        db.execute("DELETE FROM codes WHERE login=?",(login,))
    if action=="factor-start":
        if row["secret"]:
            return fail("Подтверждение входа уже включено.")
        secret=base64.b32encode(secrets.token_bytes(20)).decode()
        db.execute("UPDATE security SET pending=?,until_at=? WHERE login=?",(encrypt(secret,"factor:"+login),now+600,login))
        return ok(secret=secret)
    if action=="factor-on":
        if not row["pending"] or row["until_at"] < now or row["secret"]:
            return fail("Запустите настройку заново.")
        secret=decrypt(row["pending"],"factor:"+login)
        ticks=[t for t in (now//30,now//30-1,now//30+1) if totp(secret,t)==data.get("otp")]
        if not ticks:
            return fail("Неверный код. Проверьте время на телефоне.")
        recovery=secrets.token_hex(10).upper()
        db.execute("UPDATE security SET secret=pending,pending=NULL,last_tick=?,recovery=? WHERE login=?",
                   (ticks[0],digest(recovery),login))
        db.execute("DELETE FROM sessions WHERE login=? AND token<>?",(login,session_key(handler)))
        return ok(recovery=recovery)
    if action=="factor-off":
        db.execute("UPDATE security SET secret=NULL,pending=NULL,recovery=NULL,last_tick=-1 WHERE login=?",(login,))
    if action=="shares":
        return ok(items=[dict(r) for r in db.execute("SELECT id,expires FROM reports WHERE login=? ORDER BY expires",(login,))])
    if action=="revoke":
        db.execute("DELETE FROM reports WHERE login=? AND id=?",(login,str(data.get("id"))))
    if action=="share":
        days=data.get("days")
        if days not in (1,7,14,30) or type(days)!=int:
            raise ValueError
        state=json.loads(decrypt(profile["state"],"state:"+login))
        start=now-days*86400
        records=[{"t":r["t"],"v":r["v"]} for r in state.get("e",[]) if isinstance(r,dict)
                 and type(r.get("t")) in (float,int) and start*1000 <= r["t"] < (now+1)*1000
                 and type(r.get("v")) in (float,int) and 1<=r["v"]<=40]
        if not records:
            return fail("За этот период пока нет измерений.")
        if db.execute("SELECT count(*) FROM reports WHERE login=?",(login,)).fetchone()[0]>=5:
            return fail("Сначала отзовите одну из пяти действующих ссылок.")
        token=secrets.token_urlsafe(32)
        pin=str(secrets.randbelow(100_000_000)).zfill(8)
        key=digest(token)
        expiry=now+86400
        report={"rows":records,"from":start,"end":now,"lo":state.get("lo",3.9),"hi":state.get("hi",10)}
        payload=encrypt(json.dumps(report),"report:"+key)
        db.execute("INSERT INTO reports VALUES (?,?,?,?,?,?,0)",
                   (secrets.token_hex(4),login,key,digest(key+pin),expiry,payload))
        return ok(token=token,pin=pin,expires=expiry)
    return ok()
