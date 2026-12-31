# qashqai-proxy — gateway TLS para o head unit

Pequeno *gateway* HTTP em loopback que **termina o TLS moderno** por conta das
apps velhas do rádio (QtWebKit 4.7 / node 0.8–0.10, cujo stack TLS de 2015 já
não negoceia com servidores HTTPS atuais).

As apps web falam **HTTP simples** com `127.0.0.1:8099`; o proxy faz o pedido
**HTTPS moderno** para o upstream com o TLS atual do Go (e um **CA bundle
embutido**, porque o rádio não tem uma store de certificados utilizável) e
devolve a resposta, com CORS permissivo para o QtWebKit não bloquear XHR/fetch.

Não é um open-proxy:
- só encaminha para a **tabela de rotas** (prefixo → upstream);
- o `/fetch?url=` genérico só chega a hosts numa **allowlist** de sufixos;
- ouve **só em loopback** por omissão.

## Estado

**Provado a correr no próprio head unit** (ARMv6, Linux 2.6.34): `/healthz` OK e
chamadas HTTPS reais à open-meteo a devolver dados, com o TLS terminado no rádio.

## Rotas por omissão (prova de vida, sem chave de API)

| Caminho local                 | Upstream                                   |
|-------------------------------|--------------------------------------------|
| `GET /healthz`                | (interno) estado do proxy                  |
| `GET /w/...`                  | `https://api.open-meteo.com/...`           |
| `GET /geo/...`                | `https://geocoding-api.open-meteo.com/...` |
| `GET /fetch?url=<https...>`   | qualquer host na allowlist                 |

## Build (ARMv6 estático)

Precisa de **Go ≥ 1.21** e **python3** (em `skywalker` ou noutra máquina;
cross-compila, o host não importa; stdlib apenas → sem rede durante o build).

```sh
./build.sh          # garante cacert.pem, aplica o patch do toolchain, e compila
```

O `build.sh` orquestra três passos:
1. [`fetch-ca.sh`](fetch-ca.sh) — baixa o CA bundle (`cacert.pem`) para embutir;
2. [`patch-go.sh`](patch-go.sh) — **patch obrigatório** ao toolchain (ver abaixo);
3. `CGO_ENABLED=0 GOOS=linux GOARCH=arm GOARM=6 go build -trimpath -ldflags="-s -w"`.

> ⚠️ Sem o patch do toolchain, o binário compila e arranca mas **não aceita
> ligações** neste kernel. Ver a nota de portabilidade.

## Instalar e correr no rádio

```sh
# o binario esta a correr? mata-lo antes de substituir (senao: "Text file busy")
cat qashqai-proxy | ssh root@172.17.0.1 'cat > /var/opt/bosch/dynamic/qashqai-proxy && chmod +x "$_"'
ssh root@172.17.0.1 '/var/opt/bosch/dynamic/qashqai-proxy &'      # defaults (127.0.0.1:8099)
# ou com config:
ssh root@172.17.0.1 '/var/opt/bosch/dynamic/qashqai-proxy -config /var/opt/bosch/dynamic/qashqai-proxy.json &'
```
(SSH com os algoritmos legados — ver o README da raiz.)

## Provar 1 pedido (a partir do rádio)

```sh
busybox wget -q -O- http://127.0.0.1:8099/healthz
busybox wget -q -O- 'http://127.0.0.1:8099/w/v1/forecast?latitude=38.72&longitude=-9.14&current=temperature_2m'
```
A segunda chamada precisa da internet por Bluetooth (bnep0) em cima.

## Persistência no boot

[`../device_scripts/proxy_run.sh`](../device_scripts/proxy_run.sh) mantém o
binário vivo (instância única, auto-relançável) e é lançado pelo
[`../device_scripts/bt_internet.sh`](../device_scripts/bt_internet.sh) no arranque.

## Configuração

Ver [`config.example.json`](config.example.json). Um ficheiro de config
**substitui** por inteiro as listas `routes` e `fetch_allow` (não acrescenta aos
defaults). Opção `insecure_skip_verify` existe como escape, mas o CA bundle
embutido deve tornar isso desnecessário.

### Chave de API injetada no servidor (trânsito ao vivo)

Uma rota pode injetar uma chave de API como parâmetro de query, lida de uma
variável de ambiente — assim a chave **não** vai na app nem no repositório:

```json
{ "prefix": "/tt/", "upstream": "https://api.tomtom.com/",
  "key_param": "key", "key_env": "QASHQAI_TOMTOM_KEY" }
```

Com isto, um pedido a `/tt/routing/1/calculateRoute/...` é reencaminhado para
`https://api.tomtom.com/routing/1/calculateRoute/...&key=<valor de QASHQAI_TOMTOM_KEY>`.
Definir a chave no ambiente do proxy (ex.: no `proxy_run.sh`):
`export QASHQAI_TOMTOM_KEY=xxxx`. Se a variável estiver vazia, a rota funciona
na mesma mas sem a chave (e é registado um aviso no arranque).

> Isto prepara **trânsito ao vivo** (OSRM não tem). Falta o adaptador na app de
> nav para o formato de resposta do TomTom (`calculateRoute` + `traffic=true`) —
> ver `apps/nav/README.md`.

---

## Nota de portabilidade (o problema do kernel de 2015)

O kernel do head unit (**Linux 2.6.34, armv6**) tem uma tabela de syscalls
incompleta para sockets:

| syscall | nº (arm) | neste kernel |
|---|---|---|
| `socket`/`bind`/`connect`/`listen` | 281–284 | ✅ existem |
| `accept` | 285 | ✅ existe |
| `accept4` | 366 | ❌ `ENOSYS` |
| `socketcall` (multiplexador) | 102 | ❌ `ENOSYS` |

O Go moderno (linux/arm) aceita ligações **só** via `accept4` e **já removeu**
o fallback histórico para `accept`. Resultado: `net.Listen` passa, mas o primeiro
`Accept` falha com `accept4: function not implemented` e o servidor morre.

**Solução** ([`patch-go.sh`](patch-go.sh)): patch de uma função no toolchain,
`src/syscall/zsyscall_linux_arm.go`, para o `accept4` de baixo nível cair no
`accept`(285) direto em `ENOSYS`, aplicando `SOCK_CLOEXEC`/`SOCK_NONBLOCK` à mão
(o netpoller do Go exige o fd não-bloqueante). O patch é idempotente e só mexe na
árvore do GOROOT usado para o build.

O diagnóstico que distingue "syscall não existe" (`ENOSYS=38`) de "existe, sem
ligação pendente" (`EAGAIN=11`) foi decisivo para encontrar que era o `accept`
direto que funcionava.

### CA bundle

Com `CGO_ENABLED=0`, o binário não usa o resolver/trust-store do sistema; e o
rádio não traz CAs modernas. Por isso o `cacert.pem` (bundle do Mozilla via
curl.se) é **embutido** com `go:embed` e usado como `RootCAs`. Atualizar com
[`fetch-ca.sh`](fetch-ca.sh).
