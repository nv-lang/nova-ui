# SSR выбора папки

Нативная программа на Nova Oracle 0.1.19 собирает экран выбора папки через
пакет `ui` и печатает HTML-фрагмент: один корневой `Column` с
`data-nova="FolderPicker"`, внутри — поле пути `<input class="ui-field mono"
id="picker-path" data-ref="path">`, поиск `<input class="ui-search
picker-search" data-ref="filter">`, кнопка `data-ref="go" data-action="open"`
и контейнер `data-ref="rows"` с тремя кнопками папок (`data-key`,
`data-action="choose"`). Рендер не читает состояние хоста и не принимает
решений.

[fragment.html](fragment.html) — эталон для браузерного сравнения. Точная
разметка stdout:

```html
<div class="ui-column" data-nova="FolderPicker"><input class="ui-field mono" id="picker-path" data-ref="path" type="text" value="/Проекты/Демо" autocomplete="off" spellcheck="false" aria-label="Путь"><input class="ui-search picker-search" data-ref="filter" type="search" value="" autocomplete="off" aria-label="Поиск по папкам"><button class="ui-button" data-ref="go" data-action="open">Открыть</button><div class="ui-column" data-ref="rows"><button class="ui-button" data-key="archive" data-action="choose">Архив</button><button class="ui-button" data-key="docs" data-action="choose">Документы</button><button class="ui-button" data-key="photos" data-action="choose">Снимки</button></div></div>
```

Четыре ребёнка корня идут в фиксированном порядке: поле пути, поиск, кнопка,
список строк. Кнопки в списке — только папки из `folders` хоста.

| Функциональность | Роль машины Алулы | Что делает хост | Граница |
|---|---|---|---|
| Типизированные props (`Picker`: path, filter, open_caption, folders из `Folder` key/name) | Нет | Передаёт готовые значения в `picker` | Рендер только отображает то, что получил |
| Поле пути `#picker-path` с классом `mono` | Нет | Читает и пишет значение в браузере | Значение после ввода хост передаст в следующий рендер |
| Поиск `data-ref="filter"` с классом `picker-search` | Нет | Фильтрует список папок | Фильтрации в примере нет, список всегда полный |
| Кнопка «Открыть» `data-action="open"` | Нет | Открывает выбранный путь | Открытие в этом примере не реализовано |
| Кнопки папок `data-key`, `data-action="choose"` | Нет | Выбирает папку, обновляет путь | Выбора в этом примере нет |
| Перевод строки в пути | Нет | Ничего: `ui.field` удаляет `CR` и `LF` | Заменить перевод пробелом хост должен сам |
| Экранирование значений и имён папок | Нет | Ничего: `escape_html` из `ui` | Сырого HTML в API нет |
| Сборка и сверка с `fragment.html` | Не участвует | Запускает `run.sh` | Нужны `nova` 0.1.19, Clang и новый абсолютный путь |

## Запуск на месте

Исходники лежат в `src/`, как требует Nova. `picker` и его props — в
`field.nv`, `main` — в соседнем файле `field_main.nv`; пакет `ui` должен быть
под git, зависимость объявлена путём `../..`. Из каталога примера:

```sh
source /path/to/nova-oracle-0.1.19-linux-x86_64/setup-env.sh
cd examples/field
nova check src
nova build --toolchain clang src/field.nv -o field
./field > stdout.html && cmp fragment.html stdout.html
```

## Что проверяет `nova test src` в этом примере

На Oracle 0.1.19 `nova test` в пакете, где есть `main`, запускает саму
программу (в `-v` виден вывод фрагмента) и сообщает `PASS`, а блоки `test` из
`field_test.nv` не выполняет. Поэтому `main` вынесен в `field_main.nv`, и
тесты запускаются на копии пакета без этого файла:

```sh
source /path/to/nova-oracle-0.1.19-linux-x86_64/setup-env.sh
bash examples/field/run.sh /absolute/new/scratch/path
```

Проверено намеренно ложным утверждением в `field_test.nv`: на копии без
`field_main.nv` `nova test src` (без фильтра) даёт `RUN-FAIL src/field` с
именем блока и номером строки, с верным утверждением — `PASS`; стоит
добавить `field_main.nv` обратно — тот же `nova test src` даёт `PASS`, не
выполняя ни одного блока. То же относится к `examples/textarea`,
`examples/daemons/ssr` и `examples/threads/ssr`: там `main` вынесен в
`*_main.nv` так же, и их `run.sh` тестируют копию без него. Прямой запуск `nova test src` в каталоге примера с
`field_main.nv` блока не проверяет.

`run.sh` сначала выполняет `nova test src` на копии без `field_main.nv`,
затем на копии с ним — `nova check src`, `nova build --toolchain clang`,
снимает stdout и сверяет его с [fragment.html](fragment.html) через `cmp`.
Воспроизводимая сборка — та же команда:

```sh
bash examples/field/run.sh /absolute/new/scratch/path
```

Проверено на Oracle 0.1.19 и Clang, из свежего `git archive` и из каталога
с пробелом в пути.

## Границы

Алула в этом примере не запускается: здесь нет машины, решения принимать
некому. Значения полей и список папок записаны в `main`; ввод, фильтрация,
выбор папки и открытие относятся к хосту.
