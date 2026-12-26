"""Compile the example, then submit it in Chromium against an isolated adapter."""
import argparse
from playwright.sync_api import sync_playwright, expect
from build import compile_board, HERE, UI


def check_ordered(page):
    expect(page.get_by_role('group', name='Трудоёмкость в баллах')).to_have_count(1)
    assert page.locator('form input').evaluate_all(
        'xs => xs.map(x => x.name)'
    ) == ['task_title', 'estimate_points', 'note', 'done']
    page.evaluate("""async () => {
      const {bindForm} = await import('/form.mjs')
      window.calls = []
      window.stopForm = bindForm(document.querySelector('form'),
        {title:'Task', points:0, note:'', done:false, revision:1}, async delta => {
          calls.push(delta)
          return {ok:true}
        })
    }""")
    title = page.get_by_role('textbox', name='Название')
    points = page.get_by_role('textbox', name='Оценка')
    note = page.get_by_role('textbox', name='Примечание')
    done = page.get_by_role('checkbox', name='Готово')
    submit = page.get_by_role('button', name='Сохранить')
    expect(points).to_have_value('0')
    for control in [title, points, note, done, submit]:
        page.keyboard.press('Tab')
        expect(control).to_be_focused()
    for invalid in ['', ' ', '1.5', '12abc', '1e3', '9007199254740992', '-9007199254740992']:
        points.fill(invalid)
        submit.click()
        expect(points).to_be_focused()
        expect(points).to_have_value(invalid)
        expect(points).to_have_accessible_description('Введите целое число от −9007199254740991 до 9007199254740991.')
        assert page.evaluate('calls.length') == 0
    for value in [-9007199254740991, 9007199254740991, 0]:
        points.fill(str(value))
        submit.click()
        expect(points).not_to_have_attribute('aria-invalid', 'true')
    submit.click()
    assert page.evaluate('calls') == [
        {'estimate_points': n} for n in [-9007199254740991, 9007199254740991, 0]]
    page.evaluate('stopForm()')
    expect(page.locator('[aria-describedby]')).to_have_count(0)
    print('PASS stable DOM and tab order, custom component, exact integers and renamed delta')


def check_record_paths(page):
    # Reuse the generated controls in two groups and one deeper group.
    page.evaluate("""async () => {
      const {bindForm} = await import('/form.mjs')
      const form = document.querySelector('form')
      const group = form.querySelector('fieldset')
      const other = group.cloneNode(true)
      other.dataset.record = 'billing'
      form.append(other)
      const initial = {status:'planned', estimate:0,
        address:{city:'A',street:'a'}, billing:{city:'B',street:'b'}}
      function reject() {
        try { bindForm(form, initial, () => {}) } catch (e) {
          if (e instanceof TypeError) return
          throw e
        }
        throw Error('Accepted duplicate name or wire key')
      }
      reject()
      other.dataset.wire = 'billing.address'
      other.dataset.record = 'address'
      reject()
      other.dataset.record = 'billing'
      const parent = document.createElement('fieldset')
      parent.dataset.record = 'account'
      parent.dataset.wire = 'profile'
      other.replaceWith(parent)
      parent.append(other)
      const nested = {account:{billing:initial.billing}, address:initial.address,
        status:'planned', estimate:0}
      const changes = []
      const stop = bindForm(form, nested, async patch => {
        changes.push(patch)
        return {ok:true}
      }, [row => !row.account.billing.city &&
        {path:['account','billing','city'], message:'Required'}])
      const first = group.querySelector('input')
      const second = other.querySelector('input')
      if (first.value !== 'A' || second.value !== 'B') throw Error('Wrong initial path')
      second.value = ''
      form.requestSubmit()
      if (document.activeElement !== second || changes.length) throw Error('Wrong error path')
      first.value = 'C'
      second.value = 'D'
      form.requestSubmit()
      await Promise.resolve()
      stop()
      window.patches = changes
    }""")
    assert page.evaluate('patches') == [{
        'delivery': {'city_name': 'C'}, 'profile': {'billing.address': {'city_name': 'D'}}
    }]
    print('PASS nested groups, duplicate rejection, literal dots and local checks')


