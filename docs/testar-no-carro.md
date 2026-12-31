# Testar no carro (quando voltares a ligar o rádio)

Checklist rápido para validar o que foi construído offline. Rádio em
`172.17.0.1` por cabo (adaptador USB-Ethernet).

## 0. Confirmar ligação

```sh
ssh root@172.17.0.1 'uname -a && uptime'
```

## 1. Atualizar o proxy (rotas de tiles/routing novas)

O binário no repo está em `proxy/qashqai-proxy` (não versionado). Reconstruir e
enviar:

```sh
# (na maquina de dev, ja com o binario ARMv6 em proxy/qashqai-proxy)
ssh root@172.17.0.1 'killall qashqai-proxy 2>/dev/null; sleep 1'
scp proxy/qashqai-proxy root@172.17.0.1:/var/opt/bosch/dynamic/qashqai-proxy
ssh root@172.17.0.1 'nohup /var/opt/bosch/dynamic/proxy_run.sh >/dev/null 2>&1 &'
# validar:
ssh root@172.17.0.1 'curl -s http://127.0.0.1:8099/healthz; echo'
```

## 2. Instalar as apps

```sh
device_scripts/deploy_apps.sh          # empacota apps/ e envia; imprime URLs
```

## 3. GATE de fluidez (o teste que decide a nav moderna)

Abrir no browser do rádio a app de nav (URL impresso pelo deploy, algo como
`http://127.0.0.1:8090/.../qashqai/nav/index.html`).

- O mapa deve aparecer (tiles OSM pelo proxy) e o estado mostra "mapa ok · N tiles".
- **Arrastar o mapa** — canto inferior direito mostra os **fps**.
- Critério prático: pan/zoom utilizáveis (idealmente ≥ ~15 fps).
  - **Fluido** → seguir para trânsito ao vivo (TomTom) e polir a nav.
  - **Lento** → considerar Leaflet 0.7.7 (mais leve) ou tiles mais simples.

## 4. Guia curva-a-curva (demo de bancada, sem andar)

- Procurar um destino (ex.: "Porto") → tocar no resultado → desenha a rota.
- Toca na **seta grande** (topo) → corre a **simulação**: o carro anda pela
  rota, a seta/distância atualizam e a instrução é **falada** (se a ponte TTS
  responder). Tocar outra vez para parar; **✕** termina a guia.

## 5. GPS real (best-effort)

- Botão **GPS**: tenta ler a posição pela ponte socket.io.
- Se aparecer "GPS sem fixo" ou nada, confirmar no log do HUP qual o evento de
  resposta (`/tmp/logs/hupMsg.log`) e ajustar os nomes de evento em `app.js`
  (`aqNavInfoStatus` / `NavInfoData`).

## 6. App Estado

- Abrir a app **Estado** → deve ficar tudo verde (healthz, tempo, geo, tiles,
  osrm) com tempos de resposta. Vermelho = essa rota/serviço falhou.

---

### O que ainda precisa do carro (frentes futuras)

- Puxar `libosal_linux_so.so` e o binário da ponte HMI/veículo para a frente das
  **setas no painel** (ver `cca-nav-ipc.md`).
- Chave TomTom no ambiente do proxy (`export QASHQAI_TOMTOM_KEY=...` no
  `proxy_run.sh`) + adaptador na app para **trânsito ao vivo**.
