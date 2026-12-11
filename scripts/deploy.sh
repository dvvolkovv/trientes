#!/usr/bin/env bash
# Единственная правильная дверь выкладки: сборка в сторону, потом переключение.
#
# Почему не `npm run build` прямо в `.next`. Этот чекаут и есть прод, и живой
# `next start` читает `.next` **во время** сборки: турбопак чистит каталог и
# пишет заново, поэтому минуты сборки посетитель видит так —
#   • `500` на `/_next/static/chunks/<хэш>.js` и `.css` у открытых вкладок:
#     чанк прошлой сборки уже удалён;
#   • `500` на самих страницах: серверный рендер падает `ChunkLoadError`
#     («Cannot find module .next/server/chunks/ssr/messages_hr_json…»), потому
#     что модуль перевода исчез из-под процесса.
# Живой лог прода 11 декабря: по девять `500` на один чанк в 12:56, страницы
# `/ru/coin/taler` и `/en/coin/movement` — тоже `500`. Это не редкость, а цена
# каждой выкладки.
#
# Что делает скрипт:
#   1. собирает в `.next-build` (`NEXT_DIST_DIR`), не трогая живую сборку;
#   2. отказывается продолжать без `BUILD_ID` — упавшая сборка оставляет
#      каталог без него, и прод тогда вообще не поднимается (ловушка EW);
#   3. переносит в новую сборку **свежие** чанки прошлой (моложе 48 ч, только
#      отсутствующие): имя чанка содержит хэш содержимого, поэтому одноимённый
#      файл — тот же файл, а открытая вкладка продолжает работать после
#      переключения. Старше двух суток не переносим: иначе каждая сборка
#      тащила бы архив всех прежних;
#   4. переключает каталоги двумя `mv` — окно сжимается с минут до
#      миллисекунд;
#   5. переносит кэш прошлой сборки (ISR и `fetch-cache`) в новую: без него
#      прод после каждой выкладки заново ходит в чужие службы;
#   6. перезапускает процессы своей дверью (`scripts/pm2-restart.sh`, память
#      `project_trientes_pm2_env_memory_limit`).
#
#   scripts/deploy.sh                    # веб
#   scripts/deploy.sh trientes-worker    # веб и воркер (правка под src/lib)
#   scripts/deploy.sh --no-build         # переключить уже собранный .next-build
#
# Воркер читает lib-источник через tsx и пинит его при старте, поэтому любая
# правка под `src/lib`, которую он импортирует, требует и его перезапуска.
set -euo pipefail
cd /home/dv/trientes

BUILD=1
procs=("trientes-web")
for arg in "$@"; do
  case "$arg" in
    --no-build) BUILD=0 ;;
    trientes-worker) procs+=("trientes-worker") ;;
    trientes-web) ;;
    *) echo "!! непонятный довод: $arg" >&2; exit 2 ;;
  esac
done

if [[ $BUILD -eq 1 ]]; then
  echo "== сборка в .next-build (живая .next не тронута)"
  rm -rf .next-build
  # 6 ГБ: на 4 ГБ по умолчанию шаг типизации падает «Ineffective mark-compacts
  # near heap limit» и оставляет каталог без BUILD_ID (ловушка EW).
  NEXT_DIST_DIR=.next-build NODE_OPTIONS=--max-old-space-size=6144 npm run build
fi

if [[ ! -f .next-build/BUILD_ID ]]; then
  echo "!! .next-build/BUILD_ID нет — сборка не доведена до конца; живая сборка не тронута" >&2
  exit 3
fi

echo "== переношу свежие чанки прошлой сборки (для открытых вкладок)"
carried=0
if [[ -d .next/static ]]; then
  while IFS= read -r -d '' f; do
    rel="${f#.next/}"
    dst=".next-build/$rel"
    [[ -e "$dst" ]] && continue
    mkdir -p "$(dirname "$dst")"
    cp -p "$f" "$dst"
    carried=$((carried + 1))
  done < <(find .next/static .next/server/chunks -type f -newermt '-48 hours' -print0 2>/dev/null)
fi
echo "   перенесено файлов: $carried"

echo "== переключаю сборку"
rm -rf .next-prev
mv .next .next-prev
mv .next-build .next
# Кэш принадлежит не сборке, а месту: ISR-ответы и `fetch-cache` чужих служб
# переживают выкладку, иначе первая минута после неё — это поход во все
# внешние службы разом.
if [[ -d .next-prev/cache ]]; then
  rm -rf .next/cache
  mv .next-prev/cache .next/cache
fi

echo "== перезапуск: ${procs[*]}"
scripts/pm2-restart.sh "${procs[@]}"

rm -rf .next-prev
echo "== выложено: BUILD_ID $(cat .next/BUILD_ID)"
