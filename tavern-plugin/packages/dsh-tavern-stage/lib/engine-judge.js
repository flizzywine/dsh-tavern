import {check, shape} from '../../dsh-presentation-protocol/src/asset-pack-json.js'
import {validateJudgeConfig} from '../../../lib/domain/engine-judge.js'

// RPC admission is the sole config write boundary; the settings owner keeps CAS.
export function createJudgeRpc(settings,judge,decisionSettings) {
  const result = async value => ({config:await judge.config(value.values.judge),revision:value.revision,writable:value.writable})
  return {
    getJudgeConfig(args = {}) {shape(args,[],[]);return result(settings.read())},
    async saveJudgeConfig(args) {
      shape(args,['config','expectedRevision'],['config','expectedRevision'])
      shape(args.config,['enabled','threshold','capPerKind','mediaPerKind','timeoutMs','preamble'],[],'$.config')
      const current = settings.read().values.judge
      const policy = {...current,...args.config}
      if (args.config.enabled === true) Object.assign(policy,{provider:'decision',model:'',keyName:'',baseUrl:''})
      return result(await settings.save({patch:{judge:policy},expectedRevision:args.expectedRevision}))
    },
    getJudgeCredentialStatus(args) {shape(args,['provider','keyName'],['provider','keyName']);return judge.credentialStatus(args.provider,args.keyName)},
    // Compatibility alias: the stage never writes a separate credential or key name.
    async setJudgeKey(args) {
      shape(args,['provider','value','expectedRevision'],['provider','value','expectedRevision'])
      check(args.expectedRevision === settings.read().revision,'$.expectedRevision')
      const shared = decisionSettings()
      check(args.provider === (await judge.config()).provider,'$.provider')
      const {credential} = await shared.setKey(args)
      return {status:credential}
    },
    evaluateJudge(args) {
      shape(args,['sessionId','material','questions'],['material','questions'])
      check(args.sessionId === undefined || typeof args.sessionId === 'string','$.sessionId')
      check(typeof args.material === 'string' && Buffer.byteLength(args.material,'utf8') <= 65536,'$.material')
      check(Array.isArray(args.questions) && args.questions.length > 0 && args.questions.length <= 300,'$.questions')
      for (const question of args.questions) {
        shape(question,['id','text'],['id','text'])
        check(typeof question.id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(question.id),'$.questions.id')
        check(typeof question.text === 'string' && question.text.length <= 4000,'$.questions.text')
      }
      check(new Set(args.questions.map(row=>row.id)).size === args.questions.length,'$.questions.id')
      return judge.evaluate(args)
    },
    testJudgeConnection(args = {}) {shape(args,['config'],[]);return judge.test(args.config === undefined ? undefined : validateJudgeConfig(args.config))},
  }
}
