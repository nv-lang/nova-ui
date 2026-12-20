#!/usr/bin/env bash
# Check the log of `nova test -v src` against the test blocks of one package.
#
# Usage (from any directory, paths relative to the caller):
#     bash examples/check-nova-tests.sh <test-file> <expected-count> <log>
#
# `nova test` on Oracle 0.1.19 reports PASS while running the program instead
# of the tests as soon as the package has a `main`. This script refuses such a
# log: the names of the executed blocks must be exactly the declared ones,
# each once, and their number must be the independently given expected count.
#
# Only Bash and standard POSIX commands are used; no part of the test file is
# executed or evaluated. The log and the test file may contain colours and
# CRLF line ends.
#
# Exit status: 0 when the log proves the exact set, 1 with a diagnosis on
# stderr otherwise.
set -euo pipefail
export LC_ALL=C

test_file=${1:?use: check-nova-tests.sh <test-file> <expected-count> <log>}
expected=${2:?use: check-nova-tests.sh <test-file> <expected-count> <log>}
log=${3:?use: check-nova-tests.sh <test-file> <expected-count> <log>}

die() { echo "check-nova-tests: $*" >&2; exit 1; }
# Number of non-empty lines of the given text.
lines() { printf '%s\n' "$1" | grep -c . || true; }

esc=$'\033'
cr=$'\r'
strip() { sed -e "s/${esc}\\[[0-9;]*[A-Za-z]//g" -e "s/${cr}\$//"; }

[[ "$expected" =~ ^[0-9]+$ ]] || die "expected count '$expected' is not a whole number"
[[ -f "$test_file" ]] || die "test file not found: $test_file"
[[ -f "$log" ]] || die "log not found: $log"

# Declared names: every `test "<name>" {` line, nothing else is read. The
# line ends are normalised before the names are taken.
declared=$(tr -d "$cr" < "$test_file" | sed -n 's/^test "\(.*\)" {$/\1/p')
[[ "$(lines "$declared")" == "$(tr -d "$cr" < "$test_file" | grep -c '^test ' || true)" ]] ||
    die "a 'test' line of $test_file does not have the form: test \"<name>\" {"

# Executed names: the verbose lines of the test runner, one per block.
clean=$(strip < "$log")
passed=$(printf '%s\n' "$clean" | sed -n 's/^  PASS: //p')
count=$(lines "$passed")
failed=$(lines "$(printf '%s\n' "$clean" | sed -n 's/^  FAIL: //p')")
duplicates=$(lines "$(printf '%s\n' "$passed" | sort | uniq -d)")

# The framing of one finished run, counted in one pass over the log: exactly
# one start with the expected number, one total, one summary, one final
# verdict, in that order, and the verdict is the last line of the log.
# running wrong_running program summary total other_total verdict other_verdict ordered
read -r running wrong_running program summary total other_total verdict other_verdict ordered < <(
    printf '%s\n' "$clean" | awk -v e="$expected" '
        /^  stdout: / {
            if ($0 == "  stdout: Running " e " tests...") running++
            else if ($0 ~ /^  stdout: Running [0-9]* tests\.\.\.$/) wrong_running++
            else program++
        }
        $0 == "===== SUMMARY =====" { summary++; if (!sp) sp = NR }
        $0 ~ /^[0-9]+\/[0-9]+ passed$/ {
            if ($0 == e "/" e " passed") total++; else other_total++
            tp = NR
        }
        $0 == "PASS: 1  FAIL: 0" { verdict++; vp = NR }
        $0 ~ /^PASS: [0-9]+  FAIL: [0-9]+$/ { if ($0 != "PASS: 1  FAIL: 0") other_verdict++ }
        NF { last = NR }
        END {
            ordered = (vp == last && vp > sp && sp > tp && tp > 0 && summary == 1 && verdict == 1) ? 1 : 0
            printf "%d %d %d %d %d %d %d %d %d\n", running, wrong_running, program, summary, total, other_total, verdict, other_verdict, ordered
        }'
)

[[ "$program" == 0 ]] || die "nova test ran the program instead of the tests (main mode)"
[[ "$running" == 1 && "$wrong_running" == 0 ]] ||
    die "expected exactly one 'Running ${expected} tests...' line, found $running with this and $wrong_running with another number"
[[ "$summary" == 1 ]] || die "expected one summary line, found $summary"
[[ "$total" == 1 && "$other_total" == 0 ]] ||
    die "expected exactly one '${expected}/${expected} passed' line, found $total with this and $other_total with another count"
[[ "$verdict" == 1 && "$other_verdict" == 0 ]] ||
    die "expected exactly one final 'PASS: 1  FAIL: 0' line, found $verdict with this and $other_verdict with another result"
[[ "$ordered" == 1 ]] || die "the run did not end: total, summary and verdict are missing or out of order"

[[ "$failed" == 0 ]] || die "$failed test block(s) failed"
[[ "$count" == "$expected" ]] ||
    die "expected $expected test block(s), $count passed"
[[ "$duplicates" == 0 ]] || die "a test block is reported more than once"

missing=$(comm -23 <(printf '%s\n' "$declared" | sort) <(printf '%s\n' "$passed" | sort))
extra=$(comm -13 <(printf '%s\n' "$declared" | sort) <(printf '%s\n' "$passed" | sort))
[[ -z "$missing" ]] || die "declared but not executed: $missing"
[[ -z "$extra" ]] || die "executed but not declared in the test file: $extra"

echo "check-nova-tests: OK, $expected test block(s) of $(basename "$test_file") executed: $count passed"
