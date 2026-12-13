"""Make a consistent SQLite snapshot without active sessions.

By default the database is written to ./backups, or use --stdout for a pipe.
"""
import argparse
import os
import shutil
import sqlite3
import sys
import tempfile
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

ACCOUNT_DB = Path(os.environ.get("LEVEL_DATA_DIR",Path(__file__).resolve().parent/".level-data"))/"accounts.sqlite3"


def snapshot(source, destination):
    if not source.is_file():
        raise SystemExit("Хранилище не найдено. Проверьте LEVEL_DATA_DIR.")
    with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as db:
        with closing(sqlite3.connect(destination)) as copy:
            db.backup(copy)
            copy.execute("PRAGMA secure_delete=ON")
            copy.execute("DELETE FROM sessions")
            for table in ("codes","reports"):
                if copy.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",(table,)).fetchone():
                    copy.execute("DELETE FROM "+table)
            if copy.execute("SELECT 1 FROM sqlite_master WHERE name='security'").fetchone():
                copy.execute("UPDATE security SET pending=NULL,until_at=NULL")
            copy.commit()
            copy.execute("VACUUM")
            if copy.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise SystemExit("Не удалось проверить целостность копии.")


def daily(path):
    directory=path.parent/"daily"
    directory.mkdir(mode=0o700,exist_ok=True)
    name=datetime.now(timezone.utc).strftime("level-%Y%m%d.sqlite3")
    if (directory/name).exists():
        return
    with closing(sqlite3.connect(path)) as db:
        if not db.execute("SELECT 1 FROM profiles LIMIT 1").fetchone():
            return
    with tempfile.TemporaryDirectory(dir=directory) as work:
        temp=Path(work)/name
        snapshot(path.resolve(),temp)
        temp.chmod(0o600)
        temp.replace(directory/name)
    for old in sorted(directory.glob("level-????????.sqlite3"))[:-7]:
        old.unlink()


def schedule(path):
    import threading,time
    def run():
        time.sleep(20)
        while True:
            try:
                daily(path)
            except (OSError,sqlite3.Error,SystemExit):
                print("Level: не удалось создать ежедневную копию.",flush=True)
            time.sleep(1800)
    threading.Thread(target=run, daemon=True).start()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--stdout", action="store_true")
    mode.add_argument("--restore", action="store_true", help="Install a trusted snapshot from stdin into a new data directory")
    args = parser.parse_args()
    os.umask(0o077)
    if args.stdout and sys.stdout.isatty():
        raise SystemExit("Перенаправьте поток в файл или уберите параметр --stdout.")
    if args.restore:
        if sys.stdin.isatty() or ACCOUNT_DB.exists():
            raise SystemExit("Восстановление возможно только из файла в пустое хранилище.")
        ACCOUNT_DB.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=ACCOUNT_DB.parent) as work:
            incoming = Path(work) / "incoming.sqlite3"
            with incoming.open("wb") as stream:
                shutil.copyfileobj(sys.stdin.buffer, stream)
            verified = Path(work) / "verified.sqlite3"
            snapshot(incoming.resolve(), verified)
            with closing(sqlite3.connect(verified)) as db:
                db.execute("SELECT login, salt, password_hash, state, revision FROM profiles LIMIT 0")
                db.execute("SELECT login, id, text, is_user FROM messages LIMIT 0")
                if db.execute("PRAGMA foreign_key_check").fetchone():
                    raise SystemExit("Ошибка связей в данных.")
            import hmac, hashlib
            with closing(sqlite3.connect(verified)) as db:
                if db.execute("SELECT 1 FROM sqlite_master WHERE name='keycheck'").fetchone():
                    keyfile=ACCOUNT_DB.parent/"level.key"
                    if not keyfile.exists() or hmac.new(keyfile.read_bytes(),b"level",hashlib.sha256).hexdigest()!=db.execute("SELECT fingerprint FROM keycheck").fetchone()[0]:
                        raise SystemExit("Поместите исходный level.key в каталог данных перед восстановлением.")
            # Creating a hard link is atomic and never replaces an existing DB.
            os.link(verified, ACCOUNT_DB)
        print("Копия восстановлена. Войдите в аккаунт заново.")
    elif args.stdout:
        with tempfile.TemporaryDirectory() as work:
            temp = Path(work) / "snapshot.sqlite3"
            snapshot(ACCOUNT_DB.resolve(), temp)
            with temp.open("rb") as src:
                shutil.copyfileobj(src, sys.stdout.buffer)
    else:
        folder = Path(__file__).resolve().parent / "backups"
        folder.mkdir(exist_ok=True, mode=0o700)
        name = datetime.now(timezone.utc).strftime("level-%Y%m%d-%H%M%S-%fZ.sqlite3")
        with tempfile.TemporaryDirectory(dir=folder) as work:
            temp = Path(work) / "snapshot.sqlite3"
            snapshot(ACCOUNT_DB.resolve(), temp)
            temp.replace(folder / name)
        print(folder / name)


if __name__ == "__main__":
    main()
