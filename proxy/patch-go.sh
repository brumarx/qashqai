#!/bin/sh
# Patch do toolchain Go para correr no kernel do head unit (Linux 2.6.34, armv6).
#
# PORQUÊ: este kernel NÃO tem as syscalls accept4(366) nem socketcall(102);
# tem só o accept(285) direto. O Go moderno usa accept4 e já não traz fallback,
# por isso um binário Go normal arranca mas falha a aceitar ligações com
# "accept4: function not implemented". Este patch faz o accept4 de baixo nível
# (linux/arm) cair no accept(285) direto, aplicando SOCK_CLOEXEC/SOCK_NONBLOCK
# à mão.
#
# É idempotente e altera APENAS a árvore de fontes do GOROOT indicado.
# Uso:  GOROOT=$HOME/go-sdk/go sh patch-go.sh
#       (ou passar o GOROOT como 1.º argumento)
set -e

GOROOT="${1:-${GOROOT:-$(go env GOROOT 2>/dev/null)}}"
[ -n "$GOROOT" ] || { echo "defina GOROOT (ou passe como argumento)"; exit 1; }
F="$GOROOT/src/syscall/zsyscall_linux_arm.go"
[ -f "$F" ] || { echo "nao encontrei $F"; exit 1; }

if grep -q "qashqai patch" "$F"; then
	echo "ja aplicado em $F"
	exit 0
fi

python3 - "$F" <<'PYEOF'
import sys
F = sys.argv[1]
src = open(F, encoding="utf-8").read()
start = src.find("func accept4(s int, rsa *RawSockaddrAny")
if start < 0: sys.exit("ABORT: func accept4 nao encontrada")
end = src.find("\n}\n", start)
if end < 0: sys.exit("ABORT: fim da func nao encontrado")
end += 3
new = (
"func accept4(s int, rsa *RawSockaddrAny, addrlen *_Socklen, flags int) (fd int, err error) {\n"
"\tr0, _, e1 := Syscall6(SYS_ACCEPT4, uintptr(s), uintptr(unsafe.Pointer(rsa)), uintptr(unsafe.Pointer(addrlen)), uintptr(flags), 0, 0)\n"
"\tif e1 == ENOSYS {\n"
"\t\t// qashqai patch: the head-unit kernel (2.6.34, armv6) lacks accept4(366)\n"
"\t\t// and socketcall(102); it does have the direct accept(285) syscall. Fall\n"
"\t\t// back to it and apply SOCK_CLOEXEC/SOCK_NONBLOCK by hand.\n"
"\t\tr0, _, e1 = Syscall(SYS_ACCEPT, uintptr(s), uintptr(unsafe.Pointer(rsa)), uintptr(unsafe.Pointer(addrlen)))\n"
"\t\tif e1 == 0 {\n"
"\t\t\tnfd := int(r0)\n"
"\t\t\tif flags&SOCK_CLOEXEC != 0 {\n"
"\t\t\t\tCloseOnExec(nfd)\n"
"\t\t\t}\n"
"\t\t\tif flags&SOCK_NONBLOCK != 0 {\n"
"\t\t\t\tSetNonblock(nfd, true)\n"
"\t\t\t}\n"
"\t\t}\n"
"\t}\n"
"\tfd = int(r0)\n"
"\tif e1 != 0 {\n"
"\t\terr = errnoErr(e1)\n"
"\t}\n"
"\treturn\n"
"}\n"
)
open(F, "w", encoding="utf-8").write(src[:start] + new + src[end:])
print("patch aplicado em", F)
PYEOF
echo "OK"
