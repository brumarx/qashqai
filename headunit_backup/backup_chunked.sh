#!/bin/bash
# Robust chunked backup of the Bosch lcn2kai eMMC partitions over SSH.
# Each 100 MB chunk is fetched separately and retried on failure, so a
# dropped SSH connection only costs one chunk, not the whole image.
set -u
SSHOPT="-o HostKeyAlgorithms=+ssh-rsa -o PubkeyAcceptedKeyTypes=+ssh-rsa -o KexAlgorithms=+diffie-hellman-group1-sha1,diffie-hellman-group14-sha1 -o MACs=+hmac-md5,hmac-sha1 -o Ciphers=+aes128-cbc -o ConnectTimeout=15"
HOST=root@172.17.0.1
DIR=/c/qashqai/headunit_backup
cd "$DIR" || exit 1
LOG="$DIR/backup_progress.log"
echo "=== backup started $(date) ===" > "$LOG"

backup_part () {
  dev=$1; size_kb=$2; out=$3
  chunk_kb=51200                       # 50 MB chunks
  total_bytes=$(( size_kb * 1024 ))
  echo ">>> $dev -> $(basename $out) ($size_kb KB = $total_bytes bytes)" | tee -a "$LOG"
  rm -f "$out"
  : > "$out"
  offset=0; idx=0
  while [ $offset -lt $size_kb ]; do
    count=$chunk_kb
    rem=$(( size_kb - offset ))
    [ $rem -lt $count ] && count=$rem
    want=$(( count * 1024 ))
    tmp="${out}.part"
    ok=0
    for try in 1 2 3 4 5 6; do
      rm -f "$tmp"
      ssh $SSHOPT $HOST "dd if=/dev/$dev bs=1024 skip=$offset count=$count 2>/dev/null" > "$tmp"
      got=$(stat -c %s "$tmp" 2>/dev/null || echo 0)
      [ "$got" = "$want" ] && { ok=1; break; }
      echo "   $dev chunk $idx try $try: got $got want $want -> retry" | tee -a "$LOG"
      sleep 3
    done
    [ $ok -ne 1 ] && { echo "!!! $dev chunk $idx FAILED permanently" | tee -a "$LOG"; return 1; }
    cat "$tmp" >> "$out"; rm -f "$tmp"
    offset=$(( offset + count )); idx=$(( idx + 1 ))
    cur=$(stat -c %s "$out")
    echo "   $dev chunk $idx done  $cur / $total_bytes  ($(( cur*100/total_bytes ))%)" | tee -a "$LOG"
  done
  final=$(stat -c %s "$out")
  if [ "$final" = "$total_bytes" ]; then
    echo "<<< $dev COMPLETE ($final bytes)" | tee -a "$LOG"; return 0
  else
    echo "<<< $dev SIZE MISMATCH $final != $total_bytes" | tee -a "$LOG"; return 1
  fi
}

backup_part mmcblk0p1 921624  "$DIR/mmcblk0p1.img" && \
backup_part mmcblk0p3 716736  "$DIR/mmcblk0p3.img" && \
backup_part mmcblk0p2 2048032 "$DIR/mmcblk0p2.img"
rc=$?
echo "=== backup script finished $(date) rc=$rc ===" | tee -a "$LOG"
exit $rc
