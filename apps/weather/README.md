# apps/weather — app de tempo (ecrã central)

App web (QtWebKit 4.7 / ES5) que mostra tempo atual + previsão a 7 dias, via
`qashqai-proxy` (open-meteo, sem chave de API).

- `GET /w/v1/forecast?...` — tempo atual + diário (open-meteo).
- `GET /geo/v1/search?name=...` — pesquisa de cidade (geocoding).

Arranca em Lisboa; permite procurar cidade e tentar **GPS** (best-effort pela
ponte socket.io, igual à app de nav — pode não haver fixo).

Sem dependências externas (sem CDN). Ícones por emoji (WMO weather codes → PT).
Instala-se no rádio como a app de nav (ver `../nav/README.md`): copiar para
`.../public/weather/` e abrir `index.html`.
