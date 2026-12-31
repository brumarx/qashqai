# apps/nav — app de navegação moderna (ecrã central)

App web (QtWebKit 4.7) de navegação para o head unit: mapa próprio com tiles
online, pesquisa de lugares e cálculo de rota — tudo através do `qashqai-proxy`
(que termina o TLS moderno). Corre **no ecrã central do rádio**.

> **Limite honesto:** esta app **não** desenha setas no painel do condutor —
> isso é feito pelo nav embutido via o bus fechado do carro (ver notas do
> projeto). Aqui o objetivo é mapa + trânsito modernos no ecrã central.

## Depende do proxy

Rotas usadas (ver [`../../proxy/`](../../proxy/)):

| Uso | Caminho |
|---|---|
| Tiles do mapa | `GET /tiles/{z}/{x}/{y}.png` → OpenStreetMap |
| Pesquisa | `GET /geo/v1/search?name=...` → open-meteo geocoding |
| Rota | `GET /osrm/route/v1/driving/{lon},{lat};{lon},{lat}` → OSRM |

> OSRM (demo) **não tem trânsito ao vivo**. O proxy já tem a rota `/tt/` para o
> TomTom com a chave injetada no servidor (ver `../../proxy/README.md`). Falta
> **o adaptador na app**: trocar `routeTo()` para chamar
> `/tt/routing/1/calculateRoute/{lat},{lon}:{lat},{lon}/json?traffic=true&instructionsType=text&language=pt-PT`
> e converter a resposta do TomTom (legs/points/instructions) para o mesmo
> formato que a guia usa (geometria + passos). A fazer depois do *gate*.

## Estrutura

- `index.html` — ecrã 800×480.
- `app.js` — ES5 (compatível com QtWebKit 4.7); mapa Leaflet, pesquisa, rota,
  medidor de **fluidez (fps)** durante o arrasto (o teste que decide tudo).
- `style.css` — tema escuro, botões grandes (táctil).
- `vendor/` — Leaflet 1.7.1 embutido (sem CDN).

## GATE (teste que decide a viabilidade)

O crítico é saber se o QtWebKit 4.7 em ARMv6 **renderiza o mapa com fluidez**.
A app mostra os fps ao arrastar e o tempo de carregamento dos tiles. Critério
prático: pan/zoom utilizáveis (idealmente ≥ ~15 fps) e tiles a aparecer rápido.

## Instalar no rádio (precisa do carro ligado)

```sh
# copiar a pasta para o public das apps e registar
DEST=/var/opt/bosch/dynamic/airbiquity/public/nav
ssh root@172.17.0.1 "mkdir -p $DEST"
# (enviar os ficheiros via scp/tar; ver script de deploy)
# registar em publicappversion.json para aparecer no menu de apps
```

Para o **teste do gate** pode abrir-se a página diretamente no browser do rádio
sem registar, apontando ao ficheiro em `public/nav/index.html`.

## Guia curva-a-curva (no ecrã central)

Ao escolher um destino, a app mostra um **banner de guia** no topo: seta grande
da próxima manobra, distância e nome da rua, e **fala** a instrução (voz pela
ponte TTS do HUP, `huTtsStartPlayback` — best-effort). As manobras vêm do OSRM
(`steps=true`).

- Com **GPS**, a guia avança sozinha ao aproximar-se de cada manobra (< 30 m).
- **Sem carro / sem GPS**, toca na **seta** para correr/parar uma **simulação**
  que anima o carro pela rota — serve para ver a guia a funcionar na bancada.
- O **✕** no banner termina a guia.

> Isto é o substituto realista para as setas do painel do condutor (que vêm do
> nav embutido pelo bus fechado — ver `../../docs/cca-nav-ipc.md`).

## GPS (confirmado a funcionar, via o proxy)

**Testado e validado no carro.** A app segue a posição **sozinha desde que
abre** (faz *polling* a `GET /pos` no proxy a cada 4s) — não é preciso
carregar em nada. O botão **GPS** serve só para **recentrar** o mapa em ti,
caso te tenhas afastado a navegar manualmente.

`/pos` lê a posição **diretamente do log da ponte**
(`/tmp/logs/hupMsg.log`) — a ponte socket.io recebe `aqNavInfoStatus` mas
**nunca a reenvia** à página (fica só no log), por isso não dá para usar o
evento socket.io diretamente. `/pos` devolve `{ok, lat, lon, heading,
age_sec}`; a posição é marcada no mapa com uma **seta rotativa** (direção =
`heading`), e só recentra o mapa na primeira vez (ou quando se carrega em
GPS) — para não "puxar" o mapa enquanto navegas nele manualmente.
