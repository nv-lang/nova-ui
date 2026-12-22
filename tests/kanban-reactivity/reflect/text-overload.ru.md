# Отдельное наблюдение Oracle. Конфликт прототипов Text в C

Статус — воспроизведено на Windows в ходе разработки прототипа, причина не локализована. Отдельный номер дефекта не назначен. Не входит в требования к преобразованию записей.

- Oracle `fc68d9c11`, NovaUI `f6dcd86`, Clang.
- В приложении определены собственные `Text(TextColumn)` и `Visible(FlagColumn, …)`. Пакет `ui` уже содержит перегрузки обоих имён.
- При `nova build --toolchain clang src/kanban_min.nv -o view` получен код 1. Clang сообщает `conflicting types for 'nova_fn_2ui4Text'` в `kanban_min_common.h`. В прототипах один C-символ имеет разные типы параметров, в том числе `Nova_ItemField*` и `Nova_TextSignal*`. Также наблюдался конфликт `nova_fn_2ui4Text__sret`.

## Как восстановить исходный вариант

Выполните шаги [verify.py](verify.py) до сборки `view` во временной копии с тремя отличиями.

1. Не добавляйте `bindings.nv` в пакет `ui`. В `examples/kanban_min/src/bindings.nv` поместите приведённый ниже модуль.
2. В импорте `ui` у `generated.nv` оставьте `itemField, RowFilter`. Типы `TextColumn` и `FlagColumn` уже объявлены локально.
3. В импорте `ui` у `view.nv` уберите `Text, Visible`. Обращения в `Card` оставьте без изменения.

```nova
module kanban_min

import ui.{View, ItemText, Visible as ShowField, itemField}

type TextColumn { name str }
type FlagColumn { name str }

fn Text(field TextColumn) -> View => ItemText(field.name)

fn Visible(flag FlagColumn, content fn() -> View) -> View =>
    ShowField(itemField(flag.name), content)
```

Ожидается успешная сборка при допустимом исходнике либо диагностика Nova при недопустимом разрешении имён. Для сравнения штатный `verify.py` собирает перегрузки в модуле `ui` и проходит. Различие включает место объявления и состав импортов. Влияние каждого фактора по отдельности не проверено.
