"""Optional, explicit installation of the local model chosen for Level."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import urllib.request

def main():
    binary=shutil.which("ollama")
    if not binary:
        binary=next((str(p) for p in (Path('/Applications/Ollama.app/Contents/Resources/ollama'),Path('/usr/local/bin/ollama'),Path('/opt/homebrew/bin/ollama')) if p.is_file()),None)
    if not binary:
        raise SystemExit("Установите Ollama с https://ollama.com/download и запустите приложение.")
    url='http://127.0.0.1:11434'
    try:
        with urllib.request.urlopen(url+'/api/tags',timeout=6) as result:
            installed={item['name'].lower() for item in json.load(result)['models']}
    except (OSError,ValueError,KeyError):
        raise SystemExit("Откройте приложение Ollama или запустите ollama serve и повторите.")
    model=os.getenv('LEVEL_MODEL','qwen3.5:9b')
    names={model.lower()}
    if model.lower() in ('qwen3.5:9b','qwen3.5:9b-q4_k_m'):
        names.update(('qwen3.5:9b','qwen3.5:9b-q4_k_m'))
    if not installed.intersection(names):
        print(f"Для модели {model} понадобится несколько ГБ диска и интернет.")
        if input("Введите ДА для загрузки. Любой другой ввод отменит её. ").strip().lower() not in ('да','yes'):
            return
        subprocess.run([binary,'pull',model],env={**os.environ,'OLLAMA_HOST':url},check=True)
    print("Модель установлена. Откройте Level → Ассистент → Проверить связь. Для фото в статусе должно появиться «чат и фото».")
if __name__=='__main__':
    main()
