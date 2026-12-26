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

## Кандидат автоматического обхода

Владелец согласовал синтаксис в Nova 62748a8bd. Пример для будущей реализации AutoFields в библиотеке.

```nova
for f in controls.type.fields {
    AutoField(controls[f])
}
```

Дескриптор `f` принадлежит типу. Одно поле можно прочитать у двух экземпляров одного типа через `before[f]` и `after[f]`. В текущей версии NovaUI продолжайте явно перечислять вызовы AutoField.

В Nova норма D531 принята для реализации (09f1461bf). В отдельной ветке компилятора 1f8a78722 пример `d531_forms.nv` выбирает перегрузку AutoField по типу поля, читает подпись из Ui и имя из serde. Включение в выпуск пока не согласовано.

Перед `.type` допустимо имя переменной или параметра. Вызов функции выносят в отдельную строку, например `ro controls = load()`. Даже для пустой записи этот вызов выполняется один раз.

[Проверки кандидата на Windows](evidence/d531-windows.md) включают 91 тест совместимости и 19 отдельных программ.

## Проверка формы Kanban с D531

[Автоматическая форма](../../../examples/kanban/reactive/form_fields.nv) в отдельном примере перебирает только разрешённые поля FormFields. Выпуск по-прежнему проверяет [явную форму](../../../examples/kanban/reactive/form.nv). Для совместной пробы к локальному кандидату Nova e5df11dd0 применён коммит реализации 1f8a78722. Из корня NovaUI с этой сборкой в PATH и окружением кандидата выполните

```powershell
python -B examples/kanban/reactive/verify_form.py --d531
python -B docs/tasks/009-forms/evidence/check_extra_field.py
```

Первая проверка сравнивает HTML побайтно и отправляет изменения в Chromium через тестовый адаптер. Вторая добавляет во временную копию Task поле priority с подписью «Важная». Флажок появляется после done без изменения тела формы. Поля revision, private_note и token остаются вне формы.
