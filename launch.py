"""Portable launcher for an isolated Python environment."""
from pathlib import Path
import os,subprocess,sys
root=Path(__file__).resolve().parent
os.chdir(root)
if sys.version_info<(3,10):
    raise SystemExit("Для Level нужен Python 3.10 или новее.")
os.environ.setdefault("LEVEL_PORT","8875")
python=Path(sys.executable)
try:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
except ImportError:
    python=root/".venv"/("Scripts/python.exe" if os.name=="nt" else "bin/python")
    if not python.is_file():
        subprocess.run([sys.executable,"-m","venv",".venv"],check=True)
    if subprocess.run([str(python),"-c","import cryptography"],stderr=subprocess.DEVNULL).returncode:
        print("Устанавливаю библиотеку для шифрования аккаунтов в папку .venv",flush=True)
        subprocess.run([str(python),"-m","pip","install","cryptography==50.0.0"],check=True)
os.execv(str(python),[str(python),"start_level.py",*sys.argv[1:]])
