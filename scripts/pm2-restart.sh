#!/usr/bin/env bash
# Единственная правильная дверь перезапуска (память `project_trientes_pm2_env_memory_limit`).
#
# pm2 кладёт `max_memory_restart` в окружение процесса и при `--update-env`
# читает его оттуда **выше** файла конфига, то есть ошибочное значение
# воспроизводит себя при каждом перезапуске. Здесь лимит сверяется с конфигом:
# сошёлся — обычный `restart` (без `--update-env`, окно простоя минимально);
# разошёлся — процесс пересоздаётся из файла с вычищенной переменной.
#
#   scripts/pm2-restart.sh trientes-web [trientes-worker ...]
#
# Бот этой дверью не перезапускается: его нельзя трогать посреди сессии.
set -euo pipefail
cd /home/dv/trientes

if [[ $# -eq 0 ]]; then
  echo "укажите процессы: scripts/pm2-restart.sh trientes-web [trientes-worker]" >&2
  exit 2
fi

# Веб поднимается только с годной сборки: 11 декабря я перезапустил его до
# проверки кода сборки, `npm run build` упал на типизации и оставил `.next` без
# `BUILD_ID` — прод отдавал 502 четыре минуты (та же ловушка записана в EW).
# Проверка здесь, а не в памяти человека.
for name in "$@"; do
  if [[ "$name" == "trientes-web" && ! -f .next/BUILD_ID ]]; then
    echo "!! .next/BUILD_ID нет — сборка не доведена до конца; сначала npm run build" >&2
    exit 3
  fi
done

for name in "$@"; do
  if [[ "$name" == "trientes-bot" ]]; then
    echo "!! $name этой дверью не перезапускается: бота нельзя трогать посреди сессии" >&2
    exit 2
  fi

  want=$(node -e "const c=require('./ecosystem.config.js');const a=c.apps.find(a=>a.name===process.argv[1]);process.stdout.write(String(a?a.max_memory_restart:''))" "$name")
  live=$(pm2 jlist | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const p=JSON.parse(s).find(p=>p.name===process.argv[1]);process.stdout.write(String(p?(p.pm2_env.max_memory_restart??''):''))})" "$name")
  # Сравниваем в байтах: конфиг пишет «1024M», pm2 отдаёт число.
  wantBytes=$(node -e "
    const v=process.argv[1];
    const m=/^(\d+(?:\.\d+)?)\s*([kmg]?)b?\$/i.exec(v.trim()||'');
    if(!m){process.stdout.write('');process.exit(0)}
    const mul=({g:1024**3,m:1024**2,k:1024})[(m[2]||'').toLowerCase()]||1;
    process.stdout.write(String(Math.trunc(Number(m[1])*mul)));
  " "$want")

  if [[ -n "$live" && -n "$wantBytes" && "$live" != "$wantBytes" ]]; then
    echo "== $name: лимит разошёлся (живой $live, конфиг $wantBytes) — пересоздаю из файла"
    pm2 delete "$name" || true
    env -u max_memory_restart pm2 start ecosystem.config.js --only "$name"
  else
    echo "== $name: лимит в согласии с конфигом ($live) — обычный перезапуск"
    pm2 restart "$name"
  fi
done

pm2 save
pm2 jlist | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{for(const p of JSON.parse(s))console.log(p.name,'| лимит:',p.pm2_env.max_memory_restart)})"
