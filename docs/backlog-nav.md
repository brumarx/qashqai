# Backlog da app de navegação — sessão de teste ao vivo no carro

Registo de tudo o que foi reportado/decidido durante uma sessão de teste com o
carro ligado, e os próximos passos. Serve de guia para continuar o trabalho.

## Feito nesta sessão

- **Mapa preto / dimensão errada** → CSS tornado responsivo (100% em vez de
  800×480 fixo) + `map.invalidateSize()` chamado várias vezes após o carregar.
- **Zoom (+/−) sobreposto ao relógio nativo do HMI** → botões movidos do topo
  para baixo (o canto superior direito tem uma barra de estado nativa opaca:
  TA, bateria, Bluetooth, sinal).
- **Painel de pesquisa e banner de guia escondidos** atrás dessa mesma barra
  de estado → reposicionados mais abaixo (`top: 48px`).
- **Pesquisa dava "HTTP 0"**, mesmo o proxy respondendo bem → a app carrega
  via `file://` (não há servidor HTTP para `public/`), e o QtWebKit antigo
  bloqueia a **leitura** da resposta de um XHR de `file://` para
  `http://127.0.0.1` (mesmo com CORS permissivo). Corrigido com **JSONP**: o
  proxy agora aceita `?callback=nome` em qualquer rota e devolve
  `nome(<json>);`, e a app carrega isso por `<script src>` (como as imagens
  dos tiles, que nunca tiveram este problema).
- **Botão verde "Procurar" perdia o sentido** (o teclado virtual já tem o seu
  próprio botão "Procurar") → removido; o campo de pesquisa passou a ser ele
  próprio o "botão" que abre o teclado.
- **Teclado nativo do HMI não abre** (`hmiEnableKeyboard` é um *stub* morto na
  ponte — só regista um log, não envia nenhum comando real) → construído um
  **teclado virtual próprio** em HTML/CSS/JS.
- **GPS ficava preso para sempre** em "a tentar ler posição..." → a ponte
  socket.io **recebe** `aqNavInfoStatus` mas **nunca o reenvia** à página (só
  fica no log `/tmp/logs/hupMsg.log`). Corrigido: o proxy agora **lê esse log
  diretamente** e expõe `GET /pos` com `{lat, lon, heading, age_sec}`; a app
  faz *polling* a essa rota em vez de esperar por um evento que nunca chega.
  **Confirmado a funcionar no carro** (moveu o mapa para a Quinta do Conde).
- **Marcador de posição era um círculo simples** → substituído por uma **seta
  rotativa** (estilo Waze) que aponta na direção do `heading`.
- **Botões de pan lentos** → `panBy` deixou de animar (instantâneo).
- **Arrastar o mapa com o dedo não funciona** → ainda por resolver (ver
  "Problema em aberto" abaixo). Adicionados, como contorno: botões de seta
  (pan) e um botão de **"testar fluidez"** que anima o mapa sem precisar de
  arrasto (mede os fps reais do motor de desenho).
- Adicionado um **diagnóstico de toque** (botão 👉): conta eventos
  `touchstart/touchmove/touchend/mousedown/mousemove/mouseup/click` durante
  5s, para confirmar em definitivo se este ecrã táctil sequer envia eventos
  de "mover" contínuos ao browser.

## Problema em aberto: pesquisa não encontra pontos de interesse

Pesquisar **"Estádio da Luz"** deu "sem resultados". Não é bug: o motor atual
(`/geo` → open-meteo geocoding) só conhece **cidades/localidades**, não
**pontos de interesse** (estádios, monumentos, lojas...). Para isso é preciso
outro serviço de pesquisa — o óbvio é **Nominatim** (OpenStreetMap, grátis,
sem chave) via `https://nominatim.openstreetmap.org/search`, que conhece POIs
nomeados. Próximo passo: adicionar uma rota `/nominatim/` ao proxy e usá-la
na app (ou só trocar `/geo` por ela, se cobrir bem cidades também).

## Problema em aberto: arrastar o mapa com o dedo

