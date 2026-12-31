#!/bin/sh
# Qashqai: internet no rádio via Bluetooth PAN (tethering do Android).
# Ponto de entrada chamado no arranque (prj_boschinit.sh).
# Abre o firewall para a bnep0 e arranca o motor auto-reparável (net_watch.sh).
# REQUISITO: o "tethering Bluetooth" tem de estar LIGADO no telemóvel.
# Idempotente: correr várias vezes deixa sempre 1 regra e 1 vigia.

# Firewall: garantir exatamente UMA regra para bnep0.
# (o iptables deste rádio é antigo e o -C "check" não é fiável, por isso
#  apagamos todas as iguais e inserimos uma. NÃO mexe no SSH, que vai por usbnet0.)
while iptables -D OUTPUT -o bnep0 -j ACCEPT 2>/dev/null; do :; done
while iptables -D INPUT  -i bnep0 -j ACCEPT 2>/dev/null; do :; done
iptables -I OUTPUT 1 -o bnep0 -j ACCEPT
iptables -I INPUT  1 -i bnep0 -j ACCEPT

# Motor que liga/mantém o PAN e o IP, totalmente destacado
# (stdio em /dev/null + nohup) para não prender o arranque nem a sessão.
nohup /var/opt/bosch/dynamic/net_watch.sh >/dev/null 2>&1 </dev/null &

# Proxy TLS em loopback (gateway HTTPS moderno p/ as apps web). Também
# destacado e auto-reparável. Não precisa da rede para arrancar.
nohup /var/opt/bosch/dynamic/proxy_run.sh >/dev/null 2>&1 </dev/null &
