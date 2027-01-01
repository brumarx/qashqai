# Qashqai — Modernização do head unit Bosch lcn2kai

Projeto de **engenharia e segurança sobre hardware próprio**: dar ao head unit
(NissanConnect / Bosch **lcn2kai**) de um Nissan da família Qashqai uma segunda
vida — **root**, **internet pelo telemóvel (Bluetooth)**, um **gateway HTTPS
moderno** e, por cima disso, **apps e navegação atuais** — com tudo a correr
**dentro do próprio rádio**, sem servidor em casa nem hardware pendurado.

> Trabalho legítimo de reverse engineering num dispositivo que é do próprio dono,
> a seguir um writeup público. **Sem** bypass de DRM, mapas licenciados ou
> serviços online pagos.

> ⚠️ **Antes de mexer no teu rádio, lê isto.** Alterar o sistema de um head unit
> pode **inutilizá-lo sem recuperação** (*brick*). Faz primeiro o **backup das
> partições** ([`headunit_backup/`](headunit_backup/)), confirma os MD5 e guarda-o
> fora do carro. Só foi testado no hardware e firmware do autor: outras versões
> podem comportar-se de forma diferente. Não mexas no rádio enquanto conduzes.
> Usa por tua conta e risco.

---

## Estado atual

| # | Marco | Estado |
|---|---|---|
| Fase 0 | Backup verificado das 3 partições eMMC (+ md5) | ✅ feito |
| — | **Root** por SSH sobre Ethernet (passwordless, `uid=0`) | ✅ feito |
| Fase 1 | **Internet** por Bluetooth PAN (tethering Android) + persistência no boot | ✅ feito e validado por reboot |
| Fase 1 | **Proxy TLS** (gateway HTTPS moderno) a correr no rádio + persistência | ✅ **feito e provado no carro** |
| Fase 1 | Rotas de **tiles de mapa** + **routing** + injeção de chave (trânsito) no proxy | ✅ feito, testado de ponta a ponta (sem carro) |
| Fase 3 | Apps web novas: **Tempo**, **Home** (launcher), **Estado** (diagnóstico) | ✅ construídas (por testar no rádio) |
| Fase 4 | **Navegação moderna** (mapa + pesquisa + rota + guia curva-a-curva + voz) | ✅ construída; falta o *gate* de fluidez no rádio |
| Fase 4 | Trânsito ao vivo (TomTom) na nav | ⏳ proxy pronto; falta adaptador na app |
| Pesquisa | Setas no **painel do condutor** via bus fechado CCA | 🔬 viabilidade estudada — *go* mas difícil ([docs](docs/cca-nav-ipc.md)) |
| Lateral | Computador de bordo via reverse engineering do `nemid` | ⏳ |

Plano completo e detalhado em **[PLANO.md](PLANO.md)**.

---

## Como está montado

```
ANDROID (tethering BT) ──► HEAD UNIT (Bosch lcn2kai, ARMv6, Linux 2.6.34)
                             ├─ pand → bnep0                 (internet, auto-reparável)
                             ├─ qashqai-proxy (Go, loopback) (termina TLS moderno)
                             ├─ apps web (QtWebKit 4.7)       (nav, tempo, home, estado)
                             └─ ponte JSON → navegação nativa / BT / áudio / TTS
```

- **Internet:** o Android faz tethering por Bluetooth (PAN); o rádio sobe a
  `bnep0` e mantém-na viva sozinho. Ver [`device_scripts/`](device_scripts/).
- **Proxy TLS:** o stack TLS de 2015 do rádio já não fala com servidores HTTPS
  modernos. O [`proxy/`](proxy/) é um gateway em Go, em loopback, que **termina
  o TLS moderno** por conta das apps (com CA bundle embutido). Ver
  [`proxy/README.md`](proxy/README.md).
- **Apps:** são páginas web QtWebKit; editam-se/criam-se sem compilar nada.

---

## Estrutura do repositório

| Pasta | Conteúdo |
|---|---|
| [`PLANO.md`](PLANO.md) | Inventário do hardware, a "ponte mágica" JS→nativo, e o roteiro faseado |
| [`proxy/`](proxy/) | Gateway TLS em Go (fonte, build cross-ARMv6, CA bundle, rotas de tiles/routing, README) |
| [`apps/`](apps/) | Apps web para o ecrã central: nav, tempo, home, estado (QtWebKit 4.7 / ES5) |
| [`docs/`](docs/) | Notas de reverse engineering (ex.: viabilidade das setas no painel via CCA) |
| [`device_scripts/`](device_scripts/) | Scripts que correm no rádio (internet BT + proxy + deploy de apps, auto-reparáveis) |
| [`flash/`](flash/) | Imagens ext2 do exploit de root (teste + final) |
| `headunit_backup/` | Script de backup das partições (as imagens em si ficam locais) |
| `bosch_headunit_root/` | Clone do writeup público (não versionado aqui) |

---

## Acesso ao rádio (resumo)

- Ethernet (adaptador USB-ASIX na porta USB do carro). Rádio em `172.17.0.1`;
  portátil estático `172.17.0.5/16` (sem gateway — ter Wi-Fi com internet antes).
- O sshd de 2015 só aceita algoritmos legados:

  ```sh
  ssh -o HostKeyAlgorithms=+ssh-rsa -o PubkeyAcceptedKeyTypes=+ssh-rsa \
      -o KexAlgorithms=+diffie-hellman-group1-sha1,diffie-hellman-group14-sha1 \
      -o MACs=+hmac-sha1,hmac-md5 -o Ciphers=+aes128-cbc,3des-cbc,aes256-cbc \
      root@172.17.0.1
  ```
- A ligação testa-se por TCP na porta 22 (`Test-NetConnection -Port 22`); o
  `ping` ICMP não responde mesmo com o rádio em cima.

---

## Nota técnica de destaque

O head unit corre **Linux 2.6.34 / ARMv6**, cujo kernel **não tem as syscalls
`accept4`(366) nem `socketcall`(102)** — só o `accept`(285) direto. O Go moderno
assume `accept4` e já não traz fallback, por isso qualquer binário Go recente
"arranca mas não aceita ligações". A solução foi um **patch cirúrgico ao
toolchain Go** (fazer o `accept4` cair no `accept` direto) + **CA bundle
embutido** no binário. Detalhes em [`proxy/README.md`](proxy/README.md).

---

## Aviso

Material para fins educativos e de investigação sobre hardware próprio. Mexer no
firmware de um head unit pode inutilizá-lo; há sempre o risco de *brick*. Usa por
tua conta e risco. Nada aqui contorna proteções de conteúdos, mapas licenciados
ou serviços pagos.

---

## Licença

[MIT](LICENSE) para o código e a documentação deste repositório. Componentes de
terceiros (por exemplo o Leaflet em `apps/nav/vendor/`, o pacote de certificados
CA e o material derivado do writeup público em [`flash/`](flash/)) mantêm as
suas próprias licenças.