Os **toques (tap/click) funcionam bem** (botões, resultados de pesquisa,
teclado). O que não funciona é um **arrasto contínuo** (premir, mover, soltar).
Hipótese mais provável: o ecrã táctil deste rádio não gera eventos de
"mover" contínuos para o motor do browser — só tap/click — porque o
gesto de "arrastar/swipe" pode ser tratado só pelo software nativo (C++), sem
nunca chegar à página web. O diagnóstico de toque (botão 👉 na app) deve
confirmar isto: se os contadores de `touchmove`/`mousemove` ficarem a **zero**
mesmo arrastando o dedo no ecrã, confirma-se que é uma limitação de
hardware/driver, não do nosso código — e não há como "consertar" isso do lado
da página web. Nesse caso, o caminho é continuar com os **botões de pan** (e
talvez torná-los maiores/mais óbvios, estilo Waze) em vez de perseguir o
arrasto.

## Decisões de design (para quando entrarmos na fase de polish visual)

- **Mapa**: visual estilo **Google Maps**.
- **Navegação/guia**: estilo **Waze** — seta grande, clara, de manobra.
- Os botões atuais de teste (setas de pan, zoom, ⚡ fluidez, 👉 diagnóstico)
  são **temporários**; substituir por um **menu com ícones**, mais profissional.
- Precisamos de **decidir um nome** para o programa.

## Decisões de arquitetura / produto

- **Sem modo offline**: a app precisa sempre de internet (tiles, pesquisa e
  routing vêm todos ao vivo pela internet via o proxy/Bluetooth). Nenhum mapa
  é guardado localmente. Podia ser adicionado no futuro (cache de tiles de
  uma região), mas não está feito.
- **Setas no painel do condutor** (atrás do volante): confirmado em teste —
  a nossa guia ("siga em frente") **não** muda nada no painel. Isto é
  **esperado**, não é bug: só o nav embutido consegue desenhar aí, via o bus
  fechado do carro (CCA). Ver [`cca-nav-ipc.md`](cca-nav-ipc.md) para o
  estudo de viabilidade (veredito: possível mas difícil e arriscado).
- **Rádio/AUX "derruba" a nossa app**: consequência de termos substituído
  temporariamente o `main.html` (o contentor da secção "Apps" do HMI) por um
  redirecionamento forçado para a nossa nav, em vez de ela ser **uma entrada
  normal do menu**. O utilizador decidiu continuar a testar a nav por agora e
  resolver isto no fim. Plano: restaurar o `main.html` original (há backup em
  `main.html.qashqai-bak` no rádio) e integrar a nossa nav como mais uma
  entrada do menu de apps (ou botão dedicado), para o Rádio/AUX voltarem ao
  normal e o GPS/nav nativo continuarem **totalmente intactos** como
  alternativa.
- **Espelhamento tipo "Android Auto" (telemóvel → ecrã do carro)**: avaliado e
  **desaconselhado para já** — sem WiFi (só Bluetooth, demasiado lento para
  vídeo), CPU fraca (ARMv6, provavelmente sem descodificador de vídeo por
  hardware), e seria preciso construir do zero um canal de vídeo + um canal de
  toques de volta. Ideia fica registada para o **futuro**, não para agora.
- **Guia no GitHub**: escrever um "Como fazer uma app para este rádio" (dev
  docs) — framework HMI, a limitação do `file://`+XHR, teclado virtual, proxy
  TLS, JSONP, `/pos` — para outros devs que queiram contribuir.

## Próximos passos (por ordem razoável)

1. Confirmar com o diagnóstico de toque se o arrasto é mesmo impossível
   (hardware) ou se há alguma forma de o contornar.
2. Decidir se vale a pena (e como) melhorar os botões de pan enquanto isso.
3. Nome do programa.
4. Visual: ícones (menu) + estilo Google Maps/Waze.
5. Restaurar o `main.html` nativo + integrar a nav como entrada do menu
   (resolve o Rádio/AUX).
6. Trânsito ao vivo (TomTom; o proxy já tem a rota `/tt/` preparada com
   injeção de chave — falta o adaptador na app).
7. Guia "Como fazer uma app para este rádio" no GitHub.
8. (Eventual, de baixa prioridade) sondagem rápida de viabilidade do
   espelhamento tipo Android Auto, só se ainda houver interesse mais tarde.
