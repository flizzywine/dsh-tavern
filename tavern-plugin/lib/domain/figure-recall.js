// selected candidates grant operations, but only accepted operations create roster state.
import {figureJudgeId} from './stage-judge-recall.js'
import {normalizeCatalogueText, candidateWords, matchNonOverlappingWords} from './asset-pack-lexical.js'
import {figureRefKey, resolution} from './figure-catalogue.js'
export function recallFigures({rows, units = [], roster = {}, judgeRecall}) {
  const text = units.map(unit => normalizeCatalogueText(typeof unit === 'string' ? unit : unit.text || ''))
  const speakers = new Set(units.filter(unit => typeof unit !== 'string' && unit.kind === 'line').map(unit => resolution.resolveFigureName(rows,unit,roster)).filter(row => row.status === 'resolved').map(row => figureRefKey(row.ref)))
  const enabled = rows.filter(row => row.enabled)
  const wordsByRow = enabled.map(row => [...candidateWords({name:row.name,keywords:row.aliases || []}, {excludeTimeWords:false}).keys()])
  const matchedWords = matchNonOverlappingWords(text, wordsByRow.flat())
  const candidates = enabled.map((row, index) => {
    const reasons = []
    if (row.recall?.mode === 'constant') reasons.push('constant')
    const hit = wordsByRow[index].some(word => matchedWords.has(word))
    if (speakers.has(figureRefKey(row.ref)) || hit) reasons.push('hard-trigger')
    if (!reasons.length && judgeRecall?.has(figureJudgeId(row.ref))) reasons.push('judge')
    return {...row,reasons}
  })
  return {all:candidates,rows:candidates.filter(row => row.reasons.length)}
}
