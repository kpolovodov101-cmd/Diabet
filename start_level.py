"""Level: loopback-only server; optional public HTTPS tunnel."""
import argparse
import base64
import collections
import ipaddress
import json
import os
import re
import secrets
import shutil
import signal
import subprocess
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

import level_accounts
import level_security
from level_features import FOOD_SCHEMA, FOOD_SYSTEM, food_result

ROOT = Path(__file__).resolve().parent
ACCOUNT_DB = Path(os.environ.get("LEVEL_DATA_DIR",ROOT / ".level-data")) / "accounts.sqlite3"
MODEL = os.environ.get("LEVEL_MODEL", "qwen3.5:9b-q4_K_M")
ACTIVE_MODEL = MODEL
BASE = os.environ.get("LEVEL_OLLAMA_URL","http://127.0.0.1:11434").rstrip("/")
LOCK = threading.BoundedSemaphore(1)
STATE_LOCK = threading.Lock()
PUBLIC_HOST = None
PUBLIC_PORT = 8766
LOCAL_PORT = int(os.environ.get("LEVEL_PORT", "8765"))
JOBS = {}
RATE = {}
GLOBAL_RATE = collections.deque()

def ollama(path, data=None, timeout=5):
    body = None if data is None else json.dumps(data).encode()
    request = urllib.request.Request(BASE + path, data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.load(response)

def bounded_jpeg(raw):
    # The browser sends JPEG resized to 1024 px. Reject oversized dimensions
    # before passing externally supplied compressed data to the model.
    if not raw.startswith(b"\xff\xd8") or not raw.endswith(b"\xff\xd9"):
        return False
    i = 2
    sof = {0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf}
    while i < len(raw)-4:
        if raw[i] != 0xff:
            return False
        while i < len(raw) and raw[i] == 0xff:
            i += 1
        if i >= len(raw)-2:
            return False
        marker = raw[i]
        i += 1
        if marker in (0x01,0xd8) or 0xd0 <= marker <= 0xd7:
            continue
        if marker in (0xda,0xd9):
            return False
        size = int.from_bytes(raw[i:i+2],"big")
        if size < 2 or i+size > len(raw):
            return False
        if marker in sof:
            if size < 8:
                return False
            h = int.from_bytes(raw[i+3:i+5],"big")
            w = int.from_bytes(raw[i+5:i+7],"big")
            return 0 < w <= 1600 and 0 < h <= 1600
        i += size
    return False

def model_answer(prompt, system, images, json_mode, food=False):
    try:
        user = {"role": "user", "content": prompt}
        if images:
            user["images"] = images
        payload = {"model": ACTIVE_MODEL, "messages": [{"role":"system","content":system},user],
                   "stream":False,"think":False,"keep_alive":"15m","options":{"temperature":0.2,"num_predict":900,"num_ctx":4096}}
        if food:
            payload["format"] = FOOD_SCHEMA
        elif json_mode:
            payload["format"] = "json"
        result = ollama("/api/chat", payload, timeout=175 if images else 110)
        answer = result.get("message", {}).get("content", "").strip()
        if not answer:
            raise ValueError()
        if food:
            return 200, {"items": food_result(answer)}
        return 200, {"text": answer}
    except Exception:
        return 503, {"error": "Нет ответа от локальной модели. Проверьте Ollama и повторите."}

def clean_jobs(now):
    for key in list(JOBS):
        if JOBS[key]["expires"] < now:
            del JOBS[key]

def purge_periodically():
    while True:
        time.sleep(30)
        with STATE_LOCK:
            clean_jobs(time.monotonic())

def limit_public(ip):
    now = time.monotonic()
    with STATE_LOCK:
        for key in list(RATE):
            if not RATE[key] or RATE[key][-1] <= now - 60:
                del RATE[key]
        while GLOBAL_RATE and GLOBAL_RATE[0] <= now - 60:
            GLOBAL_RATE.popleft()
        if ip not in RATE and len(RATE) >= 500:
            return False
        times = RATE.setdefault(ip, collections.deque())
        while times and times[0] <= now - 60:
            times.popleft()
        return len(times) < 6 and len(GLOBAL_RATE) < 20

def record_public(ip):
    with STATE_LOCK:
        now = time.monotonic()
        RATE.setdefault(ip, collections.deque()).append(now)
        GLOBAL_RATE.append(now)

def public_worker(token, args):
    try:
        status, result = model_answer(*args)
        with STATE_LOCK:
            JOBS[token] = {"status": status, "result": result, "expires": time.monotonic() + 180}
    finally:
        LOCK.release()

ASSETS = {}
for mime, names in {
    "text/html; charset=utf-8":"Level.html report.html about.html privacy.html",
    "text/css; charset=utf-8":"base.css level.css care.css studio.css plus.css",
    "text/javascript; charset=utf-8":"app.js care.js dashboard.js level-features.js knowledge.js ui.js sw.js plus.js access.js nutrition.js zxing.js report.js about.js",
    "image/webp":"welcome.webp meal.webp meter.webp plan.webp doctor.webp",
    "image/png":"icon192.png icon512.png apple-touch-icon.png favicon.png",
    "image/svg+xml":"level-icon.svg safari-pinned-tab.svg",
    "image/x-icon":"favicon.ico",
    "application/json; charset=utf-8":"level-food-catalog.json",
    "application/manifest+json":"manifest.webmanifest",
    "font/woff2":"manrope-cyrillic-wght-normal.woff2 manrope-latin-wght-normal.woff2"
}.items():
    ASSETS.update({"/"+name:mime for name in names.split()})

class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    def __init__(self, address, public=False, trusted_host=None):
        self.public = public
        self.trusted_host = trusted_host
        super().__init__(address, Handler)

class LevelRoutes:
    def reply(self, status, data, mime="application/json; charset=utf-8", headers=None):
        payload = json.dumps(data, ensure_ascii=False).encode() if isinstance(data, dict) else data
        try:
            self.send_response(status)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; worker-src 'self'; font-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
            self.send_header("Permissions-Policy", "geolocation=(), microphone=(), camera=(self), payment=()")
            self.send_header("Connection", "close")
            for name, value in (headers or {}).items():
                self.send_header(name, value)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(payload)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass
    def same_origin(self, post=False):
        host = self.headers.get("Host", "").lower()
        origin = self.headers.get("Origin")
        if self.server.public:
            if self.server.trusted_host:
                allowed_origin = "https://" + self.server.trusted_host
                return host == self.server.trusted_host and (
                    origin == allowed_origin or (origin is None and not post)
                )
            if not PUBLIC_HOST:
                return False
            # cloudflared normally preserves the public Host; loopback aliases
            # are accepted only on the separate public listener.
            allowed = (PUBLIC_HOST, f"127.0.0.1:{PUBLIC_PORT}", f"localhost:{PUBLIC_PORT}")
            return host in allowed and (origin == "https://" + PUBLIC_HOST if post else not origin or origin == "https://" + PUBLIC_HOST)
        return host in (f"127.0.0.1:{LOCAL_PORT}", f"localhost:{LOCAL_PORT}") and (not origin or origin == "http://" + host)
    def public_ip(self):
        if self.server.trusted_host:
            # Read only the rightmost client address supplied by the trusted proxy.
            forwarded = self.headers.get_all("X-Forwarded-For", [])
            if forwarded:
                client_ip = forwarded[-1].rsplit(",", 1)[-1].strip()
                try:
                    return str(ipaddress.ip_address(client_ip))
                except ValueError:
                    pass
            return "unknown"
        return (self.headers.get("CF-Connecting-IP") or "unknown").strip()[:64]
    def do_HEAD(self):
        return self.do_GET()
    def do_GET(self):
        if not self.same_origin():
            return self.reply(403, {"error":"Forbidden"})
        path = urlsplit(self.path).path
        if path == "/healthz":
            return self.reply(200, {"service":"level", "status":"ok"})
        if path == "/":
            path = "/Level.html"
        if path == "/api/options":
            return self.reply(200,{"mail":level_security.mail_ready()})
        if path in ASSETS:
            return self.reply(200, (ROOT / path[1:]).read_bytes(), ASSETS[path])
        if path == "/api/status":
            if not getattr(self.server, "model_enabled", True):
                return self.reply(200, {"ready":False, "disabled":True,
                    "error":"Можно задать вопрос о дневнике, измерениях или функциях Level."})
            try:
                models = ollama("/api/tags").get("models", [])
                global ACTIVE_MODEL
                choices = [MODEL]
                if MODEL in ("qwen3.5:9b-q4_K_M","qwen3.5:9b"):
                    choices.extend(["qwen3.5:9b","qwen3.5:9b-q4_K_M"])
                installed = {m["name"].lower():m["name"] for m in models if isinstance(m.get("name"),str)}
                chosen = next((installed[x.lower()] for x in choices if x.lower() in installed),None)
                ready = bool(chosen)
                ACTIVE_MODEL = chosen or MODEL
                vision = False
                if ready:
                    try:
                        info = ollama("/api/show",{"model":ACTIVE_MODEL},timeout=3)
                        vision = "vision" in info.get("capabilities",[]) or bool(info.get("projector_info"))
                    except (OSError,ValueError):
                        pass
                return self.reply(200, {"ready":ready,"model":ACTIVE_MODEL,"vision":vision,
                    "error":"" if ready else "Модель не найдена. Проверьте настройки Ollama."})
            except Exception:
                return self.reply(200, {"ready":False,"error":"Нет связи с Ollama. Доступны справочник и статистика дневника."})
        if self.server.public and re.fullmatch(r"/api/job/[A-Za-z0-9_-]{43}", path):
            token = path.rsplit("/", 1)[1]
            with STATE_LOCK:
                clean_jobs(time.monotonic())
                job = JOBS.get(token)
                if job:
                    status, result = job["status"], job["result"]
                else:
                    status, result = 404, {"error":"Результат недоступен. Повторите запрос."}
            return self.reply(status, result)
        return self.reply(404, {"error":"Not found"})
    def product(self, code):
        fields="product_name_ru,product_name,nutriments,brands"
        url="https://world.openfoodfacts.org/api/v2/product/"+code+".json?fields="+fields
        req=urllib.request.Request(url,headers={"User-Agent":"LevelDiary/2.0 ("+self.headers.get("Host","localhost")+")"})
        try:
            with urllib.request.urlopen(req,timeout=6) as result:
                data=json.loads(result.read(180000))
            product=data.get("product") or {}
            name=product.get("product_name_ru") or product.get("product_name")
            if not name or not isinstance(name,str):
                raise ValueError()
            values=product.get("nutriments",{})
            item={"name":name[:120],"source":"off:"+code}
            for k,field in (("carbs","carbohydrates"),("fat","fat"),("protein","proteins"),("kcal","energy-kcal")):
                val=values.get(field+"_100g")
                item[k]=val if type(val) in (float,int) and 0<=val<=(900 if k=="kcal" else 100) else None
            return self.reply(200,{"item":item})
        except (OSError,ValueError,TypeError,AttributeError):
            return self.reply(200,{"item":None})
    def do_POST(self):
        account = re.fullmatch(r"/api/account/(register|login|session|logout|delete|save|wipe|message)", self.path)
        extra = re.fullmatch(r"/api/account/([a-z-]+)", self.path)
        if extra and extra[1] in level_security.AUTH_ACTIONS | level_security.OPEN_ACTIONS:
            account = extra
        if account:
            if not self.headers.get("Origin") or not self.same_origin(post=True):
                return self.reply(403, {"error": "Forbidden"})
            return level_accounts.handle(self, ACCOUNT_DB, account[1])
        product = re.fullmatch(r"/api/product/([0-9]{8}|[0-9]{12,14})",self.path)
        if product and self.same_origin(post=True) and self.headers.get("Origin"):
            if self.server.public:
                if not limit_public(self.public_ip()):
                    return self.reply(429,{"error":"Повторите через минуту."})
                record_public(self.public_ip())
            return self.product(product[1])
        food = self.path == "/api/food"
        if not self.same_origin(post=True) or self.path not in ("/api/chat", "/api/food"):
            return self.reply(403, {"error":"Forbidden"})
        if self.headers.get("Content-Type","").split(";")[0] != "application/json":
            return self.reply(415, {"error":"JSON required"})
        if not getattr(self.server, "model_enabled", True):
            return self.reply(503, {"error":"Распознавание отключено. Добавьте блюдо вручную."})
        ip = self.public_ip()
        if self.server.public and not limit_public(ip):
            return self.reply(429, {"error":"Слишком много запросов. Подождите минуту."})
        try:
            size = int(self.headers.get("Content-Length","0"))
            if not 0 < size <= 3_000_000:
                return self.reply(413, {"error":"Запрос слишком большой"})
            data = json.loads(self.rfile.read(size))
            prompt, system, images = data.get("prompt"), data.get("system"), data.get("images", [])
            json_mode = data.get("json", False)
            if food:
                if not isinstance(images, list) or len(images) != 1:
                    raise ValueError()
                prompt, system = "Распознай еду и оцени порцию по фотографии.", FOOD_SYSTEM
            if not isinstance(json_mode, bool) or not isinstance(prompt,str) or not 1<=len(prompt)<=30000 or not isinstance(system,str) or len(system)>10000 or not isinstance(images,list) or len(images)>1:
                raise ValueError()
            for image in images:
                if not isinstance(image,str) or len(image)>2_800_000:
                    raise ValueError()
                raw = base64.b64decode(image,validate=True)
                if not bounded_jpeg(raw):
                    raise ValueError()
        except (ValueError,TypeError,AttributeError,TimeoutError):
            return self.reply(400, {"error":"Некорректный запрос"})
        if not LOCK.acquire(blocking=False):
            return self.reply(429, {"error":"ИИ сейчас отвечает другому пользователю. Попробуйте чуть позже."})
        args = (prompt,system,images,json_mode,food)
        if self.server.public:
            token = secrets.token_urlsafe(32)
            with STATE_LOCK:
                clean_jobs(time.monotonic())
                if len(JOBS)>=120:
                    LOCK.release()
                    return self.reply(429, {"error":"Сервис занят, попробуйте позже."})
                JOBS[token] = {"status":202, "result":{"job":token}, "expires":time.monotonic()+240}
            record_public(ip)
            threading.Thread(target=public_worker,args=(token,args),daemon=True).start()
            return self.reply(202, {"job":token})
        try:
            status, result = model_answer(*args)
            return self.reply(status,result)
        finally:
            LOCK.release()

class Handler(LevelRoutes, BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(15)
    def log_message(self, fmt, *args):
        pass  # do not log visitors' paths, prompts, IPs or photos

def tunnel_output(process):
    global PUBLIC_HOST
    found = False
    for line in process.stdout:
        match = re.search(r"https://([a-z0-9-]+\.trycloudflare\.com)(?:[/\s|]|$)", line, re.I)
        if match and not found:
            PUBLIC_HOST = match.group(1).lower()
            found = True
            print("\n" + "="*60 + "\nПУБЛИЧНАЯ ССЫЛКА LEVEL: https://" + PUBLIC_HOST +
                  "\nОтправьте её любому человеку. Не закрывайте этот терминал.\n" + "="*60, flush=True)
        elif not found and ("ERR" in line or "error" in line.lower()):
            print(line.strip()[:500], flush=True)
    PUBLIC_HOST = None
    print("Публичный туннель остановился. Локальный Level продолжит работать.", flush=True)

def find_cloudflared():
    return shutil.which("cloudflared") or next((p for p in ("/opt/homebrew/bin/cloudflared","/usr/local/bin/cloudflared") if Path(p).is_file()),None)

def parse_trusted_host(url):
    match = re.fullmatch(r"https://([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.(?:ngrok-free\.dev|ngrok-free\.app|ngrok\.app|ngrok\.dev|ngrok\.io))/?", url, re.I)
    if not match:
        raise argparse.ArgumentTypeError("Укажите HTTPS-адрес ngrok без пути или порта.")
    return match.group(1).lower()

def main():
    parser = argparse.ArgumentParser()
    public_mode = parser.add_mutually_exclusive_group()
    public_mode.add_argument("--public", action="store_true", help="публичная HTTPS-ссылка Cloudflare")
    public_mode.add_argument("--ngrok", type=parse_trusted_host, metavar="HTTPS_URL", help="публичная HTTPS-ссылка ngrok")
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    process = None
    public_server = None
    try:
        local_server = Server(("127.0.0.1",LOCAL_PORT))
    except OSError:
        if not (args.public or args.ngrok or args.no_browser):
            try:
                url = f"http://127.0.0.1:{LOCAL_PORT}"
                with urllib.request.urlopen(url + "/healthz", timeout=2) as res:
                    if json.load(res).get("service") == "level":
                        webbrowser.open(url)
                        return
            except (ValueError, OSError, AttributeError):
                pass
        raise SystemExit(f"Порт {LOCAL_PORT} занят. Остановите прежний процесс и запустите Level снова.")
    try:
        level_accounts.initialize(ACCOUNT_DB)
        from backup_level import schedule
        schedule(ACCOUNT_DB)
        print(f"Level: http://127.0.0.1:{LOCAL_PORT} | Control+C — остановить", flush=True)
        if args.public or args.ngrok:
            if args.ngrok:
                tunnel = shutil.which("ngrok") or next((p for p in ("/opt/homebrew/bin/ngrok", "/usr/local/bin/ngrok") if Path(p).is_file()), None)
                command = [tunnel, "http", f"http://127.0.0.1:{PUBLIC_PORT}", "--url", "https://" + args.ngrok, "--inspect=false", "--log=stdout", "--log-level=warn"]
                package = "ngrok"
            else:
                tunnel = find_cloudflared()
                command = [tunnel, "tunnel", "--url", f"http://127.0.0.1:{PUBLIC_PORT}", "--no-autoupdate"]
                package = "cloudflared"
            if not tunnel:
                print(f"Установите {package}: brew install {package}\nСейчас Level запущен только локально.", flush=True)
            else:
                try:
                    public_server = Server(("127.0.0.1", PUBLIC_PORT), public=True, trusted_host=args.ngrok)
                    threading.Thread(target=public_server.serve_forever,daemon=True).start()
                    threading.Thread(target=purge_periodically,daemon=True).start()
                    if args.ngrok:
                        process = subprocess.Popen(command)
                        print(f"Запускаю туннель ngrok для https://{args.ngrok}", flush=True)
                    else:
                        process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
                        threading.Thread(target=tunnel_output,args=(process,),daemon=True).start()
                        print("Создаю публичную ссылку…",flush=True)
                except OSError as exc:
                    print("Не удалось запустить публичный туннель:",exc,flush=True)
        if not args.no_browser:
            webbrowser.open(f"http://127.0.0.1:{LOCAL_PORT}")
        local_server.serve_forever()
    except KeyboardInterrupt:
        print("\nОстанавливаю Level…",flush=True)
    finally:
        if process and process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
        if public_server:
            public_server.shutdown()
            public_server.server_close()
        local_server.server_close()

if __name__ == "__main__":
    main()
