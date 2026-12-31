# Projeto Qashqai — Modernização do Head Unit Bosch lcn2kai

Objetivo: tornar o rádio (NissanConnect / Bosch lcn2kai) autónomo e moderno —
internet pelo telemóvel (Bluetooth), apps atuais e navegação com trânsito —
**tudo dentro do rádio**, sem servidor em casa e sem hardware pendurado.
Trabalho legítimo de engenharia/segurança sobre hardware próprio.

---

## 1. Inventário verificado

| Camada | Detalhe |
|---|---|
| Hardware | ARMv6 2 núcleos, 768 MB RAM, GPU PowerVR SGX, ecrã 800×480 (7") |
| SO | MontaVista Linux 2.6.34, BusyBox v1.13.2 |
| Interface | **Qt 4.7 + QtWebKit 4.7** → apps são páginas web (HTML5/CSS3/canvas), GPU-acel. |
| Framework apps | Airbiquity HUP (node 0.8 / 0.10) |
| Local das apps | `/var/opt/bosch/dynamic/airbiquity/public/<app>/` |
| Ponte JS→nativo | `/opt/bosch/airbiquity/hup/lib/headunit/hu_message_sender.js` (JSON por socket) |
| Nav nativo | `procmapengine` + mapas CRYPTNAV (offline, licenciados — não mexer) |
| Internet (origem) | app no telemóvel por Bluetooth + proxy SOCKS5 (rádio 192.168.0.2 / tel. 192.168.0.3, SOCKS 1080) |
| Kernel BT | BNEP embutido ✅ (PAN possível), rfcomm, l2cap, hci_uart |
| Vehicle bus | processos `nemid_uart` (barramento do carro por série) |
| Partições eMMC | p1 rootfs 900 MB (ro) · p2 region_static 2 GB · p3 dynamic 700 MB |
| Cartão SD | 16 GB, mapas CRYPTNAV + ~7 GB livres |

## 2. Acesso
- Root por SSH sobre Ethernet (adaptador USB-ASIX na porta USB do carro).
- Head unit `172.17.0.1`; laptop estático `172.17.0.5/16` (sem gateway; Wi-Fi tem de ter net primeiro).
- sshd de 2015 → forçar algoritmos antigos:
  `ssh -o HostKeyAlgorithms=+ssh-rsa -o PubkeyAcceptedKeyTypes=+ssh-rsa -o KexAlgorithms=+diffie-hellman-group1-sha1,diffie-hellman-group14-sha1 -o MACs=+hmac-md5,hmac-sha1 -o Ciphers=+aes128-cbc root@172.17.0.1`
- Máquina de build (cross-compile): skywalker (em casa, só durante o desenvolvimento).

## 3. A ponte mágica — comandos nativos acessíveis via JS
Socket local, mensagens JSON `{FID, MethodName, ...}`. Destaques:

**Navegação**
- `huNavSetDestination` (FID 0x1904) — definir destino: `{s32Latitude, s32Longitude, strName, strAddress, strStreet, strHouseNumber, ...}`
- `hmiGetLocation` — ler GPS · `huGetNavInfo` — rota/estado · `huSetTbtStatusInBrowser` — curva-a-curva numa app web · `huNavStoreinAdressbook`

**Áudio / Rádio-internet (suporte nativo)**
- `huInternetRadioScreen`, `huSetInternetRadioStatus`, `huSetInternetAudioSourceInfo`, `huAudioSrcDynamicImageDetails`, `huSetAudioSourceActivity`

**Voz (TTS)** — `huTtsStartPlayback` / pause / continue / abort · `huGenerateBeep`

**Telefone** — `huDialPhoneNumber`, `huSendSms`, `hupHapGetHandsetProfile`

**Sistema/HMI** — `huSetInstalledApps`, `huBtprofileOnOff`, botões do volante
(`huHardKeyOk/Back/AuxEventNotConsumed`), `hmiGetTime`, `hmiAppStorage`, `hmiEnableKeyboard`

## 4. Arquitetura alvo
```
ANDROID (tethering BT) ──► RÁDIO
                             ├─ pand → bnep0            (internet)
                             ├─ proxy em Go (TLS moderno, binário estático ARMv6)
                             ├─ apps web (editadas/novas)
                             └─ ponte JSON → nav nativo / BT / áudio / TTS
```
- Proxy em Go: resolve o TLS moderno que o node velho não faz. Fica dentro do rádio.
- Apps: puras web (sem compilar para ARMv6). Novas = pasta em `public/` + registo em `publicappversion.json`.

## 5. Apps
- Presentes: `home`, `places` ("Online Search", Google), `tripadvisor`, `eurosport` — todas CLOUD/web, mortas por falta de backend + proxy.
- Reviver: reescrever o JS para falar com o nosso proxy/APIs modernas.
- Novas candidatas: tempo, rádio-internet, trânsito, POIs/combustível.

## 6. Navegação tipo-Waze (meta grande)
- Fácil/garantido: procurar lugar online → `huNavSetDestination` → nav nativo guia.
- Difícil (Via B): rota com trânsito ao vivo calculada por nós (API TomTom/HERE/Google),
  mapa na app web (Leaflet/canvas) + `huSetTbtStatusInBrowser` + voz TTS.
  **Condicionado ao teste de fluidez do QtWebKit no ARMv6.**
- Teto honesto: ~60-75% da utilidade do Waze. Fora de alcance: mapas-base atualizados
  (encriptados/licenciados) e alertas comunitários do Waze (dados fechados).

## 7. Diagnóstico OBD-II (a investigar)
- O head unit está no barramento de conforto/AV (via `nemid_uart`), **não** no bus de
  diagnóstico do motor. Logo não lê códigos de avaria (DTC) nem PIDs OBD-II arbitrários.
- Recebe alguns sinais do carro (provável: velocidade, marcha-atrás, iluminação, botões
  do volante, talvez combustível/temperatura) — a decodificar fazendo engenharia reversa
  ao protocolo `nemid`. Dá para um "computador de bordo" custom.
- OBD-II a sério (motor/DTC) exige a porta OBD-II (dongle ELM327 escondido sob o tablier).

## 8. Roteiro faseado
- **Fase 0** ✅ — Backup das 3 partições + md5 (p1/p2/p3 verificadas).
- **Root** ✅ — SSH root passwordless por Ethernet, persistente no boot.
- **Fase 1** ✅ — Internet por Bluetooth PAN (`pand`) persistente **+ proxy TLS
  em Go a correr no rádio, provado com pedidos HTTPS reais** (open-meteo).
  O proxy embute um CA bundle e usa um toolchain Go patchado (ver `proxy/`).
- **Fase 2** ⚠️ (investigada, parqueada) — Enviar destino para a navegação nativa
  (`huNavSetDestination`): PROVADO que injetamos o destino e o nav nativo faz ACK
  (`aqNavSetDestinationStatus`), mas **nada muda visivelmente** e o nav nativo não
  re-expõe rota/destino ao socket.io. Rumo mudou para **nav própria** (ver Fase 4).
- **Fase 3** ✅ (construídas, por testar no rádio) — Apps web novas no ecrã central:
  **Tempo** (open-meteo), **Home** (launcher), **Estado** (diagnóstico do proxy).
  Proxy ganhou rotas de **tiles** (OSM) e **routing** (OSRM), testadas de ponta a
  ponta. Ver `apps/`.
- **Fase 4** 🟡 (construída; falta *gate*) — Navegação moderna própria no ecrã
  central: mapa Leaflet + pesquisa + rota + **guia curva-a-curva (seta + distância
  + voz)** + simulação de bancada. Falta validar a **fluidez do QtWebKit** no carro
  e o adaptador de **trânsito ao vivo** (TomTom; proxy já preparado com injeção de
  chave). Ver `apps/nav/`.
- **Pesquisa** 🔬 — Setas no **painel do condutor**: viabilidade estudada
  offline (bus fechado CCA, filas OSAL não autenticadas, `SourceApp` spoofável).
  Veredicto *go* mas difícil e com risco. Ver `docs/cca-nav-ipc.md`.
- **Lateral** ⏳ — Computador de bordo via engenharia reversa do `nemid`.

### Nota de portabilidade (Go no kernel 2.6.34/armv6)
O kernel não tem `accept4`(366) nem `socketcall`(102), só `accept`(285) direto;
o Go moderno usa `accept4` sem fallback, por isso o binário arrancava mas não
aceitava ligações. Resolvido com um patch cirúrgico ao toolchain
(`proxy/patch-go.sh`) + CA bundle embutido. Detalhe em `proxy/README.md`.

## 9. Backups (locais, NÃO vão para o GitHub — grandes)
`C:\qashqai\headunit_backup\` : `mmcblk0p1.img` (rootfs), `mmcblk0p3.img` (dynamic),
`mmcblk0p2.img` (region_static). Cartão SD: imagear à parte num leitor de cartões.
