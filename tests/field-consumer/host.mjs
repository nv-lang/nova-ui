// Consumer of the SSR FolderPicker fragment with the installed nova-ui-client and alula packages.
// The host owns filtering, keyboard cursor and one synthetic read per opening; WorkspaceRead decides
// whether to read and what to do with a reply. bind, bindField and bindCombobox come from the package: the
// handlers below are attached only through them and to the nodes bind resolved as refs.
import {bind, bindCombobox, bindField} from 'nova-ui-client'
import {loadDecision} from 'alula'
import {assertContract} from 'alula/contract'

// Expected interface of WorkspaceRead, written from its documentation, never from the loaded tree.
const cases = names => names.split(' ').map(name => ({name}))
const FIELDS = [['stage','Stage'],['address','Address'],['access','Access'],['version','Version'],['outcome','Outcome']]
const WORKSPACE_READ = {
  machine:'WorkspaceRead', profile:'alula/decision/1', revision:1, alula_version:'0.34',
  ends:{result:'ReadAction'},
  input:{fields:FIELDS.map(([name,type]) => ({name,type}))},
  types:{variants:[
    {name:'Stage',cases:cases('Start Reply Reuse')},
    {name:'Address',cases:cases('Current Replaced Closed')},
    {name:'Access',cases:cases('Allowed Denied Unknown')},
    {name:'Version',cases:cases('Same Changed')},
    {name:'Outcome',cases:cases('Missing Complete Empty Truncated Error Invalid')},
    {name:'ReadAction',cases:cases('Drop Purge Block Refresh Fetch Show Blank Partial Failure')}]},
}
// The named decision profile takes one variant name per input field.
const named = decide => fields => decide(Object.fromEntries(FIELDS.map(([name]) => [name, fields[name]])))

let serial = 0 // IDs of one mounted picker never address a node of another

// mount holds the fragment, result shows a reply as text. fixture: read(path) returns a promise of
// {outcome, version, text} and access(path) gives the rights of the test; both belong to the test.
export function attach(mount, result, tree, fixture) {
  const decide = named(assertContract(loadDecision(tree), WORKSPACE_READ)) // before the first attempt
  const calls = {attach:0, start:0, reply:0, reads:0, choose:0, actions:[]}
  let current = null // the mounted instance, while it is alive

  function mountPicker(instance) {
    const {refs, subscribe, onCleanup} = instance
    current = instance
    calls.attach += 1
    const {path, filter, rows} = refs
    const ids = {list:`picker-${++serial}-options`, option:key => `picker-${serial}-${key}`}
    // The opening a reply belongs to lives and dies with this instance: after destroy no opening
    // is current any more, so an old reply is Closed for the table.
    let attempt = 0, alive = true
    // One counter for the keyboard choice and the folder click.
    const chooseFolder = folder => { calls.choose += 1; path.value = '/Проекты/' + folder.dataset.key }
    let cursor = -1 // index in the visible folders; -1 is free text
    const options = () => [...rows.children].filter(node => !node.hidden)

    function paint() {
      for (const node of rows.children) node.setAttribute('aria-selected', String(cursor >= 0 && options().indexOf(node) === cursor))
      combo.sync(cursor < 0 ? '' : options()[cursor].id)
    }
    let displayed = filter.value
    function applyFilter() {
      displayed = filter.value
      const needle = filter.value.trim().toLowerCase()
      for (const node of rows.children) node.hidden = !node.textContent.toLowerCase().includes(needle)
      paint()
    }
    // Every reply ends here once, with the rights and revision seen now, not when it was requested.
    function received(mine, target, reply) {
      const action = decide({stage:'Reply', address: !alive ? 'Closed' : mine === attempt ? 'Current' : 'Replaced',
        access:fixture.access(target), version:reply.version, outcome:reply.outcome})
      calls.reply += 1
      calls.actions.push(action.name)
      // Drop leaves the display alone: a stale reply neither shows nor hides anything. Only Show
      // and Partial display the text; Blank, Purge, Block, Refresh and Failure hide what was shown.
      if (action.name === 'Drop') return
      result.textContent = ['Show','Partial'].includes(action.name) ? reply.text : ''
    }
    function open() {
      attempt += 1
      const mine = attempt, target = path.value
      const action = decide({stage:'Start', address:'Current',
        access:fixture.access(target), version:'Same', outcome:'Missing'})
      calls.start += 1
      calls.actions.push(action.name)
      if (action.name !== 'Fetch') return result.textContent = '' // no right or no current opening
      calls.reads += 1
      read(mine, target)
    }
    // A rejected read reaches the table as Outcome.Error.
    const read = (mine, target) => Promise.resolve(fixture.read(target))
      .then(reply => received(mine, target, reply), () => received(mine, target, {outcome:'Error', version:'Same'}))

    filter.setAttribute('role', 'combobox')
    filter.setAttribute('aria-expanded', 'true')
    filter.setAttribute('aria-controls', rows.id = ids.list)
    rows.setAttribute('role', 'listbox')
    for (const node of rows.children) {
      node.setAttribute('role', 'option')
      node.id = ids.option(node.dataset.key)
    }
    const combo = bindCombobox(filter, {
      rows:options, index:() => cursor,
      move(index) { cursor = index; paint() },
      choose:chooseFolder,
      // New text means free text: the cursor starts over.
      dismiss() { cursor = -1; filter.value = ''; applyFilter() },
    })
    const filtering = bindField(filter, {change(value) {
      if (value === displayed) return
      cursor = -1
      applyFilter()
    }})
    const navigation = bindField(path, {commit:open})
    subscribe('open', open)
    // Two hooks of the negative controls only: the same function again, and a second closure.
    if (fixture.sameOpen) subscribe('open', open)
    if (fixture.doubleOpen) subscribe('open', () => open())
    subscribe('choose', ({el: folder}) => chooseFolder(folder))
    onCleanup(() => {
      alive = false
      combo.destroy()
      filtering.destroy()
      navigation.destroy()
    })
  }

  const pickers = () => bind(mount, mountPicker).values() // idempotent: the same element keeps its instance
  pickers()
  return {
    stats: () => structuredClone(calls),
    // A repeated bind refreshes the refs of the same instance; it also mounts a component that
    // appeared in the mount and releases one that left it.
    rebind() {
      const [picker] = pickers()
      return {el:picker.el, nodes:{...picker.refs}, subscribe:picker.subscribe}
    },
    // Releases the mounted instance without mounting anything; a second call does nothing.
    destroy() {
      current?.destroy()
      current = null
    },
  }
}

const tree = document.getElementById('tree')
if (tree) {
  // Controlled promises: every read waits until the test resolves or rejects it.
  const reads = []
  const rights = {value:'Allowed'}
  const fixture = {
    read(path) { return new Promise((resolve, reject) => reads.push({path, resolve, reject})) },
    access() { return rights.value },
  }
  window.lab = {reads, rights}
  window.picker = attach(document.getElementById('mount'), document.getElementById('result'),
    JSON.parse(tree.textContent), fixture)
}
