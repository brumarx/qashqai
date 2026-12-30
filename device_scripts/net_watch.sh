#!/bin/sh
# Qashqai: motor auto-reparável da internet por Bluetooth PAN.
# - Espera o Bluetooth (hci0) e liga o pand ao telemóvel (persistente).
# - Se o pand morrer, volta a lançá-lo.
# - Mantém a bnep0 com IP (pede DHCP quando a interface sobe).
# Uma só instância. Requer "tethering Bluetooth" LIGADO no telemóvel.
PHONE=58:79:E0:C8:FA:AB
PIDFILE=/var/volatile/qashqai_netwatch.pid

if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE" 2>/dev/null)" 2>/dev/null; then
	exit 0
fi
echo $$ > "$PIDFILE"

while true; do
	# 1) garante um pand a correr (só se o Bluetooth já estiver pronto)
	RUN=0
	for p in /proc/[0-9]*; do [ "$(cat $p/comm 2>/dev/null)" = pand ] && RUN=1; done
	if [ $RUN -eq 0 ] && hciconfig hci0 >/dev/null 2>&1; then
		hciconfig hci0 up >/dev/null 2>&1
		pand --connect "$PHONE" --service NAP --persist
	fi

	# 2) garante IP na bnep0 quando ela sobe
	if [ -e /sys/class/net/bnep0 ]; then
		if ! ifconfig bnep0 2>/dev/null | grep -q "inet addr"; then
			ifconfig bnep0 up 2>/dev/null
			busybox udhcpc -i bnep0 -n -q -s /usr/share/udhcpc/default.script >/dev/null 2>&1
		fi
	fi

	sleep 5
done
