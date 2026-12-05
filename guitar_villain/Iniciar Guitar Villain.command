#!/bin/bash
# Guitar Villain — clique duas vezes neste arquivo para ligar o servidor do jogo.
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$PATH"
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh"
command -v fnm >/dev/null 2>&1 && eval "$(fnm env)"
clear
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js não foi encontrado neste Mac."
  echo "Instale a versão LTS em https://nodejs.org e abra este arquivo de novo."
  read -n 1 -s -r -p "Aperte qualquer tecla para fechar."
  exit 1
fi
[ -d node_modules ] || npm install --no-audit --no-fund
npm start
