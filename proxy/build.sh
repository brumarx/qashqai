#!/bin/sh
# Compila o qashqai-proxy para um binário ARMv6 estático para o head unit
# Bosch lcn2kai (ARMv6, Linux 2.6.34, MontaVista).
#
# Faz três coisas:
#   1. garante o CA bundle (cacert.pem) para embutir;
#   2. aplica o patch do toolchain Go (accept4 -> accept direto), OBRIGATÓRIO
#      neste kernel — ver patch-go.sh;
#   3. cross-compila (o host pode ser qualquer um; stdlib apenas, sem rede).
#
# Precisa de Go >= 1.21 e python3 (para o patch). Correr em skywalker ou noutra
# máquina com Go.
set -e
cd "$(dirname "$0")"

OUT="${1:-qashqai-proxy}"
GOROOT="${GOROOT:-$(go env GOROOT)}"

# 1) CA bundle
if [ ! -f cacert.pem ]; then
	echo ">> cacert.pem em falta; a baixar..."
	sh fetch-ca.sh
fi

# 2) patch do toolchain (idempotente)
echo ">> a garantir o patch do toolchain em $GOROOT"
GOROOT="$GOROOT" sh patch-go.sh "$GOROOT"

# 3) build
echo ">> a compilar $OUT para linux/arm (ARMv6)..."
CGO_ENABLED=0 GOOS=linux GOARCH=arm GOARM=6 \
	go build -trimpath -ldflags="-s -w" -o "$OUT" .

echo ">> feito:"
ls -l "$OUT"
file "$OUT" 2>/dev/null || true
echo
echo "Instalar no head unit (ver README):"
echo "  cat $OUT | ssh root@172.17.0.1 'cat > /var/opt/bosch/dynamic/$OUT && chmod +x \$_'"
