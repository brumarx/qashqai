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

> OSRM (demo) **não tem trânsito ao vivo**. Para trânsito, trocar a rota por
> TomTom/HERE (precisa de chave de API) — a fazer depois do *gate*.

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

## GPS (best-effort)

O botão **GPS** tenta ler a posição pela ponte (socket.io `LocationEvent` →
`huGetNavInfo`). A resposta `aqNavInfoStatus` pode **não** voltar ao socket.io
(só ao log do HUP); se não vier, a app funciona na mesma, só sem o ponto do
carro. A ler confirmar/ajustar quando testado no rádio.
