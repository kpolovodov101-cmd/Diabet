#!/bin/zsh
cd -- "${0:A:h}"
python3 setup_ai.py
read -r "?Нажмите Enter, чтобы закрыть окно. "
