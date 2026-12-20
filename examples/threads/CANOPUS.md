# Проверка штатной панели Canopus

[Полный пример панели и чата](PREVIEW.md) содержит отдельную сборку с
общим `createView`, двумя проектами и синтетическими данными.

Эталон Canopus — bcc6b5fb7d19e664dbca670511ee9d4637c4f62b. Для проверки нужен
локальный репозиторий с этим коммитом. Alula.js — ac9035f6b99730279dae282312d6e395175b8bfb.
В корне NovaUI с Node 24, Python Playwright и Chromium выполните

```sh
export CANOPUS=/path/to/canopus ALULA_JS=/path/to/alula-js
export ALULA_CLI=/path/to/alula-0.34.1
node --test examples/threads/indicator/indicator.test.mjs examples/threads/priority/priority.test.mjs
python examples/threads/verify_forest.py
python examples/threads/verify_canopus.py
node examples/threads/build-canopus.mjs "$ALULA_JS" /path/to/new/assets
```

Тест берёт src/web из git archive. Временная копия использует настоящий
index.html без запуска приложения, штатные app.css, шрифты, createView,
редуктор и обработчики событий. Данные тестовые. Вторая страница импортирует
изменённую копию view.js. Точки подключения проверяются по точному тексту
и приведены в prepare() в [сборщике](native_preview.py). Исходники Canopus
и действующие маршруты остаются без изменений.

## Подключение для интегратора

Сборка добавляет к каталогу чтения native-rows.js, native-forest.js,
canopus-list.mjs, indicator.mjs и priority.mjs. Создайте один экземпляр
canopusLists(doc, groupsBox) на представление. Точки подключения приведены в prepare().

1. Оберните sideKit.rebuild в managed.rebuild после проверки isDragging.
2. В threadRows вызывайте managed.mark(item, data.session.id) для каждого нового li.
   Верните managed.forest(gctx.key, list) для свежего корневого списка.
   ID уникален во всей группе, обработчики принадлежат содержимому li.
3. После sideKit.afterRender(groupsBox) вызовите managed.afterRender().
4. В branchGlyph передайте выбор в pickGlyph(worst, status).
   В threadRow используйте indicatorStatus(glyph, merge, mailCount, unread).

| Функциональность | Роль машины Алулы | Роль NovaUI и Canopus |
|---|---|---|
| Статус ветви | Priority решает Keep или Replace для каждой пары | Canopus обходит потомков |
| Значок | Indicator выбирает Glyph, Merge, Unread или Idle | Canopus рисует значок. Неизвестные факты адаптер отклоняет |
| Вложенность | Нет | NovaUI сохраняет li по ID внутри группы при смене родителя. Canopus создаёт свежие ul и div.session |
| Перенос | Нет | Штатный обработчик откладывает обновления до завершения перетаскивания |

## Граница проверки

На 1280×800 и 1024×800 сравниваем 11 состояний панели #side, HTML и размеры
кнопок и индикаторов, прокрутку и события. Контрольный сдвиг на 1 px должен
провалить сравнение. После переноса проверяем положение закреплённой строки
при прокрутке. Два обновления между dragstart и dragend должны дать последнюю
версию. Настоящее перетаскивание мышью проверяется отдельно.

Согласованное отличие от bcc6b5fb при переименовании — после обновления
активного поля восстанавливаем диапазон и направление выделения при совпадении
ID и текста. Штатный код ставит каретку в конец. Отдельно проверяем один вызов
сохранения по Enter, удаление строки при вводе, смену проекта без требования
идентичности li и сохранение клавиатурного фокуса.

Анимации и переходы отключены при сравнении. Мобильный режим, сеть, проверка прав
и запись на сервер в этот тест не входят. Причина редкого различия кадра меню
1024 в предыдущем прогоне не установлена.

[Проверка действий панели и таблицы Access](ACTIONS.md)
