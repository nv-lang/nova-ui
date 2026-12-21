# NovaUI и Alula.js с Carina

Отдельная проверка потребителя вне 18 пакетов. Для приватного кандидата 0.2.5
`8e6553ea1fa156e4a68c365e488d956c321cbf60` результат отрицательный.
Проверяется обычный синтаксис NovaUI. Расширения D511–D513 сюда не входят.

## Входы

- NovaUI `d74a741a847e4c00f24fa75fdc4e65d87b829a59`, дерево `c9c3ad7a9d6a902e79c59053dc3c4dcb74b7532a`.
- Alula.js `1e955695098e998d60707fc068f6fc61d71c9d1e`, дерево `46af0f2c1727851072b98c9c4cb1bc6424933f98`.
- SHA-256 Linux x86_64 `1a4a30c8680de06f3c5569799ecbe48eeaddcec65e540d3437feb7242040bc0a`.
- SHA-256 Windows x86_64 `83b20f63bba7c6f0fce8238762e8eedfa2e4ce5866c12c240810bb786b5e0996`.
- SHA-256 исходников по SHA256SUMS `1fe742d391e4436b6714edb6c699f2d555a92590b1c3c84ac9a620cae5071984`.

Из корня NovaUI на Windows с Python 3.14, Git и пустым каталогом scratch
подготовить один архив и перенести его без изменений на Linux.

```powershell
python -B tests/carina-consumer/prepare.py ../alula-js "$kit/b.zip"
Set-Location $kit
python -m zipfile -e b.zip b
```

Два запуска дали один SHA-256 архива `b7f242eb5f89cd18ffff6175040ca440232b31a2ed2d33dd69f7f8aa80a381f6`.
Внутри сохранены ui/nova.toml, ui/examples/field/{nova.toml,nova.lock.toml},
ui/client/package.json и alula/package.json. Для novac готовится каталог
input с ui/ui.nv из src/ui.nv и field/{field.nv,field_main.nv} из examples/field/src.
Файлы копируются без правок. Манифесты служат для сверки, разрешение пакетов
по TOML здесь не проверяется. Для каждого входа запускается один check и для
исполняемых программ и негатива один emit. В report.json записаны пути,
SHA-256 входов, параметры NOVA_STD_PATH, NOVA_TARGET_OS и NOVAC_SELF_PATH,
команды, коды и хеши потоков вывода. Файлы *.stdout и *.stderr сохраняют байты.
Для повторов указать новые каталоги вместо nb и jb.

## Запуск

DIST содержит novac и std/src, SRC содержит compiler-codegen и scripts
из кандидата. На Windows нужен MSVC и отдельная копия cache с gc/gc.lib
и libuv/libuv.lib. На Linux BUILD содержит uv/libuv.a и gc/libgc.a.
Для браузера нужны Node 24, npm и Python с Playwright и Chromium.

```powershell
$env:NOVA_CLANG='D:/c375smoke/llvm/bin/clang.exe'
$env:PYTHONUTF8=1
python -B b/verify.py native nb $DIST $SRC lib
python -B b/verify.py js jb
```

```sh
python3 -m zipfile -e b.zip b
python3 -B b/verify.py native nb "$DIST" "$SRC" "$BUILD"
python3 -B b/verify.py js jb
```

## Наблюдения на обеих ОС

| Вход | check | emit | Результат |
|---|---|---|---|
| sanity | 0 | 0 | Линковка и запуск 0, stdout ok с LF на Linux и CRLF на Windows, stderr пуст |
| negative | 1 | 1 | E_NOVAC_SUBSET, unknown name, байты 20..33 |
| scalar / array | 0 / 1 | — | Row(int, []int) даёт E_NOVAC_SUBSET на 50..72 |
| ui/ui.nv | 1 | — | E_NOVAC_SUBSET на 1541..1748, начиная с []View |
| mini/main.nv и field/field_main.nv | 0 | 1 | Та же ошибка в ui/ui.nv, C не получен |

novac печатал ошибки в stdout при пустом stderr. SHA-256 sanity.c на Linux
`3bab089160741c766ee2b1072a340d865be28d84f1c771d95f0647cdc6fb3671`
(236 предупреждений Clang при сборке объекта), на Windows
`9e45c0220cd5cbe040bc33fb7211031e04e0a3a8e13b3c494eb095f6f1744917`.
Итог native равен 1. Линковка и запуск обоих примеров NovaUI заблокированы.
После успешной генерации FolderPicker стенд потребует совпадения с fragment.html
и запустит браузер на реальном выводе программы.

Отдельная команда js завершилась с кодом 0. На каждой ОС прошли 266 проверок
в Chromium 148 с npm-пакетами из архива, установленными офлайн. Проверены
привязка FolderPicker, ввод и решения WorkspaceRead на эталонном fragment.html.
Этот прогон не подтверждает генерацию HTML в Carina.
