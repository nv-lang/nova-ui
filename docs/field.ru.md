# Однострочные поля `ui.field` и `ui.search`

`ui.field` и `ui.search` собирают на сервере элемент `<input>` и отдают его
разметку клиенту. Это общие элементы формы: серверная часть только рендерит,
всё поведение в браузере принадлежит хосту.

Вариантов ровно два: текст (`type="text"`) и поиск (`type="search"`). Передать
другой `type`, имя атрибута или готовый HTML через API нельзя: имена тегов и
атрибутов зафиксированы в библиотеке.

## API

```nova
import ui.{attrs, field, search, render}

ro html = render(ui.field(
    attrs().class("mono").id("picker-path").reference("path"),
    "/Проекты/Демо",
    "Путь",
    "",
))
```

```nova
export fn ui.field(m Attributes, value str, label str, placeholder str) -> View
export fn ui.search(m Attributes, value str, label str, placeholder str) -> View

export type FieldProps {
    value str,
    label str,
    placeholder str,
}

// Новые варианты enum:
| Field(Attributes, FieldProps)
| Search(Attributes, FieldProps)
```

Существующие варианты `View`, функции `row`, `column`, `text`, `button`,
`textarea`, `children`, `escape_html`, `render` и их вывод не изменились.

| Аргумент | Куда попадает | Пустая строка |
|---|---|---|
| `value` | атрибут `value`, через `escape_html`, без `CR` и `LF` | `value=""` всё равно выводится |
| `label` | `aria-label`, через `escape_html` | атрибут опускается |
| `placeholder` | `placeholder`, через `escape_html` | атрибут опускается |
| `m` | `class`, `data-key`, `id`, `title`, `data-nova`, `data-ref`, `data-action`, `disabled` — общие `render_start` и `escape_html`, та же схема, что у остальных элементов | как у остальных |

Пример вывода:

```html
<input class="ui-field mono" id="picker-path" data-ref="path" type="text" value="/Проекты/Демо" autocomplete="off" spellcheck="false" aria-label="Путь">
<input class="ui-search picker-search" data-ref="filter" type="search" value="" autocomplete="off" aria-label="Поиск по папкам">
```

Сначала выводятся встроенные атрибуты (`class`, `data-key`, `id`,
`title`, `data-nova`, `data-ref`, `data-action`, `disabled`), затем дополнительные
атрибуты из `.attr()` в порядке добавления, после них `type`,
`value`, `autocomplete="off"`, для текста `spellcheck="false"`, затем
`aria-label` и `placeholder`, если они не пусты. У поиска атрибут
`spellcheck` отсутствует: решение о проверке орфографии остаётся браузеру.

Элемент void: закрывающей пары и дочерних узлов нет. `View.children()` для
`View.Field` и `View.Search` всегда возвращает пустой массив.

## Переводы строк в `value`

Однострочное поле не может содержать перевод строки. Браузер при разборе
атрибута `value` удаляет из него все `CR` и `LF` (алгоритм очистки значения
для text- и search-полей). Чтобы разметка и значение в DOM совпадали, рендер
делает то же самое до вывода: `CR`, `LF` и `CRLF` в `value` удаляются, а не
заменяются пробелом.

| `value` | В атрибуте `value` | Значение в браузере |
|---|---|---|
| `"/a\n/b"` | `/a/b` | `/a/b` |
| `"/a\r\n/b"` | `/a/b` | `/a/b` |
| `"\n/a"` | `/a` | `/a` |
| `"a\tb"` | `a\tb` (таб не трогается) | `a` + таб + `b` |

Хосту, которому нужен другой результат (например, пробел вместо перевода),
следует заменить переводы строк до вызова `ui.field`. У многострочного
`ui.textarea` поведение другое: там переводы строк сохраняются, см.
[textarea.ru.md](textarea.ru.md).

## Несовместимость для исчерпывающего `match`

`View` получил шестой и седьмой варианты. Код, который разбирает `View`
исчерпывающим `match` без ветки `_`, после обновления не пройдёт проверку
компилятора. Добавьте ветки:

```nova
Field(_, _)  => …
Search(_, _) => …
```

Функция `ui.children()` уже обновлена. На пакеты, которые только строят
дерево и вызывают `render`, добавление не влияет.

## Функциональность и границы

| Функциональность | Роль машины Алулы | Что делает хост | Граница |
|---|---|---|---|
| Сборка `<input>` из `value`, `label`, `placeholder` и атрибутов | Нет | Передаёт готовые строки в `ui.field` или `ui.search` | Рендер не читает состояние и не принимает решений |
| Выбор вида поля: текст или поиск | Нет | Вызывает `ui.field` или `ui.search` | Произвольный `type` передать нельзя |
| Экранирование `value`, `label`, `placeholder` и атрибутов | Нет | Ничего: `escape_html` из `ui` | Дополнительные атрибуты проходят проверку имени и экранирование значения |
| Удаление `CR` и `LF` из `value` | Нет | Ничего: рендер нормализует до вывода | Замена перевода пробелом — задача хоста до вызова |
| Пустое поле | Нет | Передаёт `""` | `value=""` выводится всегда; `aria-label` и `placeholder` опускаются, если пусты |
| `id`, `data-nova`, `data-ref`, `data-action`, `data-key`, `disabled` | Нет | Находит контролы в браузере, вешает обработчики | Обработчиков в разметке нет, библиотека только выдаёт атрибуты |
| Ввод, фильтрация, выбор папки, открытие | Нет | Делает в браузере | В `ui` этого нет |

## Воспроизводимый пример

Каталог [examples/field](../examples/field/README.md) собирает корневой
`Column` с `data-nova="FolderPicker"`, внутри — поле пути `id="picker-path"`
`data-ref="path"`, поиск `data-ref="filter"`, кнопка `data-ref="go"`
`data-action="open"` и контейнер `data-ref="rows"` с тремя кнопками папок.

```sh
source /path/to/nova-oracle-0.1.19-linux-x86_64/setup-env.sh
bash examples/field/run.sh /absolute/new/scratch/path
```

`run.sh` копирует пакет в новый каталог, выполняет `nova test` для копии без
`main`, затем `nova check`, `nova build --toolchain clang` и сверяет stdout с
[fragment.html](../examples/field/fragment.html) через `cmp`. Почему тесты
нуждаются в копии без `main`, описано в
[README примера](../examples/field/README.md).
