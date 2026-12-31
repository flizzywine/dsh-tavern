// Rider–Waite–Smith (Pam-A)，牌序和扫描图来源见 插件 assets/tarot-sources.txt。
const major = [
  ['愚者', 'Fool', '愚人'],
  ['魔术师', 'Magician', '魔術師', '魔法师'],
  ['女祭司', 'High Priestess', '女教皇', '女祭师', '女祭師'],
  ['皇后', 'Empress', '女皇'],
  ['皇帝', 'Emperor'],
  ['教皇', 'Hierophant', '教宗', '大祭司'],
  ['恋人', 'Lovers', '戀人', '情人'],
  ['战车', 'Chariot', '戰車'],
  ['力量', 'Strength'],
  ['隐者', 'Hermit', '隱者', '隐士', '隱士'],
  ['命运之轮', 'Wheel of Fortune', '命運之輪'],
  ['正义', 'Justice', '正義'],
  ['倒吊人', 'Hanged Man', '吊人', '倒悬者', '倒吊者', '倒悬人'],
  ['死神', 'Death', '死亡'],
  ['节制', 'Temperance', '節制'],
  ['恶魔', 'Devil', '惡魔', '魔鬼'],
  ['高塔', 'Tower', '塔'],
  ['星辰', 'Star', '星星', '星'],
  ['月亮', 'Moon', '月'],
  ['太阳', 'Sun', '太陽'],
  ['审判', 'Judgement', '審判', 'Judgment'],
  ['世界', 'World']
]
const suits = [
  ['权杖', 'Wands', '權杖', '杖', '魔杖'],
  ['圣杯', 'Cups', '聖杯', '杯'],
  ['宝剑', 'Swords', '寶劍', '剑', '劍'],
  ['星币', 'Pentacles', '星幣', '金币', '金幣', '钱币', '錢幣', '圆盘', '圓盤', '星盘']
]
const ranks = [
  ['一', 'Ace', '首牌', '王牌', 'A', '壹'],
  ['二', 'Two'], ['三', 'Three'], ['四', 'Four'], ['五', 'Five'],
  ['六', 'Six'], ['七', 'Seven'], ['八', 'Eight'], ['九', 'Nine'], ['十', 'Ten'],
  ['侍从', 'Page', '侍從', '侍者', '侍卫', '侍童', '侍僮'],
  ['骑士', 'Knight', '騎士'],
  ['王后', 'Queen', '皇后', '女王'],
  ['国王', 'King', '國王', '王']
]

export const tarotDeck = []
const names = new Map()
const normalize = name => name.normalize('NFKC').toLowerCase().replace(/[\s·._—-]/g, '').replace(/^the/, '')

function register(group, suit, number, name, aliases) {
  const key = 'tarot-' + suit + '-' + String(number).padStart(2, '0')
  tarotDeck.push({ group, name, key })
  for (const alias of aliases) names.set(normalize(alias), key)
}

major.forEach((aliases, index) => register('大阿卡纳', 'major', index, aliases[0], aliases))
for (const [suit, english, ...variants] of suits) {
  ranks.forEach(([rank, en, ...other], index) => {
    const values = [rank, en, ...other]
    if (index < 10) values.push(String(index + 1))
    const aliases = [en + ' of ' + english]
    if (index < 10) aliases.push((index + 1) + ' of ' + english)
    if (english === 'Pentacles') aliases.push(en + ' of Coins')
    for (const prefix of [suit, ...variants]) {
      for (const value of values) aliases.push(prefix + value, prefix + '之' + value)
    }
    register(suit, english.toLowerCase(), index + 1, suit + rank, aliases)
  })
}

export function tarotFace(name) {
  const text = String(name || '').trim()
  const exact = names.get(normalize(text))
  if (exact) return exact
  const key = normalize(text.replace(/^(?:[0-9]{1,2}|[ivx]+)[.、·\s-]+/i, '')).replace(/(?:正位|逆位|upright|reversed)$/, '')
  return names.get(key) || names.get(key.replace(/牌$/, '')) || ''
}
