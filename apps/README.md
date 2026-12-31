# apps/ — apps web modernas para o ecrã central

Conjunto de apps web (QtWebKit 4.7 / ES5, 800×480) que correm no ecrã central do
head unit e usam o **`qashqai-proxy`** (127.0.0.1:8099) para falar TLS moderno.

| App | Pasta | O que faz | Proxy usado |
|---|---|---|---|
| **Home** | [`home/`](home/) | Launcher com tiles para as apps | — |
| **Navegação** | [`nav/`](nav/) | Mapa Leaflet + pesquisa + rota | `/tiles` `/geo` `/osrm` |
| **Tempo** | [`weather/`](weather/) | Tempo atual + 7 dias | `/w` `/geo` |
| **Estado** | [`net/`](net/) | Diagnóstico do proxy e serviços | `/healthz` + todas |

## Princípios

- **Sem CDN** — dependências embutidas (ex.: Leaflet em `nav/vendor/`).
- **ES5** — nada de `let`/`const`/arrow/`fetch`; `var`, `function`, `XMLHttpRequest`.
- **800×480**, botões grandes (táctil), tema escuro.
- Posição GPS é **best-effort** pela ponte socket.io (pode não haver fixo).

## Limite honesto

Estas apps vivem no **ecrã central**. **Não** desenham setas no painel do condutor —
isso é feito pelo nav embutido via o bus fechado do carro. A viabilidade de injetar
guia no painel está estudada em [`../docs/cca-nav-ipc.md`](../docs/cca-nav-ipc.md).

## Instalar / testar no rádio (precisa do carro ligado)

```sh
# a partir desta máquina, com o rádio em 172.17.0.1:
device_scripts/deploy_apps.sh
```

Depois abrir no browser do rádio, p.ex.:
`http://127.0.0.1:8090/<base_public>/qashqai/home/index.html`
(o caminho exato de `public/` confirma-se no rádio — ver script).

## Trânsito ao vivo (a fazer)

A app de nav usa OSRM (sem trânsito). Para trânsito real, trocar a rota `/osrm`
por TomTom/HERE (precisa de chave de API) — passo para depois de validar o *gate*
de performance do QtWebKit no carro.
