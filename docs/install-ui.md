# NovaUI для локальной установки

Кандидат для проверки с Oracle, поддерживающим D525, D526 и D527.
Официальная Nova 0.1.19 не подходит. Проверена локальная сборка
e06f2b19d с Clang. Компилятор в архив не входит.

## Библиотека Nova

Поместите каталог `ui` рядом с каталогом приложения в одном Git-репозитории.
Для проекта `app/nova.toml` добавьте зависимость в секцию dependencies.

```toml
[dependencies]
ui = { path = "../ui" }
```

Пример для тела модуля приложения с точкой входа main.

```nova
import ui.{Fields, Ui, FieldSettings, textField}

type Card {
    #ui(label: "Название", maxLength: 160)
    #serde(rename: "task_title")
    title str
}

fn main() -> () {
    ro fields Fields[Card] = Fields {}
    ro settings FieldSettings[Card] = FieldSettings {}
    assert(fields.title.wire == "task_title")
    ro rule Ui = settings.title
    assert(rule.maxLength == 160)
    ro _ = textField(fields.title)
}
```

## Браузерный клиент

Скопируйте файл tgz из архива в каталог приложения. Выполните в нём

```sh
npm install --offline --ignore-scripts --no-audit --no-fund ./nova-ui-client-0.1.0.tgz
```

Имя файла соответствует версии из существующего package.json.
Пакет частный. Номер версии в манифесте не означает публикацию.
См. browser.md в архиве для примеров использования.
Клиент и библиотеку можно установить независимо. Alula.js и приложение Kanban в этот комплект не входят.
