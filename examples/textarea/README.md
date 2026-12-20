# SSR поля ввода

Нативная программа на Nova Oracle 0.1.19 собирает поле ввода через пакет `ui`
и печатает HTML-фрагмент: один корневой `Column` с `data-nova="Composer"`,
внутри — `<textarea data-ref="input">` и кнопка
`data-ref="submit" data-action="submit"`. Рендер не читает состояние хоста и
не принимает решений.

Текст поля начинается с перевода строки, содержит emoji и строку
`</textarea>` как текст. [fragment.html](fragment.html) — эталон для браузерного
сравнения.

| Функциональность | Роль машины Алулы | Что делает хост | Граница |
|---|---|---|---|
| Типизированные props (`Composer`: value, label, placeholder, submit_caption, disabled) | Нет | Передаёт готовые значения в `composer` | Рендер только отображает то, что получил |
| Начальный перевод строки, emoji, `</textarea>` в тексте | Нет | Ничего: запасной `\n` и `escape_html` из `ui` | Одиночный `CR` и `CRLF` браузер сворачивает в `LF` |
| Разметка (`data-nova="Composer"`, `data-ref`, `data-action=submit`) | Нет | Находит контролы в браузере, вешает обработчики | Обработчиков в примере нет |
| Экранирование текста и атрибутов | Нет | Ничего: `escape_html` из `ui` | Сырого HTML в API нет |
| Кнопка «Отправить» | Нет | Отправляет содержимое поля по `data-action` | Отправка в этом примере не реализована |
| Сборка и сверка с `fragment.html` | Не участвует | Запускает `run.sh` | Нужны `nova` 0.1.19, Clang и новый абсолютный путь |

## Запуск на месте

Исходники лежат в `src/`, как требует Nova. Из каталога примера в репозитории
(пакет `ui` должен быть под git, зависимость объявлена путём `../..`):

```sh
source /path/to/nova-oracle-0.1.19-linux-x86_64/setup-env.sh
cd examples/textarea
nova check src
nova test src
nova build --toolchain clang src/textarea.nv -o textarea
./textarea > stdout.html && cmp fragment.html stdout.html
```

## Воспроизводимая сборка

Репозиторий не меняется: `run.sh` копирует пакет в новый каталог, вызывает
`nova check`, `nova test`, `nova build --toolchain clang`, снимает stdout и
сверяет его с [fragment.html](fragment.html) через `cmp`.

```sh
source /path/to/nova-oracle-0.1.19-linux-x86_64/setup-env.sh
bash examples/textarea/run.sh /absolute/new/scratch/path
```

Проверено на Oracle 0.1.19 и Clang.

## Границы

Алула в этом примере не запускается: здесь нет машины, решения принимать
некому. Значение поля записано в `main`; ввод, автоподстройка высоты и
отправка относятся к хосту.
