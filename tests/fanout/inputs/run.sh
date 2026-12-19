#!/usr/bin/env bash
# Прогоны сценариев входа набора сторон на эталонных fan + callee из ALULA_SRC.
# Исходники upstream в git не лежат: runner копирует их во временный каталог и удаляет его.
#
#   ALULA_SRC=/path/to/alula ALULA_CLI=/path/to/alula tests/fanout/inputs/run.sh
#
# Переменные: ALULA_SRC (обязателен), ALULA_CLI (обязателен; ALULA_BIN — прежнее имя),
#             TMO seconds (30), TMPDIR (каталог временных каталогов, по умолчанию системный),
#             KEEP=1 — оставить временный каталог и показать его путь.
set -u

say() { printf '%s\n' "$*" >&2; }

here=$(cd "$(dirname "$0")" && pwd)
: "${ALULA_SRC:?ALULA_SRC is required}"
ALULA_CLI=${ALULA_CLI:-${ALULA_BIN:-}}
: "${ALULA_CLI:?ALULA_CLI is required}"
tmo=${TMO:-30}
ex=$ALULA_SRC/examples
work=$(mktemp -d "${TMPDIR:-/tmp}/fanout.XXXXXX") || exit 2
cleanup() { if [ "${KEEP:-0}" = 1 ]; then echo "kept: $work"; else rm -rf "$work"; fi; }
trap cleanup EXIT

for f in fan.alula.md callee.alula.md registry.md journal.md libs/pause.alula.md; do
    [ -f "$ex/$f" ] || { say "ALULA_SRC has no examples/$f"; exit 2; }
done

fail=0
ver=$(timeout "$tmo" "$ALULA_CLI" version 2>&1 | head -1)
case $ver in *0.34.1*) ;; *) say "WARNING: $ALULA_CLI is not 0.34.1: $ver";; esac

# stage <name>: копия эталона (сырой fan); echo путь
stage() {
    local d=$work/$1
    mkdir -p "$d/libs" || exit 2
    cp "$ex/fan.alula.md" "$ex/callee.alula.md" "$ex/registry.md" "$ex/journal.md" "$d/" || exit 2
    cp "$ex/libs/pause.alula.md" "$d/libs/" || exit 2
    printf '%s' "$d"
}

# go <title> <dir> <test-file> <want: ok|diff|refusal>
# Один тест в отдельной папке: измеряем время и код возврата, зависание ловит timeout.
go() {
    local title=$1 dir=$2 test=$3 want=$4 t d
    mkdir -p "$dir" || exit 2
    cp "$dir/../fan.alula.md" "$dir/../callee.alula.md" "$dir/../registry.md" "$dir/../journal.md" "$dir/" || exit 2
    cp -r "$dir/../libs" "$dir/" || exit 2
    cp "$here/$test" "$dir/" || exit 2
    t=$(date +%s%N)
    out=$(cd "$dir" && timeout "$tmo" "$ALULA_CLI" test . -v 2>&1)
    rc=$?
    d=$(( ($(date +%s%N) - t) / 1000000 ))
    case $rc in
        124) got=TIMEOUT ;;
        0) got=ok ;;
        1) if printf '%s' "$out" | grep -q 'difference(s)'; then got=diff; else got=refusal; fi ;;
        *) got="rc$rc" ;;
    esac
    if [ "$got" = "$want" ]; then mark=AS-EXPECTED; else mark=UNEXPECTED; fail=1; fi
    printf '| %-18s | %-34s | %5s ms | rc=%-3s | %-8s | %s |\n' "$title" "$test" "$d" "$rc" "$got" "$mark"
    if [ "$mark" = UNEXPECTED ] || [ "${KEEP:-0}" = 1 ]; then printf '%s\n' "$out" | sed 's/^/      /'; fi
}

say "binary: $ver"
say "source: $ALULA_SRC"

echo "## check"
raw=$(stage raw) || exit 2
for m in fan callee; do
    t=$(date +%s%N)
    out=$(cd "$raw" && timeout "$tmo" "$ALULA_CLI" check "$m.alula.md" 2>&1); rc=$?
    d=$(( ($(date +%s%N) - t) / 1000000 ))
    [ $rc -eq 0 ] || fail=1
    printf '%s: rc=%s %s ms\n' "$m" "$rc" "$d"
    printf '%s\n' "$out" | sed 's/^/      /' | cut -c1-200
done

echo "## runtime: raw fan (each test alone, timeout $tmo s)"
echo '| сценарий | файл | время | rc | вердикт CLI | вердикт runner |'
echo '|---|---|---|---|---|---|'
go 'пустой order'      "$raw/t1"  fan-empty-order-hangs.alula.test.json   ok
go 'пустая строка ID'  "$raw/t2"  fan-empty-string-id.alula.test.json     ok
go 'валидный, 1 ID'    "$raw/t3"  fan-valid-one.alula.test.json           ok
go 'неизвестный ключ'  "$raw/t4"  fan-unknown-input-key.alula.test.json   ok
go 'повтор ID'         "$raw/t5"  fan-duplicate-id.alula.test.json        ok
go 'повтор ID x2'      "$raw/t6"  fan-duplicate-id-triple.alula.test.json ok
go 'перестановка'      "$raw/t7"  fan-permutation.alula.test.json         ok
go 'предел 1, 5 эл.'   "$raw/t8"  fan-limit-one-of-five.alula.test.json   ok
go 'предел 2, 5 эл.'   "$raw/t9"  fan-limit-mixed-order.alula.test.json   ok
go 'предел 3, 2 эл.'   "$raw/t10" fan-limit-above-count.alula.test.json   ok
go 'предел 0'          "$raw/t11" fan-limit-zero.alula.test.json          refusal

# Отрицательный контроль: исходник fan меняется в копии, check обязан остаться ok,
# иначе контроль ловит ошибку загрузки, а не неверный исход.
mutate() { # <name> <sed-script>
    local m; m=$(stage "$1") || exit 2
    sed -i "$2" "$m/fan.alula.md"
    if cmp -s "$m/fan.alula.md" "$raw/fan.alula.md"; then say "mutant $1 did not change the source"; return 1; fi
    printf '%s' "$m"
}
m1=$(mutate m1 's/длина(answered) + длина(lost) >= длина(order)/длина(answered) + длина(lost) > длина(order)/') || exit 1
m2=$(mutate m2 's/Ответ(answered)/Ответ(lost)/') || exit 1

echo "## negative control: mutants must pass check and fail the tests"
for m in m1 m2; do
    d=${!m}
    out=$(cd "$d" && timeout "$tmo" "$ALULA_CLI" check fan.alula.md 2>&1); rc=$?
    if [ $rc -eq 0 ]; then printf 'check %s: ok (the mutant loads)\n' "$m"; else printf 'check %s: rc=%s CONTROL INVALID (load error)\n' "$m" "$rc"; printf '%s\n' "$out" | sed 's/^/      /'; fail=1; fi
done
echo '| мутант | сценарий | файл | время | rc | вердикт CLI | вердикт runner |'
echo '|---|---|---|---|---|---|---|'
go 'm1: >= -> >'      "$m1/c1" fan-permutation.alula.test.json       diff
go 'm1: >= -> >'      "$m1/c2" fan-limit-one-of-five.alula.test.json diff
go 'm2: Ответ(lost)'  "$m2/c1" fan-permutation.alula.test.json       diff
go 'm2: Ответ(lost)'  "$m2/c2" fan-empty-string-id.alula.test.json   diff

[ $fail -eq 0 ] && say "RESULT: all as expected" || say "RESULT: UNEXPECTED rows above"
exit $fail
