import {assetRefKey} from '../../dsh-presentation-protocol/src/asset-packs.js'
import {automaticMusicTool, isCardGeneratedMusic, musicIsStale, musicSignature, readAutomaticMusicRequest} from './domain/auto-music.js'
import {AUTO_CAST_LEVELS, autoCastLevel} from './domain/auto-cast-priority.js'
import {directorAssetHandle} from './domain/stage-director-handles.js'

export function createMusicSettlement({view, request}) {
  return {name:'auto-music', title:'自动 BGM', phase:'after',
    async run({gameId, signal, runAgent}) {
      const context = await view(gameId)
      if (!context || signal.aborted) return
      const {cardPath, level, automaticPackId, music, usage, current} = context
      const {when, stale, signatureTarget} = AUTO_CAST_LEVELS[autoCastLevel(level)].music
      const signature = musicSignature(music, automaticPackId, signatureTarget)
      const nameOf = ref => ref && music.find(row => assetRefKey(row.ref) === assetRefKey(ref))?.asset.name
      const handles = new Map(), overused = [], fresh = []
      for (const row of music) {
        const {ref, asset} = row, handle = directorAssetHandle(row)
        handles.set(handle, ref)
        const own = isCardGeneratedMusic(row, automaticPackId) ? '（本卡生成）' : ''
        const note = asset.directorNote?.trim().replace(/\s+/g, ' ').slice(0, 160) || asset.recall?.keywords?.join('、')
        const group = stale !== null && musicIsStale(usage(ref), stale) ? overused : fresh
        group.push(`- ${asset.name}${own} [${handle}]${note ? `：${note}` : ''}`)
      }
      let requested = false
      await runAgent({
        prompt:[
          '根据本轮剧情判断下一处值得换曲的段落是否缺配乐。合适的当前曲不打断，已经过去的短场景不补曲，需要静默时不申请。',
          ...(signature.open ? [`本卡主题曲还有 ${signature.open} 个名额。若剧情形成鲜明且会持续或重现的主题，没有贴合的新鲜本卡生成曲，可以用 signature 申请一首。suitableTracks 只填贴合的本卡生成曲编号，没有就填 []。`] : []),
          when,
          '按曲目说明判断情绪、节奏和作品基调是否相合；只撞上通用召回词不算合适。新曲的召回词用后续剧情会重现的名字、地点或物件。',
          '当前曲：' + (nameOf(current) || '无'),
          ...(overused.length ? ['近期播得太多的曲目：', overused.join('\n')] : []),
          overused.length ? '其余可用曲目：' : '可用曲目：', fresh.join('\n') || '无',
        ].join('\n'),
        tools:[{...automaticMusicTool, async execute(args) {
          signal.throwIfAborted()
          const input = readAutomaticMusicRequest(args)
          if (!input) return {accepted:false, next_action:'请按工具说明填写曲名、情绪、风格、作品基调、导演说明、召回词和适合本段的旧曲编号。'}
          const {suitableTracks, ...composition} = input
          const suitable = suitableTracks.map(handle => handles.get(handle))
          if (suitable.some(ref => !ref)) return {accepted:false, next_action:'请复制曲目方括号里的编号；没有合适曲目则填 []。'}
          if (requested) return {accepted:false, reason:'每轮最多申请一首。'}
          requested = true
          // The task signal ends when the decision returns, not when its accepted audio finishes.
          const result = await request({...composition, cardPath, suitable, usage, current, nearest:music[0]?.ref, stale, signature})
          if (result.limited) return {accepted:false, reason:'自动 BGM 额度已满；继续用合适的旧曲或留白。'}
          if (result.busy) return {accepted:false, reason:'本卡已有一首曲子正在生成。'}
          if (result.duplicate) return {accepted:false, reason:'这首曲子曾生成过，移除后不会自动重做。'}
          if (result.reuse) return {accepted:false, reason:'有合适的旧曲，不用生成。'}
          return result.generate ? {accepted:true, status:'generating', next_action:'曲目在后台生成，导演从后续回合起可以选用。'}
            : {accepted:false, reason:'本段不需要新曲，或当前服务不可用。'}
        }}],
        acceptWithoutText:true,
      })
    },
  }
}
