// Alternate synthetic bootstrap for export_preview.py --bootstrap.
// Use a dedicated temporary origin. Messages remain in this browser profile.
import {mountPreview} from './preview-host.mjs'
import {initialModel,reduce} from './native/state.js'
import {cardMailbox} from './assets/card-mailbox.mjs'

const generation='preview-local'
const trace='delivery'
const model=reduce(initialModel(),{id:'delivery-demo',step:0,trace,time:1,kind:'session_created',
  input:{agent:'codex',name:'Локальная доставка',project_id:'sample'}})
const projects=[{id:'sample',name:'Демонстрация',folders:[]}]
let sequence=0
const transport={
  async upload({address}) {return {address,status:'uploaded',n:++sequence}},
  async send({address}) {return {address,status:'accepted'}},
  // This demonstration has no external authority to resolve an ambiguous send.
  async check() {return null}
}
const notice=message=>{document.getElementById('status').textContent=message}
const localMailbox=await cardMailbox({
  account:'example',generation,trace,incarnation:'initial',authorize:()=>true,transport,
  onError:()=>notice('Не удалось сохранить отправку. Проверьте место в хранилище.')
})
mountPreview({complete:true,generation,revision:1,model,projects,selected:trace,grants:new Map()},
  {fixture:true,localMailbox})
notice('Тестовый получатель. Сообщения и файлы сохраняются в этом браузере.')
