# device_scripts/ — scripts que correm no head unit

Scripts instalados em `/var/opt/bosch/dynamic/` (partição `p3`, de escrita) no
rádio. São todos **auto-reparáveis** e **idempotentes**, e arrancam **destacados**
(`nohup … &`) para não prenderem o boot. O ponto de entrada no arranque é o
`prj_boschinit.sh` do sistema (na raiz `/`, ext4 read-only — remontar rw só para
editar), que no fim chama o `bt_internet.sh`.

```
prj_boschinit.sh (sistema, em /)
        └─► bt_internet.sh
                ├─► net_watch.sh     (internet por Bluetooth PAN)
                └─► proxy_run.sh      (gateway TLS em loopback)
```

| Ficheiro | Função |
|---|---|
| `bt_internet.sh` | Ponto de entrada. Abre o firewall (policy `DROP`) para a `bnep0` e lança os dois motores destacados. |
| `net_watch.sh` | Mantém a internet: espera o Bluetooth (`hci0`), liga o `pand` ao telemóvel (`--service NAP --persist`), relança-o se morrer e pede DHCP na `bnep0`. |
| `proxy_run.sh` | Mantém o `qashqai-proxy` (gateway HTTPS moderno) vivo; relança-o se morrer. |

## Requisitos

- **Internet BT:** o *tethering Bluetooth* tem de estar **LIGADO** no telemóvel
  (o endereço do telemóvel está em `net_watch.sh`, variável `PHONE`). Se estiver
  desligado, o telemóvel corta a ligação logo a seguir ao `pand` ligar.
- **Proxy:** precisa do binário `qashqai-proxy` em `/var/opt/bosch/dynamic/`
  (ver [`../proxy/`](../proxy/)). O proxy ouve só em loopback e arranca mesmo sem
  rede — os pedidos upstream só passam a funcionar quando a `bnep0` sobe.

## Instalar / atualizar no rádio

```sh
# (via SSH com os algoritmos legados — ver README da raiz)
cat net_watch.sh  | ssh root@172.17.0.1 'cat > /var/opt/bosch/dynamic/net_watch.sh  && chmod +x "$_"'
cat bt_internet.sh| ssh root@172.17.0.1 'cat > /var/opt/bosch/dynamic/bt_internet.sh && chmod +x "$_"'
cat proxy_run.sh  | ssh root@172.17.0.1 'cat > /var/opt/bosch/dynamic/proxy_run.sh  && chmod +x "$_"'
```

Como são idempotentes, podem correr-se à mão para arrancar tudo sem reboot:
```sh
/var/opt/bosch/dynamic/bt_internet.sh
```

## Notas

- Pidfiles em `/var/volatile/` (limpa no reboot → instância única por arranque).
- O firewall é tratado só para a `bnep0`; o SSH vai pela `usbnet0` (Ethernet) e
  não é afetado.
