// Replace this module alone for a trusted read-only Canopus projection.
import {initialModel, reduce} from './native/state.js'
import {exampleCatalog} from './new-chat.mjs'
import {exampleDaemons} from './assets/daemon-example.mjs'
import {mountPreview,memoryMailbox} from './preview-host.mjs'

const projects = [
  {id:'canopus',name:'Canopus',incarnation:'canopus-1',folders:[
    {path:'/demo/canopus',branch:'main',repo:true},{path:'/demo/docs',repo:false}],
    daemonSources:{local:'/demo/canopus',lab:'/lab/canopus'}},
  {id:'nova',name:'Nova',incarnation:'nova-1',folders:[{path:'/demo/nova',branch:'main',repo:true}],
    daemonSources:{local:'/demo/nova',lab:'/lab/nova'}}
]
const now = 1788854400000
let sequence = 0
let model = initialModel()
const grants = new Map()
function feed(trace,kind,input) {
  const step = ++sequence
  model = reduce(model,{id:'fixture-'+step,trace,step,time:now-1200000+step*15000,kind,input})
}
function thread(id,name,project_id,parent='') {
  feed(id,'session_created',{name,agent:'codex',project_id,parent,project:projects.find(p=>p.id===project_id).name})
}
function exchange(id,turn,question,text,diagram) {
  feed(id,'user_message',{turn,text:question})
  feed(id,'agent_actual',{turn,family:'codex',model:'Демонстрация',dispatch_id:'example-'+turn})
  feed(id,'agent_chunk',{turn,text})
  feed(id,'agent_done',{turn})
  if (diagram) grants.set(id,[{id:'a:'+turn,source:text,revision:1,
    blocks:[{kind:'diagram',id:'demo',data:diagram}]}])
}
const flow = (one,two,three) => ({version:1,
  nodes:[{id:'start',label:one},{id:'next',label:two},{id:'end',label:three}],
  edges:[{from:'start',to:'next'},{from:'next',to:'end'}]})

thread('workspace','Панель потоков','canopus')
thread('drag','Перенос потока','canopus','workspace')
thread('focus','Клавиатура','canopus','workspace')
thread('chat','Диаграммы в чате','canopus')
thread('theme','Переключение темы','canopus')
thread('ui','Компоненты NovaUI','nova')
thread('ssr','Серверная разметка','nova','ui')
thread('policy','Правила Alula.js','nova')
thread('review','Проверка сборки','nova')

exchange('drag','move','Что произойдёт при переносе потока?',
  'После выбора проекта проверяем, что поток и проект доступны. Пока нет подтверждения от сервера, результат переноса остаётся неизвестным.')
exchange('focus','focus','Как вернуться из меню к строке?',
  'Нажмите **Escape**. Фокус вернётся к кнопке, которая открыла меню.')
exchange('theme','color','Где переключить тему?',
  'Кнопка выбора темы находится внизу левой панели.')
exchange('ui','kit','За что отвечает NovaUI?',
  'Сервер готовит HTML. В браузере компоненты подключают события к готовым узлам и обновляют изменившиеся строки.')
exchange('ssr','first','Что видно до загрузки JavaScript?',
  'Заголовки и строки списка уже есть в разметке. Кнопки становятся активными после подключения обработчиков.')
exchange('policy','policy','Как выбирается решение?',
  'Машина проверяет строки сверху вниз и возвращает результат первой подходящей строки.')
exchange('review','review','Как проверить новую сборку?',
  'Соберите два чистых архива. Сравните их содержимое и затем запустите один и тот же сценарий в браузере.')
exchange('chat','plan','Как устроена схема внутри сообщения?',
  'У сообщения есть список доступных схем. Идентификатор привязан к этому сообщению.\n\n::diagram[Показать этапы отрисовки]{id:demo}',
  flow('Данные','Проверка','Схема'))
exchange('workspace','start','Как устроена новая панель потоков?',
  'Слева — два проекта. Вложенные потоки можно свернуть, а нужный поток найти по заголовку. При переключении между потоками лента обновляется отдельно.')
exchange('workspace','plan','Покажи, как обновляется строка при переносе.',
  'NovaUI сохраняет строку по идентификатору потока. **Alula.js** проверяет доступность действия по данным приложения.\n\n::diagram[Порядок переноса потока]{id:demo}\n\nВ этом примере изменения хранятся только до перезагрузки страницы.',
  flow('Выбор','Проверка','Перенос'))

feed('policy','question_request',{request:'topic',turn:'policy',persistent:true,questions:[
  {question:'Что проверить в следующем примере?',multiSelect:true,options:[
    {label:'Порядок правил',description:'Если подходят несколько строк'},
    {label:'Повтор после сбоя',description:'Как продолжить с сохранённого шага'}]},
  {question:'Где запустить проверку?',options:[{label:'В браузере'},{label:'В терминале'}]}]})
feed('review','permission_request',{turn:'review',request:'read-report',
  action:'Показать отчёт демонстрационной сборки',detail:'Только этот пример, без доступа к файлам.'})

const params = new URLSearchParams(location.search)
const historyDemo = params.get('history')==='guarded'?'history':''
if (historyDemo) thread(historyDemo,'Восстановление истории','canopus')
const queueDemo = !historyDemo && params.get('queue')==='guarded'?'queue':''
if (queueDemo) {
  thread('queue','Очередь сообщений','canopus')
  feed('queue','user_message',{turn:'queue-start',text:'Как работает очередь?'})
  feed('queue','agent_chunk',{turn:'queue-start',text:'Отправьте сообщение, пока я отвечаю. Через несколько секунд ход завершится, и сообщение перейдёт из очереди в ленту. Всё останется на этой странице.'})
}
if (params.get('turn')==='guarded') {
  const {turnExample}=await import('./turn-example.mjs')
  const {createView}=await import('./native/view.js')
  await turnExample({createView,automatic:true})
} else if (params.get('task')==='guarded') {
  const {taskExample}=await import('./task-example.mjs')
  const {createView}=await import('./native/view.js')
  await taskExample({createView,automatic:true})
} else if (params.get('rail')==='guarded') {
  const {railExample}=await import('./rail-example.mjs')
  const {createView}=await import('./native/view.js')
  await railExample({createView,automatic:true})
} else if (params.get('workspace')==='guarded') {
  const {workspaceExample}=await import('./workspace-example.mjs')
  const {createView}=await import('./native/view.js')
  const {createProjectsUi}=await import('./native/projects-ui.js')
  await workspaceExample({createView,createProjectsUi})
} else mountPreview({complete:true,generation:'demo',revision:1,model,projects,grants,selected:historyDemo||queueDemo||'workspace'},
             {fixture:true,queueDemo,historyDemo,now:()=>now,localMailbox:memoryMailbox(()=>now),daemonPort:exampleDaemons(),catalog:exampleCatalog()})