def check_record(page):
    status = page.get_by_role('combobox', name='Статус')
    estimate = page.get_by_role('textbox', name='Оценка')
    address = page.get_by_role('group', name='Адрес')
    city = address.get_by_role('textbox', name='Город')
    street = address.get_by_role('textbox', name='Улица')
    submit = page.get_by_role('button', name='Сохранить')
    expect(address.locator('input')).to_have_count(2)
    expect(status.locator('option')).to_have_text(['Запланировано', 'В работе', 'Готово'])
    page.evaluate("""async () => {
      const {bindForm} = await import('/form.mjs')
      const form = document.querySelector('form')
      const initial = {status:'active', estimate:null, revision:1,
        address:{city:'Омск', street:'Мира', owner:'private', token:'secret'}}
      window.calls = []
      for (const data of [{...initial, status:'unknown'}, {...initial, estimate:undefined}]) {
        let failed = false
        try { bindForm(form, data, () => {}) } catch (e) { failed = e instanceof TypeError }
        if (!failed) throw Error('Invalid initial state accepted')
      }
      window.stopForm = bindForm(form, initial, async (changes, saved) => {
        if ('owner' in saved.address || 'token' in saved.address || 'revision' in saved)
          throw Error('Unexpected fields')
        calls.push(changes)
        if (calls.length === 2)
          return {issues:[{path:['address','city'], message:'Неизвестный город'}]}
        return {ok:true}
      })
    }""")
    expect(status).to_have_value('active')
    expect(estimate).to_have_value('')
    expect(city).to_have_value('Омск')
    expect(street).to_have_value('Мира')
    submit.click()
    assert page.evaluate('calls.length') == 0
    status.select_option(label='Готово')
    estimate.fill('0')
    submit.click()
    estimate.fill('')
    city.fill('Казань')
    submit.click()
    expect(city).to_be_focused()
    expect(city).to_have_accessible_description('Неизвестный город')
    expect(city).to_have_value('Казань')
    submit.click()
    submit.click()
    street.fill('Лесная')
    submit.click()
    retry = {'estimate': None, 'delivery': {'city_name': 'Казань'}}
    assert page.evaluate('calls') == [
        {'state':'done', 'estimate':0}, retry, retry, {'delivery':{'street':'Лесная'}}]
    status.evaluate("""el => el.add(new Option('Other','forged',false,true))""")
    submit.click()
    expect(status).to_be_focused()
    assert page.evaluate('calls.length') == 4
    page.evaluate('stopForm()')
    print('PASS enum choices, null vs zero, nested patch, private fields, retry and focus')
    page.reload()
    check_record_paths(page)


def verify(markup, ordered=False, record=False):
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page()
        def serve(route):
            path = route.request.url.split('/')[-1]
            if path in ('form.mjs', 'model.mjs'):
                return route.fulfill(path=UI / 'client' / path, content_type='text/javascript')
            route.fulfill(body=markup, content_type='text/html; charset=utf-8')
        page.route('**/*', serve)
        page.goto('http://127.0.0.1/')
        if record:
            check_record(page)
            browser.close()
            return
        if ordered:
            check_ordered(page)
            browser.close()
            return
        expect(page.locator('input')).to_have_count(2)
        assert page.locator('form input').evaluate_all(
            'xs => xs.map(x => [x.dataset.source, x.name, x.type])'
        ) == [['title', 'task_title', 'text'], ['done', 'done', 'checkbox']]
        page.evaluate("""async () => {
          const {bindForm} = await import('/form.mjs')
          window.calls = []
          window.stopForm = bindForm(document.querySelector('form'),
            {title:'First', done:true, revision:1}, async delta => {
              calls.push(delta)
              if (calls.length === 1) throw Error()
              return {ok:true}
            }, [row => !row.title.trim() && {field:'title', message:'Введите название'}])
        }""")
        title = page.get_by_role('textbox', name='Название')
        done = page.get_by_role('checkbox', name='Готово')
        submit = page.get_by_role('button', name='Сохранить')
        expect(title).to_have_attribute('maxlength', '160')
        title.fill(' ')
        submit.click()
        expect(title).to_be_focused()
        expect(title).to_have_attribute('aria-invalid', 'true')
        expect(title).to_have_accessible_description('Введите название')
        assert page.evaluate('calls.length') == 0
        title.fill('Draft')
        done.uncheck()
        submit.click()
        expect(page.get_by_role('alert')).to_contain_text('Не удалось')
        expect(title).to_have_accessible_description('')
        expect(title).to_have_value('Draft')
        expect(done).not_to_be_checked()
        submit.click()
        submit.click()
        done.check()
        submit.click()
        delta = {'task_title':'Draft', 'done':False}
        assert page.evaluate('calls') == [delta, delta, {'done': True}]
        page.evaluate('stopForm()')
        expect(page.locator('[aria-describedby]')).to_have_count(0)
        browser.close()
        print('PASS typed controls, validation focus, retry, rename, bool, no-op, dispose')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--d531', action='store_true',
                     help='Compare D531 and explicit forms, then test ordered fields and D532 choices')
    args = cli.parse_args()
    markup = compile_board(HERE / 'form.nv')
    if args.d531:
        generated = compile_board(HERE / 'form_fields.nv')
        if generated != markup:
            raise AssertionError(f'Explicit form {markup!r} differs from D531 {generated!r}')
        print('PASS identical markup from explicit controls and D531')
        markup = generated
    verify(markup.decode())
    if args.d531:
        verify(compile_board(HERE / 'form_ordered.nv').decode(), ordered=True)
        verify(compile_board(HERE / 'form_record.nv').decode(), record=True)
