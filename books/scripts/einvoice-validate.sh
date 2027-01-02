#!/usr/bin/env bash
# Проверка файлов электронного счёта официальными правилами (слайс LG):
# KoSIT + XRechnung 3.0.2 (включает EN 16931) и правила Peppol BIS 3 (схематрон OpenPEPPOL,
# собран schxslt). Инструменты лежат вне репозитория: $EINVOICE_TOOLS.
set -euo pipefail
T="${EINVOICE_TOOLS:-/home/dv/trientes-artifacts/einvoice}"
J="$T/kosit/validator-1.6.3-standalone.jar"
out=$(mktemp -d)
for f in "$@"; do
  if grep -q "xeinkauf.de:kosit:xrechnung" "$f"; then
    java -jar "$J" -s "$T/kosit/conf/scenarios.xml" -r "$T/kosit/conf" -o "$out" "$f" | grep -E "ACCEPTABLE|REJECT" || true
  else
    for x in "$T/kosit/conf/EN16931-UBL-validation.xsl" "$T/peppol/PEPPOL-EN16931-UBL.xsl"; do
      java -cp "$J" net.sf.saxon.Transform -s:"$f" -xsl:"$x" | python3 -I -c '
import re,sys
s=sys.stdin.read(); bad=[]
for m in re.finditer(r"<svrl:failed-assert(.*?)</svrl:failed-assert>", s, re.S):
    if re.search(r"flag=.fatal", m.group(1)): bad.append(re.sub(r"\s+"," ",re.sub("<[^>]+>","",m.group(1).split(">",1)[1]))[:160])
print(sys.argv[1], "fatal=%d" % len(bad)); [print("  ", b) for b in bad]
' "$f $(basename "$x")"
    done
  fi
done
