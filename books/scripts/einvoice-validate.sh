#!/usr/bin/env bash
# Проверка файлов электронного счёта официальными правилами (слайс LG):
# KoSIT + XRechnung 3.0.2 (включает EN 16931) и правила Peppol BIS 3 (схематрон OpenPEPPOL,
# собран schxslt). ZUGFeRD (слайс LH, PDF) — Mustang: PDF/A-3 через veraPDF и правила
# EN 16931/ZUGFeRD. Печатает «PDFA=valid XML=valid» или ошибки. Инструменты лежат вне
# репозитория: $EINVOICE_TOOLS.
set -euo pipefail
T="${EINVOICE_TOOLS:-/home/dv/trientes-artifacts/einvoice}"
J="$T/kosit/validator-1.6.3-standalone.jar"
out=$(mktemp -d)
M="$T/mustang/Mustang-CLI-2.27.0.jar"
for f in "$@"; do
  if [ "$(head -c 4 "$f")" = "%PDF" ]; then
    r=$(cd "$out" && java -jar "$M" --action validate --source "$f" --disable-file-logging 2>/dev/null || true)
    python3 -I -c '
import re,sys
s=sys.stdin.read()
def st(tag):
    m=re.search(r"<%s>.*?<summary status=.(\w+)./>" % tag, s, re.S); return m.group(1) if m else "missing"
print(sys.argv[1], "PDFA=%s XML=%s" % (st("pdf"), st("xml")))
for m in re.finditer(r"<error[^>]*>(.*?)</error>", s, re.S): print("  ", re.sub(r"\s+"," ",m.group(1))[:200])
' "$f" <<<"$r"
  elif grep -q "xeinkauf.de:kosit:xrechnung" "$f"; then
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
