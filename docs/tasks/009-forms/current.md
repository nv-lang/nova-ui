# Формы из типизированных полей

[Пример на Nova](../../../examples/kanban/reactive/form.nv) и [проверка в Chromium](../../../examples/kanban/reactive/verify_form.py).

Для проверки выполните `python -B examples/kanban/reactive/verify_form.py` в [окружении кандидата](../../kanban-donors.ru.md).

`FormFields[Task]` перечисляет доступные поля с явным Ui, за исключением hidden и skip. Разработчик выбирает порядок вызовами AutoField. Строка даёт текстовое поле, bool даёт флажок. Имена для передачи берутся из serde. Служебные поля приложения нельзя разрешать для записи одной лишь разметкой. Сервер обязан проверить права и версию.

```js
import {bindForm} from 'nova-ui-client/form'

const dispose = bindForm(document.querySelector('[data-ui-form]'),
  {title: 'План', done: false},
  async changes => {
    const response = await fetch('/task', {
      method: 'PATCH',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(changes)
    })
    return {ok: response.ok}
  },
  [row => !row.title.trim() && {field: 'title', message: 'Введите название'}])
```

Ответ с ok=true подтверждает изменения. Для ошибки поля верните объект с массивом issues, где каждая ошибка содержит path из исходного имени и message. После размонтирования вызовите dispose(). Запрос в примере иллюстративный. Браузерная проверка подставляет локальный обработчик.

[Сравнение с ручной формой](../../../examples/threads/verify_compose_form.py) выполняется в локальном примере с ALULA_JS. Введённую строку получает существующий обработчик скрытой формы. Полностью автоматический обход пока открыт. [Проба сериализации](evidence/projected.nv) на e06f2b19d выводит Title и пустой объект.

[Повтор проб](../../../tests/check_projected_serde.py) запускается отдельно. На e06f2b19d контроль красный. Исследование Nova 9dc7aaa81, docs/dev/research/17-metaprogramming/ui009.ru.md.

На локальном кандидате Nova e5df11dd0 проверка прошла по всем четырём вариантам. Метка Title сохраняется в JSON, у смешанной записи сохраняются fixed, title и done. Исправления ждут приёмки в Nova. Проект перебора в теле функции вынесен в исследование Nova 4bc0108ce. Пока поля по-прежнему перечисляют вручную.

## Проект автоматического обхода

Владелец согласовал синтаксис в Nova 62748a8bd. Пример для будущей реализации AutoFields в библиотеке.

```nova
for f in controls.type.fields {
    AutoField(controls[f])
}
```

Дескриптор f принадлежит типу. Одно поле можно прочитать у двух экземпляров одного типа через before[f] и after[f]. До реализации продолжайте явно перечислять AutoField. Проект Nova c321a073c, выпуск не назначен.

Обновлённый проект Nova 600bd8fe6 содержит проверки видимости, вложенного обхода и индексации. До .type в первой редакции допустимо имя переменной или параметра. Вызов функции выносят в отдельную строку, например `ro controls = load()`.
