#!/bin/sh
# Baixa o bundle de CAs raiz (formato PEM, extraído do Mozilla pela curl.se)
# para embutir no binário via go:embed. Correr antes do build quando se quiser
# atualizar as CAs.
set -e
cd "$(dirname "$0")"
URL="https://curl.se/ca/cacert.pem"
echo "a baixar $URL ..."
if command -v curl >/dev/null 2>&1; then
    curl -fsSL -o cacert.pem "$URL"
else
    wget -qO cacert.pem "$URL"
fi
echo "ok: $(wc -c < cacert.pem) bytes, $(grep -c 'BEGIN CERTIFICATE' cacert.pem) certificados"
