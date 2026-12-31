# Setas no painel do condutor — sondagem do bus CCA (go/no-go)

Estudo **offline** (estático, sobre `procmapengine` não-*stripped*) para responder a
uma pergunta: **é possível a app moderna fazer aparecer as setas de guia no painel
do condutor**, como o nav embutido faz?

## Veredicto: **GO — viável, mas difícil e com risco**

Nada aqui foi testado no rádio. É uma avaliação de viabilidade a partir dos binários.

## Como o rádio faz (arquitetura descoberta)

- **Transporte:** filas de mensagens **OSAL nomeadas** (`OSAL_s32MessageQueueOpen /
  Post / Wait`) + memória partilhada (`OSAL_SharedMemoryOpen / pvSharedMemoryMap`),
  tudo em `libosal_linux_so.so`. Backing em `/dev/iosc` + `/dev/shm` (objetos vistos
  nos fds do processo: `/NOIOSCM`, `/NOIOSC_CB_HDR_LI_*`).
- **Camada CCA/FI** (compilada *dentro* de cada processo, de `.../fastmap_3d_13.1/components/{amt,ail,reg}`):
  - **AMT** = transporte de mensagens; **AIL** = interface de aplicação / registo;
    **reg** = registo de serviços.
  - Cada aplicação tem um **AppId** (u16). Cada serviço tem um **ServiceID** (u16).
    Mensagens têm **FuncID** (u16) + **Opcode** (u8).
  - Formato da mensagem CCA (da string de trace `bSendCCAMessageFIObj`):
    `SourceApp, TargetApp, RegID, CMDCounter, ServiceID, FuncID, Opcode, ACT`.
  - Registo/descoberta: `ServiceRegistryList`, `vOnServiceState(ServiceId, ServerId,
    RegisterId, ServiceState, SubId)`. Clientes subscrevem serviços; o transporte
    encaminha por AppId → fila OSAL da aplicação.
- **Guia (o que desenha as setas):** FI de *route guidance* (`rgfi`). Estruturas:
  `fi_tcl_GuidanceManeuverElement`, `fi_tcl_e8_GuidanceManoeuvreType`,
  `fi_tcl_GuidanceManoeuvreSymbol(List)`, `fi_tcl_b8_GuidanceStatus`,
  `fi_tcl_e8_GuidanceSymbol`, `RC_FI::RouteInfoStatus`. O `procmapengine` publica
  "Current/Next Guidance Descriptor"; um **consumidor** (ponte HMI/veículo) reencaminha
  para o painel pelo bus do carro.

## Porque é viável (vetor de injeção)

1. As filas OSAL **não autenticam** o produtor — qualquer processo com root abre a
   fila pelo nome e faz *post*.
2. O cabeçalho CCA carrega um **`SourceApp` que é dado na mensagem** (não verificado
   pelo transporte) → é **spoofável**. Podemos enviar uma guia ao consumidor como se
   viesse do `procmapengine`.
3. A **serialização FI** da guia é determinística e está legível no binário
   não-*stripped* (`oWrite`/`oRead`, `u32GetSize`, visitors `fi_tclVisitorBase`) →
   reconstruível byte-a-byte.
4. O low-level (`libosal`) é uma **lib reutilizável** já no rádio.

## Porque é difícil / arriscado

- Reconstruir o **cabeçalho AMT/CCA** + a **serialização da guia** exatamente.
- Descobrir o **AppId/fila do consumidor** (a ponte que alimenta o painel) e o
  **ServiceID do rgfi**; resolver via registo ou por observação.
- Conflito de **supplier**: o `procmapengine` já é o fornecedor do `rgfi`; dois
  fornecedores do mesmo ServiceID podem entrar em conflito no registo. Caminho mais
  limpo = enviar a guia **diretamente à fila do consumidor** com `SourceApp` spoofado,
  sem registar um segundo supplier.
- **Risco real:** mexer no registo pode destabilizar o sistema; e a ponte pode
  reencaminhar dados errados para o **bus do carro** (cluster) — escrever no bus do
  veículo tem de ser feito com muito cuidado.
- Sem `strace`/`gdb` no rádio, a observação em runtime é limitada; depende de RE
  estática + tentativa-e-erro controlada no carro.

## Próximos passos (quando se retomar esta frente; precisa do carro p/ testar)

1. Puxar do rádio: `libosal_linux_so.so` e os binários da ponte HMI/veículo
   (p.ex. `prochmi`) — **precisa do carro ligado**.
2. Reconstruir o cabeçalho CCA (desassemblar `bSendCCAMessageFIObj` e o `oWrite` da
   guia) e os enums de manobra (`e8_GuidanceManoeuvreType`).
3. Identificar AppId/fila do consumidor de guia (registo / `vOnServiceState`).
4. PoC: injetor em C (liga `libosal`) que faz *post* de uma guia mínima
   ("vire à direita em 200 m") à fila do consumidor, com `SourceApp` spoofado.
5. Testar no carro com rota inativa (sem o supplier real a competir).

## Conclusão prática

As setas no painel **estão no reino do possível** — a origem é local, a carga é
pequena e o transporte não é autenticado. Mas é um projeto de RE sério e com risco
para o veículo, por isso fica como frente separada. O produto garantido entretanto é
a **app moderna no ecrã central** (`apps/nav/`).
