import {beginSwitch,undoSwitch,nextStep,makeEvent} from './native/state.js'
import {isBusy} from './native/queue.js'
import {normalizeRoute} from './native/routes.js'
import {isHubCommand} from './native/commands.js'
import {uploadImages,messageInput} from './native/attachments.js'
import {daemonTurnProblem} from './native/daemon-settings.js'
import {safeError,retryOffline} from './native/delivery.js'
import {t} from './native/strings.js'

export const native={beginSwitch,undoSwitch,nextStep,makeEvent,normalizeRoute,
  isBusy,isHubCommand,uploadImages,messageInput,daemonTurnProblem,retryOffline,safeError,t}
