const weights = {identity:100, age:12, trait:4, official:1}
const ages = {child:/\b(child|kid|little)\b|儿童|小孩|童声/i, teen:/\b(teen|teenager|adolescent)\b|少女|少年/i, adult:/\b(adult|middle-aged|mature)\b|成年|中年/i, senior:/\b(old|elderly|senior)\b|老年|苍老/i}
const traitsByWord = {沉稳:['calm','steady'],平静:['calm'],温柔:['gentle','soft'],温和:['gentle','warm'],严肃:['serious','stern'],活泼:['energetic','playful'],冷静:['calm','composed'],成熟:['mature'],开朗:['cheerful']}
const normalize = s => String(s || '').normalize('NFKC').toLowerCase().replace(/[\s·・_-]+/g,'')
export function rankCastVoices(rows, {names = [], traits = [], gender, age, language = 'zh', occupied = [], scope = 'prefer-local'}) {
  const taken = new Set(occupied), ranked = []
  for (const {service, provider, item, local} of rows) {
    if (scope === 'local-only' && !local || !item.languages?.includes(language) || item.mine) continue
    const fish = provider === 'fish-audio', id = fish ? item.voiceId : item.id, name = item.name || item.label || id
    const sound = JSON.stringify([provider,fish ? 'voice-id' : 'preset',id]); if (!id || taken.has(sound)) continue
    const metadata = [item.gender, ...(item.toneTags || []), ...(item.styles || []), name, item.description, id].filter(Boolean).join(' ')
    const sex = /\bfemale\b|女声|少女|女士|女性|女童|小姐姐/i.test(metadata) ? 'female' : /\bmale\b|男声|少年|男士|男性|男童/i.test(metadata) ? 'male' : null
    if (gender && gender !== sex) continue
    const ageTags = Object.keys(ages).filter(k => ages[k].test(metadata)); if (age && ageTags.length && !ageTags.includes(age)) continue
    const matches = traits.filter(t => [t,...traitsByWord[t] || []].some(word => normalize(word) && normalize(metadata).includes(normalize(word))))
    const scores = {identity:names.some(n => normalize(n).length >= 2 && normalize(name).includes(normalize(n))) ? weights.identity : 0, age:ageTags.includes(age) ? weights.age : 0, trait:matches.length * weights.trait, official:fish ? 0 : weights.official}
    if (!scores.identity && !scores.trait && (traits.length || !scores.age && !sex)) continue
    const source = {provider,serviceId:service,...(fish ? {kind:'voice-id',voiceId:id} : {kind:'preset',voiceName:id})}
    ranked.push({local:!!local,sound,name,service,id,language,metadata:metadata.slice(0,300),scores,total:Object.values(scores).reduce((a,b)=>a+b,0),spec:{name,language,defaultSource:'cast',sources:{cast:source}}})
  }
  ranked.sort((a,b)=>(scope === 'prefer-local' ? Number(b.local)-Number(a.local) : 0) || b.total-a.total || a.sound.localeCompare(b.sound) || a.service.localeCompare(b.service))
  return ranked.filter(row => !taken.has(row.sound) && taken.add(row.sound)).slice(0,5)
}
