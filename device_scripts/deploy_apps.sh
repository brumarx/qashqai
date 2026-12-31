#!/bin/sh
# deploy_apps.sh — envia as apps web (apps/) para o head unit e abre URLs de teste.
# Correr a partir da maquina de desenvolvimento, com o radio ligado em 172.17.0.1.
#
#   device_scripts/deploy_apps.sh [IP] [destino_public]
#
# Por omissao: IP=172.17.0.1 e tenta descobrir a pasta public das apps no radio.

set -e
IP="${1:-172.17.0.1}"
SSH="ssh -o StrictHostKeyChecking=no root@${IP}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
APPS="$REPO/apps"

echo "== a verificar ligacao ao radio ($IP) =="
$SSH 'echo ok; uname -a' >/dev/null

# descobrir a pasta public das apps (pode variar entre versoes de firmware)
PUB="${2:-}"
if [ -z "$PUB" ]; then
  echo "== a procurar a pasta public das apps no radio =="
  PUB="$($SSH 'for d in /var/opt/bosch/dynamic/airbiquity/public /opt/bosch/airbiquity/hup/public; do [ -d "$d" ] && echo "$d" && break; done')"
fi
if [ -z "$PUB" ]; then
  echo "!! nao encontrei a pasta public; passa-a como 2o argumento" >&2
  exit 1
fi
echo "   public = $PUB"

DEST="$PUB/qashqai"
echo "== a empacotar e enviar apps -> $DEST =="
# tar local -> stdin do tar remoto (preserva estrutura, sem deps extra)
( cd "$APPS" && tar -cf - home nav weather net ) | $SSH "mkdir -p '$DEST' && cd '$DEST' && tar -xf -"

echo "== feito. URLs de teste (abrir no browser do radio) =="
BASEURL="http://127.0.0.1:8090"
# o caminho relativo a public depende do servidor; mostra ambos os palpites
REL="$(echo "$DEST" | sed 's#.*/public##')"
echo "   Home : $BASEURL$REL/home/index.html   (ou .../qashqai/home/index.html)"
echo "   Nav  : $BASEURL$REL/nav/index.html"
echo "   Tempo: $BASEURL$REL/weather/index.html"
echo "   Estado:$BASEURL$REL/net/index.html"
echo
echo "NOTA: para aparecerem no menu de apps do HMI e preciso registar em"
echo "      publicappversion.json — ver apps/README.md. Para o teste do GATE"
echo "      basta abrir o URL diretamente."
