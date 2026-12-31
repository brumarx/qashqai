# flash/ — imagens de root do head unit

Imagens de sistema de ficheiros **ext2 de 8 MB** usadas para obter root no Bosch
lcn2kai, seguindo o writeup público. Escrevem-se cruas (`dd`) para uma pen USB,
que o rádio monta explorando um *directory traversal* no handler de atualização,
executando o `logger` lá dentro **como root**.

| Ficheiro | Papel | O que faz no rádio |
|---|---|---|
| `testfs.ext2` | **Imagem de teste** (não invasiva) | Remonta `/usr/bin` rw, escreve um ficheiro `it_worked` (com o `uname -a` do rádio) e reinicia. Serve só para **confirmar** que o exploit corre, sem alterar nada de permanente. |
| `rootshell.ext2` | **Imagem final** (persistente) | Remonta `/`, acrescenta `/etc/init.d/sshd start` ao `prj_boschinit.sh` para o **sshd arrancar sempre**, dando root por SSH de forma persistente. |

> Os ficheiros `*.img` (idênticos, byte a byte, aos `.ext2`) não são versionados
> para não duplicar dados — usa o `.ext2` com o mesmo nome.

## Uso (resumo)

1. **Teste primeiro.** Escrever a imagem de teste na pen e inseri-la no carro:
   ```sh
   dd if=testfs.ext2 of=/dev/sdX bs=1M        # sdX = a pen (confirmar bem!)
   ```
   Inserir ~15 s com o rádio a arrancar, remover **antes** do reboot, e depois
   confirmar que surgiu `it_worked` na pen → o exploit corre.
2. **Só então** a imagem final:
   ```sh
   dd if=rootshell.ext2 of=/dev/sdX bs=1M
   ```
   Repetir no carro. A partir daí o sshd sobe sozinho a cada arranque.

## Avisos

- Confirmar **muito bem** o dispositivo de destino do `dd` — o alvo errado
  destrói dados.
- Mexer no `/` do rádio tem risco de *brick*. Fazer o **backup das partições
  antes** (ver `headunit_backup/`).
- As imagens são específicas deste hardware/writeup e não contornam DRM, mapas
  licenciados nem serviços pagos.
