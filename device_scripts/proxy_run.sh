#!/bin/sh
# Qashqai: mantém o qashqai-proxy (gateway TLS em loopback) a correr.
# - Uma só instância (pidfile).
# - Se o binário morrer, volta a lançá-lo.
# O proxy ouve só em 127.0.0.1 e não precisa da rede para arrancar; os
# pedidos upstream falham graciosamente até a internet (bnep0) subir.
#
# Lançar destacado a partir do arranque, DEPOIS de o binário estar validado:
#   nohup /var/opt/bosch/dynamic/proxy_run.sh >/dev/null 2>&1 </dev/null &
BIN=/var/opt/bosch/dynamic/qashqai-proxy
CFG=/var/opt/bosch/dynamic/qashqai-proxy.json   # opcional; usa defaults se não existir
LOG=/var/volatile/qashqai_proxy.log
PIDFILE=/var/volatile/qashqai_proxy_watch.pid

if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE" 2>/dev/null)" 2>/dev/null; then
	exit 0
fi
echo $$ > "$PIDFILE"

[ -x "$BIN" ] || chmod +x "$BIN" 2>/dev/null

ARGS=""
[ -f "$CFG" ] && ARGS="-config $CFG"

while true; do
	# já a correr?
	RUN=0
	for p in /proc/[0-9]*; do
		[ "$(cat $p/comm 2>/dev/null)" = qashqai-proxy ] && RUN=1
	done
	if [ $RUN -eq 0 ] && [ -x "$BIN" ]; then
		echo "$(date) a lançar $BIN $ARGS" >> "$LOG"
		"$BIN" $ARGS >> "$LOG" 2>&1 &
	fi
	sleep 5
done
