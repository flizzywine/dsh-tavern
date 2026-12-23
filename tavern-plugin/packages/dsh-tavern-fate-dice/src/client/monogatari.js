/* ------------------------------------------------------------------ *
 * monogatari.js —— 《化物语》SHAFT 剧场切卡、四主角五档导演与按需外置缓存引擎
 * 零内嵌视频/图片，全部 4 主角 × 5 档（含大成功双版随机）WebM/JPG 均按需
 * 从 flizzywine/dsh-tavern@media-assets 拉取并持久化到浏览器 Cache Storage，
 * 未选此皮肤时 0 KB 流量开销。
 * ------------------------------------------------------------------ */

const FD_MONO_DEFAULT_BASES = Object.freeze([
  'https://cdn.jsdelivr.net/gh/flizzywine/dsh-tavern@media-assets/fate-dice/monogatari',
  'https://raw.githubusercontent.com/flizzywine/dsh-tavern/media-assets/fate-dice/monogatari'
])
const FD_MONO_CACHE_NAME = 'dsh-fate-dice-monogatari-v2'
const FD_MONO_SERIF = '"Hiragino Mincho ProN", "Yu Mincho", "Songti SC", "Noto Serif SC", "Georgia", serif'
const FD_MONO_CODE = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
const FD_MONO_ALL_ACTORS = Object.freeze(['hitagi', 'shinobu', 'hanekawa', 'mayoi'])
const FD_MONO_SLOTS = Object.freeze(['critical', 'success', 'failure', 'fumble', 'hidden'])

const FD_MONO_ACTOR_META = Object.freeze({
  hitagi:   { code: 'HITAGI',   title: 'HITAGI SENJOGAHARA // CRAB',   border: '#d91e2a', label: '#d2a8ff', barBg: 'rgba(13, 10, 20, 0.96)', alignLeft: false },
  shinobu:  { code: 'SHINOBU',  title: 'KISS-SHOT // SHINOBU OSHINO',  border: '#f2b63d', label: '#f2b63d', barBg: 'rgba(14, 7, 10, 0.96)',  alignLeft: true  },
  hanekawa: { code: 'HANEKAWA', title: 'BLACK HANEKAWA // SAWARI NEKO', border: '#b074ff', label: '#e2c6ff', barBg: 'rgba(14, 9, 24, 0.96)',  alignLeft: false },
  mayoi:    { code: 'MAYOI',    title: 'MAYOI HACHIKUJI // LOST SNAIL', border: '#f5c518', label: '#f5c518', barBg: 'rgba(16, 14, 10, 0.96)', alignLeft: true  }
})

const FD_MONO_SCRIPTS = Object.freeze({
  hitagi: {
    throw:    { bg: '#0b0a0e', fg: '#f4f1ea', accent: '#8e55d6', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.342a5c67") ?? "黒コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.28267490") ?? "文房具、準備完了。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.a68e202b") ?? "戦場ヶ原ひたぎ · 投擲") },
    fate:     { bg: '#f4f1ea', fg: '#0c0b10', accent: '#8e55d6', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.98c5a2c2") ?? "白コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.91b397f9") ?? "重さを、書き換えるわ。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.c1de65e6") ?? "重石蟹 · 逆転") },
    push:     { bg: '#c91826', fg: '#0c0b10', accent: '#f4f1ea', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.64afdbf1") ?? "赤コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.68926462") ?? "暴言を吐くわよ？"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.55a8bb9b") ?? "危険 · 孤注一擲") },
    hidden:   { bg: '#09070d', fg: '#f4f1ea', accent: '#8e55d6', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.342a5c67") ?? "黒コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.87267909") ?? "秘密よ。覗かないで。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.d5505d4f") ?? "戦場ヶ原ひたぎ · 暗骰検閲") },
    critical: { bg: '#c91826', fg: '#f4f1ea', accent: '#f5cb5c', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.64afdbf1") ?? "赤コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.92b99d11") ?? "奇蹟 · 当然の結果ね。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.d45ccf16") ?? "戦場ヶ原ひたぎ · 大成功") },
    success:  { bg: '#f4f1ea', fg: '#0c0b10', accent: '#8e55d6', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.98c5a2c2") ?? "白コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.3f679f1f") ?? "成立 · 悪くないわ。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.3cf00bf7") ?? "戦場ヶ原ひたぎ · 成功") },
    costly:   { bg: '#0c0b10', fg: '#f4f1ea', accent: '#d91e2a', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.342a5c67") ?? "黒コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.d0f9fafb") ?? "代償 · 重石蟹の対価"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.962ca5b3") ?? "戦場ヶ原ひたぎ · 辛勝") },
    failure:  { bg: '#0c0b10', fg: '#d8d6dc', accent: '#8e55d6', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.342a5c67") ?? "黒コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.f9d1ab67") ?? "不成立 · 失望したわ。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.fe7b210f") ?? "戦場ヶ原ひたぎ · 失敗") },
    fumble1:  { bg: '#08070a', fg: '#f4f1ea', accent: '#d91e2a', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.342a5c67") ?? "黒コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.2c807645") ?? "黒"), sub: 'SYSTEM // FAULT' },
    fumble2:  { bg: '#c91826', fg: '#0b0a0e', accent: '#f4f1ea', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.64afdbf1") ?? "赤コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.bf01c9d2") ?? "破綻 · ……絶望ね。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.f20807f5") ?? "戦場ヶ原ひたぎ · 大失敗") }
  },
  shinobu: {
    throw:    { bg: '#c91826', fg: '#0b0a0e', accent: '#f2b63d', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.64afdbf1") ?? "赤コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.358d7234") ?? "影より出でよ。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.70ba2ac0") ?? "忍野忍 · 怪異の王") },
    fate:     { bg: '#f4f1ea', fg: '#0c0b10', accent: '#d91e2a', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.98c5a2c2") ?? "白コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.6002d242") ?? "天命、書き換えじゃ。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.ea2bf9fc") ?? "キスショット · 逆転") },
    push:     { bg: '#c91826', fg: '#f4f1ea', accent: '#f2b63d', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.64afdbf1") ?? "赤コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.0a80fc98") ?? "血を賭けよ、お前様。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.cfab74b9") ?? "妖刀心渡 · 一擲") },
    hidden:   { bg: '#0a0709', fg: '#f2b63d', accent: '#d91e2a', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.342a5c67") ?? "黒コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.769a51b6") ?? "影の底、覗くでない。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.832c0ace") ?? "忍野忍 · 暗骰秘匿") },
    critical: { bg: '#c91826', fg: '#f4f1ea', accent: '#f2b63d', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.64afdbf1") ?? "赤コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.4442ecb1") ?? "奇蹟 · かっかっか！"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.8c334348") ?? "忍野忍 · 大成功") },
    success:  { bg: '#0c0b10', fg: '#f2b63d', accent: '#d91e2a', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.9b0134fc") ?? "金コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.b6548f07") ?? "成立 · 運が良いのう。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.cc330565") ?? "忍野忍 · 成功") },
    costly:   { bg: '#0c0b10', fg: '#f4f1ea', accent: '#f2b63d', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.342a5c67") ?? "黒コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.ee539bbe") ?? "代償 · 少し血が足りん。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.8e20b883") ?? "忍野忍 · 辛勝") },
    failure:  { bg: '#0c0b10', fg: '#d4d0c8', accent: '#f2b63d', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.342a5c67") ?? "黒コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.81fb8fc4") ?? "不成立 · ふんっ、つまらん。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.89b00c98") ?? "忍野忍 · 失敗") },
    fumble1:  { bg: '#08070a', fg: '#f2b63d', accent: '#d91e2a', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.342a5c67") ?? "黒コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.85e36e1d") ?? "怪異"), sub: 'SHADOW // BREACH' },
    fumble2:  { bg: '#c91826', fg: '#0b0a0e', accent: '#f2b63d', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.64afdbf1") ?? "赤コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.259eefd6") ?? "破綻 · 愚か者め。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.5ad8b701") ?? "忍野忍 · 大失敗") }
  },
  hanekawa: {
    throw:    { bg: '#0c0916', fg: '#f2eef8', accent: '#b074ff', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.342a5c67") ?? "黒コマ"), head: 'にゃははっ、いくよ？', sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.f4157433") ?? "ブラック羽川 · 障り猫") },
    fate:     { bg: '#f4f1ea', fg: '#120a1f', accent: '#9855f5', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.98c5a2c2") ?? "白コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.3e69c2b1") ?? "知ってることだけ、書き換えるにゃ。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.3f364f60") ?? "障り猫 · 逆転") },
    push:     { bg: '#200b2e', fg: '#f8f4ff', accent: '#e02446', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.eeb9e7be") ?? "紫コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.9c023153") ?? "ご主人様、覚悟はいい？"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.299f23c6") ?? "銀爪疾斬 · 一擲") },
    hidden:   { bg: '#0c0916', fg: '#e5d4ff', accent: '#b074ff', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.eeb9e7be") ?? "紫コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.cddb13d3") ?? "内緒だにゃ、ご主人様。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.6cb779a2") ?? "ブラック羽川 · 暗骰潜伏") },
    critical: { bg: '#160b24', fg: '#f8f4ff', accent: '#f2c14e', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.eeb9e7be") ?? "紫コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.34e555fb") ?? "奇蹟 · にゃははっ、完璧！"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.7ed2abc2") ?? "ブラック羽川 · 大成功") },
    success:  { bg: '#f4f1ea', fg: '#130b20', accent: '#9855f5', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.98c5a2c2") ?? "白コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.a67c6966") ?? "成立 · 知ってることだけ。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.beae7f9c") ?? "ブラック羽川 · 成功") },
    costly:   { bg: '#0c0916', fg: '#f2eef8', accent: '#b074ff', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.342a5c67") ?? "黒コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.f279f56c") ?? "代償 · ちょっと爪が甘いかにゃ。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.bfb6a180") ?? "ブラック羽川 · 辛勝") },
    failure:  { bg: '#0b0a0f', fg: '#d6d2df', accent: '#9855f5', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.342a5c67") ?? "黒コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.990fe342") ?? "不成立 · それは知らないにゃ。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.a5581004") ?? "ブラック羽川 · 失敗") },
    fumble1:  { bg: '#09070e', fg: '#e5d4ff', accent: '#b074ff', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.342a5c67") ?? "黒コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.daa13142") ?? "障猫"), sub: 'STRESS // OVERFLOW' },
    fumble2:  { bg: '#c91826', fg: '#f8f4ff', accent: '#b074ff', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.64afdbf1") ?? "赤コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.4736d6f7") ?? "破綻 · ストレス溜まるにゃあ。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.34455b4f") ?? "ブラック羽川 · 大失敗") }
  },
  mayoi: {
    throw:    { bg: '#f5c518', fg: '#0c0b10', accent: '#d91e2a', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.be914fd8") ?? "黄コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.30d93d91") ?? "いきますよ、阿良々木さん！"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.558fb0a1") ?? "八九寺真宵 · 迷い牛") },
    fate:     { bg: '#f4f1ea', fg: '#0c0b10', accent: '#2cb67d', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.98c5a2c2") ?? "白コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.ea1c75e2") ?? "道を変えちゃいますよ！"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.ad38d661") ?? "迷い牛 · 逆転") },
    push:     { bg: '#d91e2a', fg: '#f5c518', accent: '#0c0b10', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.64afdbf1") ?? "赤コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.192833cf") ?? "わざとだ！全力突撃！"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.939a048b") ?? "路標迷宮 · 一擲") },
    hidden:   { bg: '#0b0a0e', fg: '#f5c518', accent: '#8e55d6', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.342a5c67") ?? "黒コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.fb23e340") ?? "ひみつですよ、阿良々木さん。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.5f807e5c") ?? "八九寺真宵 · 暗骰迷霧") },
    critical: { bg: '#f5c518', fg: '#0c0b10', accent: '#d91e2a', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.be914fd8") ?? "黄コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.0919910e") ?? "奇蹟 · 迷わず大成功です！"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.3f33285b") ?? "八九寺真宵 · 大成功") },
    success:  { bg: '#f4f1ea', fg: '#0c0b10', accent: '#2cb67d', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.98c5a2c2") ?? "白コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.859c841f") ?? "成立 · ちゃんと着きました！"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.1f607733") ?? "八九寺真宵 · 成功") },
    costly:   { bg: '#0c0b10', fg: '#f5c518', accent: '#2cb67d', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.342a5c67") ?? "黒コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.51cd618d") ?? "代償 · ちょっと寄り道しました。"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.4d301145") ?? "八九寺真宵 · 辛勝") },
    failure:  { bg: '#0c0b10', fg: '#f4f1ea', accent: '#f5c518', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.342a5c67") ?? "黒コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.43050f98") ?? "不成立 · 失礼、噛みました！"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.9c739073") ?? "八九寺真宵 · 失敗") },
    fumble1:  { bg: '#08070a', fg: '#f5c518', accent: '#d91e2a', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.342a5c67") ?? "黒コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.c7e87e2e") ?? "迷子"), sub: 'ROUTE // LOST' },
    fumble2:  { bg: '#c91826', fg: '#f5c518', accent: '#0b0a0e', koma: (globalThis.__dshTavernT?.("fateDiceMonogatari.64afdbf1") ?? "赤コマ"), head: (globalThis.__dshTavernT?.("fateDiceMonogatari.cfe69d13") ?? "破綻 · かみまみた！！"), sub: (globalThis.__dshTavernT?.("fateDiceMonogatari.82e2f958") ?? "八九寺真宵 · 大失敗") }
  }
})

const FD_MONO_PREMONITION_CAPTIONS = Object.freeze({
  hitagi: {
    critical: (globalThis.__dshTavernT?.("fateDiceMonogatari.fea2411c") ?? "完璧ね。お任せなさい。"),
    success:  (globalThis.__dshTavernT?.("fateDiceMonogatari.40e80ff4") ?? "この程度、造作もないわ。"),
    failure:  (globalThis.__dshTavernT?.("fateDiceMonogatari.43aa58da") ?? "……少し、計算が狂ったかしら。"),
    fumble:   (globalThis.__dshTavernT?.("fateDiceMonogatari.d21a5ef0") ?? "――覚えときなさい。"),
    hidden:   (globalThis.__dshTavernT?.("fateDiceMonogatari.87267909") ?? "秘密よ。覗かないで。")
  },
  shinobu: {
    critical: (globalThis.__dshTavernT?.("fateDiceMonogatari.cd70bce4") ?? "かっかっか！血が沸き立つわい！"),
    success:  (globalThis.__dshTavernT?.("fateDiceMonogatari.97b95a4b") ?? "うむ、悪くない甘さじゃな。"),
    failure:  (globalThis.__dshTavernT?.("fateDiceMonogatari.4c6cf421") ?? "ちっ……最後の一個が……。"),
    fumble:   (globalThis.__dshTavernT?.("fateDiceMonogatari.70164a40") ?? "愚か者め、影に呑まれるがよい！"),
    hidden:   (globalThis.__dshTavernT?.("fateDiceMonogatari.de591015") ?? "影の奥、見抜けるかのう？")
  },
  hanekawa: {
    critical: (globalThis.__dshTavernT?.("fateDiceMonogatari.ca2d9aab") ?? "にゃははっ、月夜が綺麗だにゃ！"),
    success:  (globalThis.__dshTavernT?.("fateDiceMonogatari.cfe8c6c6") ?? "これくらい、知ってる範囲にゃ。"),
    failure:  (globalThis.__dshTavernT?.("fateDiceMonogatari.77c18478") ?? "ん……雲が邪魔だにゃあ。"),
    fumble:   (globalThis.__dshTavernT?.("fateDiceMonogatari.d4af9d2a") ?? "ストレスが、爆発しそうだにゃ！！"),
    hidden:   (globalThis.__dshTavernT?.("fateDiceMonogatari.4aed4c7f") ?? "しーっ、まだ秘密だにゃ。")
  },
  mayoi: {
    critical: (globalThis.__dshTavernT?.("fateDiceMonogatari.2f13fa24") ?? "迷いゼロ！全力突撃です！"),
    success:  (globalThis.__dshTavernT?.("fateDiceMonogatari.b116a4de") ?? "えへへ、道は合ってますよ！"),
    failure:  (globalThis.__dshTavernT?.("fateDiceMonogatari.3c60cb43") ?? "あれれ……道が逆でしたっけ？"),
    fumble:   (globalThis.__dshTavernT?.("fateDiceMonogatari.67ab122f") ?? "うわああっ！通行止めだらけです！！"),
    hidden:   (globalThis.__dshTavernT?.("fateDiceMonogatari.b3a54579") ?? "しーっ……まだ見ちゃダメですよ？")
  }
})

const FD_MONO_PREMONITION_TAGS = Object.freeze({
  hitagi: {
    critical: [(globalThis.__dshTavernT?.("fateDiceMonogatari.6d1e0674") ?? "完璧の気配"), '#f2b63d'],
    success:  [(globalThis.__dshTavernT?.("fateDiceMonogatari.df09e1a6") ?? "平常心"), '#9a68e8'],
    failure:  [(globalThis.__dshTavernT?.("fateDiceMonogatari.e752b11d") ?? "不穏な気配"), '#a4a098'],
    fumble:   [(globalThis.__dshTavernT?.("fateDiceMonogatari.27e5437c") ?? "暴走寸前"), '#e02836'],
    hidden:   [(globalThis.__dshTavernT?.("fateDiceMonogatari.479bc06c") ?? "検閲中"), '#a875f5']
  },
  shinobu: {
    critical: [(globalThis.__dshTavernT?.("fateDiceMonogatari.21997f02") ?? "怪異全開"), '#f2b63d'],
    success:  [(globalThis.__dshTavernT?.("fateDiceMonogatari.a89e2976") ?? "甘味満喫"), '#f5cb5c'],
    failure:  [(globalThis.__dshTavernT?.("fateDiceMonogatari.7cf568cf") ?? "空腹不機嫌"), '#98a0b0'],
    fumble:   [(globalThis.__dshTavernT?.("fateDiceMonogatari.a1333abc") ?? "影界暴走"), '#e02836'],
    hidden:   [(globalThis.__dshTavernT?.("fateDiceMonogatari.23a5fa85") ?? "影潜伏中"), '#d9a441']
  },
  hanekawa: {
    critical: [(globalThis.__dshTavernT?.("fateDiceMonogatari.8aa0fa5b") ?? "銀爪無双"), '#e2c6ff'],
    success:  [(globalThis.__dshTavernT?.("fateDiceMonogatari.ee615806") ?? "月下散歩"), '#b074ff'],
    failure:  [(globalThis.__dshTavernT?.("fateDiceMonogatari.c2424d59") ?? "曇天倦怠"), '#9ca0ae'],
    fumble:   [(globalThis.__dshTavernT?.("fateDiceMonogatari.df954549") ?? "障猫暴走"), '#e02836'],
    hidden:   [(globalThis.__dshTavernT?.("fateDiceMonogatari.447f43e0") ?? "闇夜潜行"), '#b074ff']
  },
  mayoi: {
    critical: [(globalThis.__dshTavernT?.("fateDiceMonogatari.0803f9f8") ?? "全路開通"), '#f5c518'],
    success:  [(globalThis.__dshTavernT?.("fateDiceMonogatari.f34d04e0") ?? "順調到着"), '#2cb67d'],
    failure:  [(globalThis.__dshTavernT?.("fateDiceMonogatari.119aa46a") ?? "迷子警報"), '#9ca0ae'],
    fumble:   [(globalThis.__dshTavernT?.("fateDiceMonogatari.5395b633") ?? "路障大混乱"), '#e02836'],
    hidden:   [(globalThis.__dshTavernT?.("fateDiceMonogatari.d01dd132") ?? "迷霧秘匿"), '#f5c518']
  }
})

function fdBuildMonoClipEntry(actor, clipKey) {
  const isClassic = clipKey === 'classic'
  return Object.freeze({
    key: clipKey,
    video: isClassic ? `${actor}-cutin.webm` : `${actor}-${clipKey}.webm`,
    image: isClassic ? `${actor}-keyframe.jpg` : `${actor}-${clipKey}.jpg`,
    duration: 6.583
  })
}

const FD_MONO_CLIP_CATALOG = Object.freeze(
  FD_MONO_ALL_ACTORS.reduce((acc, actor) => {
    acc[actor] = Object.freeze({
      critical: Object.freeze([fdBuildMonoClipEntry(actor, 'critical'), fdBuildMonoClipEntry(actor, 'classic')]),
      success:  Object.freeze([fdBuildMonoClipEntry(actor, 'success')]),
      failure:  Object.freeze([fdBuildMonoClipEntry(actor, 'failure')]),
      fumble:   Object.freeze([fdBuildMonoClipEntry(actor, 'fumble')]),
      hidden:   Object.freeze([fdBuildMonoClipEntry(actor, 'hidden')])
    })
    return acc
  }, Object.create(null))
)

function fdMonoActorTargets(actorMode, fallbackAll) {
  if (actorMode === 'dual') return ['hitagi', 'shinobu']
  if (actorMode === 'dual2') return ['hanekawa', 'mayoi']
  if (FD_MONO_ALL_ACTORS.includes(actorMode)) return [actorMode]
  return fallbackAll ? FD_MONO_ALL_ACTORS : ['hitagi']
}

function fdMonoPlayVideo(vid) {
  if (!vid) return
  try {
    vid.currentTime = 0
    const p = vid.play()
    if (p && typeof p.catch === 'function') p.catch(() => {})
  } catch {}
}

/** 将掷骰模式与判定结果档位映射到五档动画槽位。 */
function fdResolveMonogatariSlot(mode, tier) {
  if (mode === 'hidden') return 'hidden'
  if (tier === 'critical' || tier === 'fumble' || tier === 'failure') return tier
  return 'success'
}

/** 根据角色与槽位选择具体视频条目（大成功在最新版与原版经典间随机发送）。 */
function fdPickMonogatariClip(actor, slot, randFn) {
  const catalog = FD_MONO_CLIP_CATALOG[actor] || FD_MONO_CLIP_CATALOG.hitagi
  const pool = catalog[slot] || catalog.success
  if (pool.length <= 1) return pool[0]
  const r = typeof randFn === 'function' ? randFn() : Math.random()
  return pool[Math.min(pool.length - 1, Math.max(0, Math.floor(r * pool.length)))]
}

const FD_MONO_IMPACT_KANJI = Object.freeze([
  (globalThis.__dshTavernT?.("fateDiceMonogatari.8c4d0040") ?? "落"),
  (globalThis.__dshTavernT?.("fateDiceMonogatari.83c1b15b") ?? "響"),
  (globalThis.__dshTavernT?.("fateDiceMonogatari.4651eb29") ?? "撞"),
  (globalThis.__dshTavernT?.("fateDiceMonogatari.1f7f6a34") ?? "反"),
  (globalThis.__dshTavernT?.("fateDiceMonogatari.de038f4c") ?? "砕"),
  (globalThis.__dshTavernT?.("fateDiceMonogatari.3b99b570") ?? "刻")
])

const FD_MONO_PREFS = { actor: 'auto', introMode: 'full', mediaBase: '' }

function fdSyncMonogatariPrefs(settings) {
  if (!settings || typeof settings !== 'object') return
  if (typeof settings.monogatariActor === 'string' && ['auto', 'hitagi', 'shinobu', 'hanekawa', 'mayoi', 'dual', 'dual2'].includes(settings.monogatariActor)) {
    FD_MONO_PREFS.actor = settings.monogatariActor
  }
  if (settings.monogatariIntroMode === 'fast' || settings.monogatariIntroMode === 'full') {
    FD_MONO_PREFS.introMode = settings.monogatariIntroMode
  }
  if (typeof settings.monogatariMediaBase === 'string') {
    const trimmed = settings.monogatariMediaBase.trim().replace(/\/+$/, '')
    if (trimmed !== FD_MONO_PREFS.mediaBase) {
      FD_MONO_PREFS.mediaBase = trimmed
      FD_MONO_MEDIA_POOL.resetForBaseChange()
    }
  }
}

const FD_MONO_MEDIA_POOL = (() => {
  const images = Object.create(null)
  const videos = Object.create(null)
  let scope = null
  const newScope = () => ({ controller: new AbortController(), inflight: new Set() })

  const candidateBases = () => {
    const list = FD_MONO_PREFS.mediaBase ? [FD_MONO_PREFS.mediaBase] : []
    for (const b of FD_MONO_DEFAULT_BASES) { if (!list.includes(b)) list.push(b) }
    return list
  }

  async function fetchWithCache(relPath, mimeHint, signal) {
    if (typeof fetch !== 'function') return null
    const bases = candidateBases()
    const cacheKeyUrl = `${bases[0]}/${relPath}`
    let cache = null
    try {
      if (typeof caches !== 'undefined' && caches && typeof caches.open === 'function') {
        cache = await caches.open(FD_MONO_CACHE_NAME)
        const hit = await cache.match(cacheKeyUrl)
        if (hit && hit.ok) {
          const blob = await hit.blob()
          if (blob && blob.size > 0) return blob
        }
      }
    } catch {}
    for (const base of bases) {
      if (signal.aborted) return null
      try {
        const res = await fetch(`${base}/${relPath}`, { mode: 'cors', credentials: 'omit', signal })
        if (!res || !res.ok) continue
        if (cache) try { await cache.put(cacheKeyUrl, res.clone()) } catch {}
        const blob = await res.blob()
        if (blob && blob.size > 0) return mimeHint ? new Blob([blob], { type: mimeHint }) : blob
      } catch {}
    }
    return null
  }

  function resolveClip(actor, clipOrKey) {
    if (!FD_MONO_ALL_ACTORS.includes(actor)) return null
    if (clipOrKey && typeof clipOrKey === 'object' && clipOrKey.video) return clipOrKey
    if (typeof clipOrKey === 'string') {
      for (const list of Object.values(FD_MONO_CLIP_CATALOG[actor])) {
        const found = list.find(item => item.key === clipOrKey)
        if (found) return found
      }
    }
    return FD_MONO_CLIP_CATALOG[actor].critical[1]
  }

  function ensureMedia(store, prefix, actor, clipOrKey, field, mime, build) {
    if (!scope) return null
    const clip = resolveClip(actor, clipOrKey)
    if (!clip) return null
    const k = `${actor}:${clip.key}`
    if (store[k]) return store[k]
    const ik = `${prefix}:${k}`
    const { controller, inflight } = scope
    if (!inflight.has(ik)) {
      inflight.add(ik)
      void fetchWithCache(clip[field], mime, controller.signal).then(blob => {
        if (!blob || controller.signal.aborted) return
        const url = URL.createObjectURL(blob)
        try { store[k] = build(url) }
        catch { URL.revokeObjectURL(url) }
      }).catch(() => {}).finally(() => inflight.delete(ik))
    }
    return null
  }

  function findReady(store, actor, clipOrKey, isReady) {
    const clip = resolveClip(actor, clipOrKey)
    if (!clip) return null
    const exact = store[`${actor}:${clip.key}`]
    if (exact && isReady(exact)) return exact
    for (const [k, item] of Object.entries(store)) {
      if (k.startsWith(`${actor}:`) && item && isReady(item)) return item
    }
    return exact || null
  }

  const ensureClipImage = (actor, clipOrKey) => typeof Image === 'undefined' ? null : ensureMedia(images, 'img', actor, clipOrKey, 'image', 'image/jpeg', url => {
    const img = new Image(); img.src = url; return img
  })

  const ensureClipVideo = (actor, clipOrKey) => typeof document === 'undefined' ? null : ensureMedia(videos, 'vid', actor, clipOrKey, 'video', 'video/webm', url => {
    const vid = document.createElement('video')
    vid.muted = true; vid.playsInline = true; vid.preload = 'auto'; vid.loop = false; vid.crossOrigin = 'anonymous'; vid.src = url
    try { vid.load() } catch {}
    return vid
  })

  const getImage = (actor, clipOrKey) => findReady(images, actor, clipOrKey, img => img.complete && img.naturalWidth > 0)
  const getVideo = (actor, clipOrKey) => findReady(videos, actor, clipOrKey, vid => vid.readyState >= 2)

  function warmClips(actorClips) {
    if (!actorClips || typeof actorClips !== 'object') return
    for (const [actor, clip] of Object.entries(actorClips)) {
      if (!FD_MONO_ALL_ACTORS.includes(actor) || !clip) continue
      ensureClipImage(actor, clip)
      ensureClipImage(actor, 'classic')
      if (FD_MONO_PREFS.introMode !== 'fast') ensureClipVideo(actor, clip)
    }
  }

  function warmActor(actorMode, slot) {
    const map = Object.create(null)
    for (const a of fdMonoActorTargets(actorMode, true)) map[a] = fdPickMonogatariClip(a, slot || 'success')
    warmClips(map)
  }

  function pauseAll() {
    for (const vid of Object.values(videos)) { if (vid) try { vid.pause() } catch {} }
  }

  function releaseMedia() {
    scope?.controller.abort()
    scope = null
    pauseAll()
    for (const [store, isVideo] of [[images, false], [videos, true]]) {
      for (const [key, element] of Object.entries(store)) {
        const url = element.src
        element.removeAttribute('src')
        if (isVideo) { try { element.load() } catch {} }
        URL.revokeObjectURL(url)
        delete store[key]
      }
    }
  }

  function resetForBaseChange() {
    if (!scope) return
    releaseMedia()
    scope = newScope()
  }

  // All dice panels share these elements. Only the plugin effect and media-base changes release them.
  function start() {
    scope = newScope()
    return releaseMedia
  }

  return { getImage, getVideo, ensureClipImage, ensureClipVideo, warmClips, warmActor, pauseAll, resetForBaseChange, start }
})()

function fdMonoClamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v) }
function fdMonoEaseOut(t) { const x = fdMonoClamp01(t); return 1 - Math.pow(1 - x, 3) }

class FdMonogatariDirector {
  constructor() {
    this.actor = 'hitagi'
    this.episodeNo = 1
    this.komaQueue = []
    this.komaTimer = 0
    this.activeKoma = null
    this.introHolding = false
    this.cutInAge = 99
    this.cutInDur = 6.583
    this.cutInActor = 'hitagi'
    this.cutInSlot = 'success'
    this.cutInClips = Object.create(null)
    this.cutInCaption = ''
    this.slashAge = 99
    this.slashKind = 'kokorowatari'
    this.stapleAge = 99
    this.revealRipAge = 99
    this.impactPops = []
    this.fxFlash = 0
    this.fxMono = 0
    this.camRollRad = 0
  }

  _pickActor(mode, tier) {
    const pref = FD_MONO_PREFS.actor || 'auto'
    if (pref !== 'auto') return pref
    if (tier === 'critical') return Math.random() < 0.6 ? 'shinobu' : 'hanekawa'
    if (mode === 'fate' || mode === 'push') return Math.random() < 0.55 ? 'shinobu' : 'hanekawa'
    if (tier === 'failure') return Math.random() < 0.55 ? 'mayoi' : 'hitagi'
    if (tier === 'fumble') return FD_MONO_ALL_ACTORS[Math.floor(Math.random() * FD_MONO_ALL_ACTORS.length)]
    return FD_MONO_ALL_ACTORS[this.episodeNo % FD_MONO_ALL_ACTORS.length]
  }

  _scriptFor(actor, key) {
    const table = FD_MONO_SCRIPTS[actor] || FD_MONO_SCRIPTS.hitagi
    return table[key] || table.success
  }

  _restartActorVideos(actorMode) {
    FD_MONO_MEDIA_POOL.pauseAll()
    for (const a of fdMonoActorTargets(actorMode, false)) {
      const clip = this.cutInClips[a] || fdPickMonogatariClip(a, this.cutInSlot)
      FD_MONO_MEDIA_POOL.ensureClipImage(a, clip)
      fdMonoPlayVideo(FD_MONO_MEDIA_POOL.ensureClipVideo(a, clip) || FD_MONO_MEDIA_POOL.getVideo(a, clip))
    }
  }

  onThrow({ mode, tier, silentStatic, compactMode }) {
    this.episodeNo = (this.episodeNo % 99) + 1
    this.actor = this._pickActor(mode, tier)
    const slot = fdResolveMonogatariSlot(mode, tier)
    this.cutInSlot = slot
    this.cutInClips = Object.create(null)
    const targets = fdMonoActorTargets(this.actor, false)
    for (const a of targets) this.cutInClips[a] = fdPickMonogatariClip(a, slot)

    this.impactPops.length = 0; this.komaQueue.length = 0; this.activeKoma = null
    this.introHolding = false; this.cutInAge = 99; this.slashAge = 99; this.stapleAge = 99; this.revealRipAge = 99
    this.fxFlash = 0; this.fxMono = 0

    FD_MONO_MEDIA_POOL.warmClips(this.cutInClips)
    if (silentStatic) { FD_MONO_MEDIA_POOL.pauseAll(); return }

    const openKey = mode === 'hidden' || mode === 'fate' || mode === 'push' ? mode : 'throw'
    const leadActor = targets[0]
    const leadClip = this.cutInClips[leadActor]
    const card = this._scriptFor(leadActor, openKey)
    this._enqueueKoma({ ...card, duration: 0.42, ep: this.episodeNo })
    this.fxFlash = 0.42

    if (!compactMode && FD_MONO_PREFS.introMode !== 'fast') {
      this.introHolding = true; this.cutInActor = this.actor; this.cutInAge = 0
      const primaryVid = FD_MONO_MEDIA_POOL.getVideo(leadActor, leadClip)
      this.cutInDur = primaryVid && primaryVid.readyState >= 2 ? Math.min(6.6, (leadClip && leadClip.duration) || 6.583) : 3.0
      const capMap = FD_MONO_PREMONITION_CAPTIONS[leadActor]
      this.cutInCaption = (mode === 'fate' || mode === 'push') ? card.head : ((capMap && capMap[slot]) || card.head)
      this._restartActorVideos(this.actor)
    }
  }

  isHoldingRoll() {
    if (!this.introHolding) return false
    if (this.activeKoma || this.cutInAge < this.cutInDur) return true
    this.introHolding = false
    return false
  }

  skipIntro() {
    if (!this.introHolding) return false
    this.introHolding = false; this.komaQueue.length = 0; this.activeKoma = null
    this.cutInAge = this.cutInDur + 1; this.fxFlash = 0.48
    FD_MONO_MEDIA_POOL.pauseAll()
    return true
  }

  onBounce({ x, y, z, strength, isHeavyFirst }) {
    if (strength < 0.22 && !isHeavyFirst) return
    const kanji = FD_MONO_IMPACT_KANJI[(this.impactPops.length + this.episodeNo) % FD_MONO_IMPACT_KANJI.length]
    this.impactPops.push({ x, y, z, kanji, age: 0, dur: isHeavyFirst ? 0.62 : 0.45, scale: isHeavyFirst ? 1.28 : 0.98, red: isHeavyFirst || (this.impactPops.length % 2 === 1) })
    if (this.impactPops.length > 8) this.impactPops.shift()
    if (isHeavyFirst) this.fxFlash = Math.max(this.fxFlash, 0.70)
  }

  onSettle({ mode, tier, silentStatic }) {
    if (mode === 'hidden') return
    if (silentStatic) {
      this.fxMono = (tier === 'failure' || tier === 'fumble') ? 0.88 : 0
      this.stapleAge = 0.5
      return
    }
    const activeActor = this.actor === 'dual'
      ? (tier === 'critical' ? 'shinobu' : 'hitagi')
      : (this.actor === 'dual2' ? (tier === 'failure' || tier === 'fumble' ? 'mayoi' : 'hanekawa') : this.actor)

    this.introHolding = false; this.cutInAge = this.cutInDur + 1
    this.komaQueue.length = 0; this.activeKoma = null
    FD_MONO_MEDIA_POOL.pauseAll()

    if (tier === 'fumble') {
      this._enqueueKoma({ ...this._scriptFor(activeActor, 'fumble1'), duration: 0.34, ep: this.episodeNo })
      this._enqueueKoma({ ...this._scriptFor(activeActor, 'fumble2'), duration: 0.54, ep: this.episodeNo })
      this.fxFlash = 0.85
    } else {
      const key = ['critical', 'success', 'costly', 'failure'].includes(tier) ? tier : 'success'
      this._enqueueKoma({ ...this._scriptFor(activeActor, key), duration: tier === 'critical' ? 0.58 : 0.46, ep: this.episodeNo })
      this.fxFlash = tier === 'critical' ? 0.68 : 0.32
    }

    if (activeActor === 'shinobu' && (tier === 'critical' || mode === 'fate' || mode === 'push')) {
      this.slashKind = 'kokorowatari'; this.slashAge = 0
    } else if (tier === 'fumble' || (activeActor === 'hitagi' && tier === 'costly')) {
      this.slashKind = 'cutter'; this.slashAge = 0
    }
    if (activeActor === 'hitagi' || this.actor === 'dual') this.stapleAge = 0
  }

  onRevealHidden() {
    this.revealRipAge = 0
    this.slashKind = this.actor === 'shinobu' ? 'kokorowatari' : 'cutter'
    this.slashAge = 0; this.fxFlash = 0.78
  }

  _enqueueKoma(card) {
    this.komaQueue.push(card)
    if (!this.activeKoma) { this.activeKoma = this.komaQueue.shift(); this.komaTimer = 0 }
  }

  step(dt, { charging, chargeTime, chargeMode, settled, settleTime, tier, fateSlowAmount }) {
    if (this.activeKoma) {
      this.komaTimer += dt
      if (this.komaTimer >= this.activeKoma.duration) {
        this.activeKoma = this.komaQueue.length > 0 ? this.komaQueue.shift() : null
        this.komaTimer = 0
        if (!this.activeKoma && this.cutInAge === 0 && this.introHolding) this._restartActorVideos(this.cutInActor)
      }
    } else {
      if (this.cutInAge < 20) this.cutInAge += dt
      if (this.slashAge < 10) this.slashAge += dt
      if (this.stapleAge < 10) this.stapleAge += dt
      if (this.revealRipAge < 10) this.revealRipAge += dt

      if (this.introHolding && this.cutInAge < this.cutInDur && this.cutInDur < 5.0) {
        const leadActor = fdMonoActorTargets(this.cutInActor, false)[0]
        const clip = this.cutInClips[leadActor]
        const vid = FD_MONO_MEDIA_POOL.getVideo(leadActor, clip)
        if (vid && vid.readyState >= 2) {
          this.cutInDur = Math.min(6.6, (clip && clip.duration) || 6.583)
          if (vid.paused) fdMonoPlayVideo(vid)
        }
      }
    }

    for (let i = this.impactPops.length - 1; i >= 0; i--) {
      this.impactPops[i].age += dt
      if (this.impactPops[i].age >= this.impactPops[i].dur) this.impactPops.splice(i, 1)
    }

    this.fxFlash = Math.max(0, this.fxFlash - dt * 4.2)
    const targetMono = (settled && !charging && (tier === 'failure' || tier === 'fumble')) ? 0.92 : 0.0
    this.fxMono += (targetMono - this.fxMono) * Math.min(1, dt * 8.0)

    let targetRoll = 0
    if (charging) targetRoll = (chargeMode === 'push' ? -0.095 : 0.075) * Math.min(1, chargeTime / 0.88)
    else if (fateSlowAmount > 0.05) targetRoll = -0.11 * fateSlowAmount
    else if (settled && tier === 'fumble' && settleTime < 1.8) targetRoll = 0.068 * Math.max(0, 1 - settleTime / 2.2)
    else if (settled && tier === 'critical' && settleTime < 1.1) targetRoll = -0.048 * Math.max(0, 1 - settleTime / 1.1)
    this.camRollRad += (targetRoll - this.camRollRad) * Math.min(1, dt * 9.0)
  }

  hasActiveFX() {
    return Boolean(this.activeKoma) || this.introHolding || this.cutInAge < this.cutInDur + 0.15
      || this.slashAge < 1.15 || this.stapleAge < 0.8 || this.revealRipAge < 0.7
      || this.impactPops.length > 0 || this.fxFlash > 0.01
  }

  _drawBoxBadge(ctx, x, y, w, h, { bg, stroke, lw = 1, fg, font, text, align = 'center', tx = x + w * 0.5, ty = y + h * 0.5 }) {
    ctx.fillStyle = bg; ctx.fillRect(x, y, w, h)
    ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.strokeRect(x, y, w, h)
    ctx.fillStyle = fg; ctx.font = font; ctx.textAlign = align; ctx.textBaseline = 'middle'
    ctx.fillText(text, tx, ty)
  }

  renderOverlay(ctx, state) {
    const { W, H, clock, charging, chargeTime, chargeMode, settled, settleTime, tier, total, dice, hiddenMask, compactMode, fateSlowAmount, projectToUV } = state
    ctx.save()

    if (!compactMode) {
      let barRatio = 0
      if (charging && chargeMode === 'push') barRatio = 0.11 * fdMonoClamp01(chargeTime / 0.5)
      else if (fateSlowAmount > 0.05) barRatio = 0.105 * fateSlowAmount
      else if (settled && !hiddenMask && (tier === 'failure' || tier === 'fumble')) barRatio = 0.085 * fdMonoEaseOut(settleTime / 0.28)
      if (barRatio > 0.005) {
        const bh = Math.round(H * barRatio)
        ctx.fillStyle = '#070609'; ctx.fillRect(0, 0, W, bh); ctx.fillRect(0, H - bh, W, bh)
        ctx.fillStyle = tier === 'fumble' || (charging && chargeMode === 'push') ? '#d91e2a' : 'rgba(244, 241, 234, 0.28)'
        ctx.fillRect(0, bh - 1.5, W, 1.5); ctx.fillRect(0, H - bh, W, 1.5)
      }
    }

    if (this.impactPops.length > 0 && !this.introHolding) this._drawImpactPops(ctx, W, H, projectToUV)
    if (settled && !charging) {
      if (hiddenMask) this._drawHiddenCensorSeals(ctx, W, H, dice, clock, projectToUV)
      else if (!compactMode && !this.activeKoma) this._drawDiceLeaderLines(ctx, W, H, dice, tier, settleTime, projectToUV)
    }
    if (this.slashAge < 1.15 && !this.activeKoma) this._drawFinisherSlash(ctx, W, H)

    if (!compactMode && !this.activeKoma && this.cutInAge < this.cutInDur) {
      this._drawCharacterCutIn(ctx, W, H, clock)
      if (this.introHolding) {
        ctx.save()
        const skipY = H > 340 ? H - 64 : H - 38
        this._drawBoxBadge(ctx, W - 148, skipY, 132, 24, {
          bg: 'rgba(11, 10, 14, 0.78)', stroke: 'rgba(244, 241, 234, 0.42)', lw: 1,
          fg: '#f4f1ea', font: `600 11px ${FD_MONO_CODE}`, text: 'CLICK TO SKIP ▸'
        })
        ctx.restore()
      }
    }

    if (settled && !charging && !hiddenMask && !this.activeKoma) this._drawChapterSignature(ctx, W, H, { tier, total, settleTime, compactMode })
    if (this.activeKoma) this._drawFullscreenKoma(ctx, W, H, this.activeKoma, this.komaTimer, compactMode)
    ctx.restore()
  }

  _drawFullscreenKoma(ctx, W, H, card, timer, compactMode) {
    ctx.save()
    ctx.fillStyle = card.bg; ctx.fillRect(0, 0, W, H)
    const pad = compactMode ? 8 : 20
    ctx.strokeStyle = card.accent; ctx.globalAlpha = 0.65; ctx.lineWidth = compactMode ? 1.5 : 2
    ctx.strokeRect(pad, pad, W - pad * 2, H - pad * 2)

    ctx.globalAlpha = 0.14; ctx.fillStyle = card.accent
    ctx.beginPath(); ctx.moveTo(W * 0.72, 0); ctx.lineTo(W * 0.86, 0); ctx.lineTo(W * 0.68, H); ctx.lineTo(W * 0.54, H); ctx.closePath(); ctx.fill()

    ctx.globalAlpha = 1; ctx.fillStyle = card.accent; ctx.font = `700 ${compactMode ? 9 : 12}px ${FD_MONO_CODE}`
    ctx.textAlign = 'left'; ctx.textBaseline = 'top'
    ctx.fillText(`${card.koma} // EP.${String(card.ep || 1).padStart(3, '0')}`, pad + 10, pad + 8)

    ctx.textAlign = 'right'; ctx.textBaseline = 'bottom'; ctx.fillStyle = card.fg; ctx.globalAlpha = 0.74
    ctx.font = `700 ${compactMode ? 9 : 13}px ${FD_MONO_SERIF}`
    ctx.fillText(card.sub || '', W - pad - 10, H - pad - 8)

    const jx = (Math.sin(timer * 180) > 0 ? 1 : -1) * 0.8
    const baseSize = compactMode ? Math.max(16, Math.min(26, W * 0.085)) : Math.max(28, Math.min(56, W * 0.06))
    const fontSize = card.head.length <= 2 ? baseSize * 1.6 : (card.head.length > 9 ? baseSize * 0.74 : baseSize)
    ctx.globalAlpha = 1; ctx.fillStyle = card.fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.font = `900 ${Math.round(fontSize)}px ${FD_MONO_SERIF}`
    ctx.fillText(card.head, W * 0.5 + jx, H * 0.5)

    ctx.fillStyle = card.accent
    ctx.fillRect(pad, H - pad - 3, (W - pad * 2) * fdMonoClamp01(timer / Math.max(0.05, card.duration)), 3)
    ctx.restore()
  }

  _drawCharacterCutIn(ctx, W, H, clock) {
    const t = this.cutInAge / Math.max(0.1, this.cutInDur)
    const enter = fdMonoEaseOut(this.cutInAge / 0.24)
    const exit = t > 0.86 ? (1 - fdMonoClamp01((t - 0.86) / 0.14)) : 1
    if (enter * exit <= 0.01) return

    ctx.save()
    ctx.globalAlpha = enter * exit
    if (this.cutInActor === 'dual' || this.cutInActor === 'dual2') {
      const [topA, botA] = this.cutInActor === 'dual' ? ['hitagi', 'shinobu'] : ['hanekawa', 'mayoi']
      const dualH = Math.max(110, Math.min(240, H * 0.42))
      this._drawSingleCutInBand(ctx, W, H * 0.28, dualH, topA, enter, exit, clock, -0.014)
      this._drawSingleCutInBand(ctx, W, H * 0.72, dualH, botA, enter, exit, clock, 0.014)
    } else {
      const meta = FD_MONO_ACTOR_META[this.cutInActor] || FD_MONO_ACTOR_META.hitagi
      this._drawSingleCutInBand(ctx, W, H * 0.50, Math.max(160, Math.min(420, H * 0.74)), this.cutInActor, enter, exit, clock, meta.alignLeft ? -0.012 : 0.012)
    }
    ctx.restore()
  }

  _drawSingleCutInBand(ctx, W, cy, bandH, actor, enter, exit, clock, tilt) {
    const meta = FD_MONO_ACTOR_META[actor] || FD_MONO_ACTOR_META.hitagi
    const alignLeft = meta.alignLeft
    const slideOffset = (1 - enter) * (alignLeft ? 100 : -100) + (1 - exit) * (alignLeft ? -60 : 60)
    const clip = this.cutInClips[actor] || fdPickMonogatariClip(actor, this.cutInSlot)
    const bw = W * 1.12, top = -bandH * 0.5

    ctx.save()
    ctx.translate(W * 0.5 + slideOffset, cy); ctx.rotate(tilt)
    ctx.fillStyle = meta.barBg; ctx.fillRect(-bw * 0.5, top, bw, bandH)
    ctx.beginPath(); ctx.rect(-bw * 0.5, top, bw, bandH); ctx.clip()

    const vid = FD_MONO_MEDIA_POOL.getVideo(actor, clip)
    const img = FD_MONO_MEDIA_POOL.getImage(actor, clip)
    let drewMedia = false
    const drawProportional = (src, natW, natH) => {
      const scale = Math.max((W * 1.02) / natW, (bandH * 1.04) / natH) * (1.03 - enter * 0.03)
      ctx.drawImage(src, -natW * scale * 0.5, -natH * scale * 0.5, natW * scale, natH * scale)
      const grad = ctx.createLinearGradient(-W * 0.5, 0, W * 0.5, 0)
      const stops = alignLeft
        ? [[0, 'rgba(10, 4, 8, 0.64)'], [0.30, 'rgba(10, 4, 8, 0.14)'], [0.62, 'rgba(10, 4, 8, 0.0)'], [1, 'rgba(10, 4, 8, 0.08)']]
        : [[0, 'rgba(10, 6, 18, 0.08)'], [0.38, 'rgba(10, 6, 18, 0.0)'], [0.70, 'rgba(10, 6, 18, 0.14)'], [1, 'rgba(10, 6, 18, 0.64)']]
      for (const [s, c] of stops) grad.addColorStop(s, c)
      ctx.fillStyle = grad; ctx.fillRect(-bw * 0.5, top, bw, bandH)
      drewMedia = true
    }

    if (vid && vid.readyState >= 2 && vid.videoWidth > 0 && vid.videoHeight > 0) drawProportional(vid, vid.videoWidth, vid.videoHeight)
    else if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) drawProportional(img, img.naturalWidth, img.naturalHeight)

    if (!drewMedia) {
      ctx.strokeStyle = meta.border; ctx.globalAlpha = 0.25; ctx.lineWidth = 1.2
      for (let i = -8; i <= 8; i++) {
        const lx = i * 64 + ((clock * 120) % 64)
        ctx.beginPath(); ctx.moveTo(lx - 26, top); ctx.lineTo(lx + 26, top + bandH); ctx.stroke()
      }
      ctx.globalAlpha = 1
    }

    this._drawCutInAmbientBadge(ctx, W, top, bandH, actor, this.cutInSlot, clock, enter)

    const clipKeyLabel = String(clip ? clip.key : this.cutInSlot).toUpperCase()
    const tx = alignLeft ? -W * 0.43 : W * 0.43
    ctx.textAlign = alignLeft ? 'left' : 'right'; ctx.textBaseline = 'middle'
    ctx.fillStyle = meta.label; ctx.font = `700 11px ${FD_MONO_CODE}`; ctx.shadowColor = 'rgba(0,0,0,0.92)'; ctx.shadowBlur = 10
    ctx.fillText(`${meta.title} · CLIP // ${meta.code}-${clipKeyLabel}`, tx, -bandH * 0.14)
    ctx.fillStyle = '#fbf8f2'; ctx.font = `900 ${Math.round(Math.min(34, bandH * 0.145))}px ${FD_MONO_SERIF}`
    const capMap = FD_MONO_PREMONITION_CAPTIONS[actor]
    const fallbackLine = (globalThis.__dshTavernT?.("fateDiceMonogatari.42e2439f") ?? "確定。")
    const lineText = (this.cutInActor === 'dual' || this.cutInActor === 'dual2') && capMap
      ? (capMap[this.cutInSlot] || this.cutInCaption || fallbackLine)
      : (this.cutInCaption || fallbackLine)
    ctx.fillText(lineText, tx, bandH * 0.08)
    ctx.fillStyle = meta.border; ctx.fillRect(alignLeft ? tx : tx - 130, bandH * 0.22, 130, 2.5)
    ctx.shadowBlur = 0; ctx.restore()

    ctx.save()
    ctx.translate(W * 0.5 + slideOffset, cy); ctx.rotate(tilt); ctx.fillStyle = meta.border
    ctx.fillRect(-bw * 0.5, top, bw, 3); ctx.fillRect(-bw * 0.5, top + bandH - 3, bw, 3)
    ctx.restore()
  }

  _drawCutInAmbientBadge(ctx, W, top, bandH, actor, slot, clock, enter) {
    const tagMap = FD_MONO_PREMONITION_TAGS[actor] || FD_MONO_PREMONITION_TAGS.hitagi
    const [tagText, tagColor] = tagMap[slot] || tagMap.success
    const tagP = fdMonoClamp01((this.cutInAge - 0.35) / 0.35)
    if (tagP > 0.01) {
      ctx.save()
      ctx.globalAlpha = enter * tagP * 0.94; ctx.translate(-W * 0.43, top + bandH - 20)
      const font = `800 11px ${FD_MONO_SERIF}`
      ctx.font = font
      this._drawBoxBadge(ctx, 0, -11, ctx.measureText(tagText).width + 18, 22, {
        bg: 'rgba(8, 7, 11, 0.78)', stroke: tagColor, lw: 1.2, fg: tagColor, font, text: tagText, align: 'left', tx: 9, ty: 1
      })
      ctx.restore()
    }
    if (slot === 'hidden') {
      ctx.save()
      ctx.globalAlpha = enter * 0.90; ctx.translate(W * 0.43 - 44, top + 24)
      this._drawBoxBadge(ctx, -44, -12, 88, 24, {
        bg: 'rgba(12, 9, 20, 0.84)', stroke: `rgba(176, 116, 255, ${0.65 + 0.35 * Math.sin(clock * 2.0)})`, lw: 1.5,
        fg: '#e2c6ff', font: `800 11.5px ${FD_MONO_SERIF}`, text: (globalThis.__dshTavernT?.("fateDiceMonogatari.457f3e29") ?? "作業中"), ty: 1
      })
      ctx.restore()
    }
  }

  _drawImpactPops(ctx, W, H, projectToUV) {
    const tmp = { u: 0, v: 0, visible: false }
    for (const pop of this.impactPops) {
      projectToUV(pop.x, pop.y, pop.z + 18, tmp)
      if (!tmp.visible) continue
      const p = fdMonoClamp01(pop.age / pop.dur)
      const sz = Math.round(26 * pop.scale)
      ctx.save()
      ctx.translate(tmp.u * W, (1 - tmp.v) * H - p * 16)
      ctx.globalAlpha = p < 0.2 ? p / 0.2 : 1 - (p - 0.2) / 0.8
      ctx.rotate(pop.red ? -0.14 : 0.11)
      this._drawBoxBadge(ctx, -sz * 0.55, -sz * 0.55, sz * 1.1, sz * 1.1, {
        bg: pop.red ? '#d91e2a' : '#0b0a0e', stroke: '#f4f1ea', lw: 1.3,
        fg: '#f4f1ea', font: `900 ${Math.round(sz * 0.72)}px ${FD_MONO_SERIF}`, text: pop.kanji, tx: 0, ty: 1
      })
      ctx.restore()
    }
  }

  _drawFinisherSlash(ctx, W, H) {
    const p = fdMonoClamp01(this.slashAge / 1.1)
    const alpha = p < 0.14 ? p / 0.14 : Math.pow(1 - (p - 0.14) / 0.86, 1.5)
    if (alpha <= 0.01) return
    const k = this.slashKind === 'kokorowatari'
    const x0 = k ? W * 0.06 : W * 0.92, y0 = k ? H * 0.86 : H * 0.16, x1 = k ? W * 0.94 : W * 0.08, y1 = k ? H * 0.14 : H * 0.84
    ctx.save(); ctx.globalAlpha = alpha
    for (const [color, lw] of [[k ? '#d91e2a' : '#8e55d6', (k ? 20 : 13) * (1 - p * 0.7)], [k ? '#fff6d6' : '#f4f1ea', (k ? 6 : 4) * (1 - p * 0.5)]]) {
      ctx.strokeStyle = color; ctx.lineWidth = lw
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke()
    }
    ctx.restore()
  }

  _drawDiceLeaderLines(ctx, W, H, dice, tier, settleTime, projectToUV) {
    if (!dice || dice.length === 0 || dice.length > 6) return
    const appear = fdMonoEaseOut((settleTime - 0.16) / 0.24)
    if (appear <= 0.01) return
    const tmp = { u: 0, v: 0, visible: false }
    const accent = tier === 'critical' ? '#f2b63d' : (tier === 'fumble' ? '#d91e2a' : '#f4f1ea')
    ctx.save(); ctx.globalAlpha = appear * 0.92
    for (let i = 0; i < dice.length; i++) {
      const d = dice[i]
      projectToUV(d.x, d.y, d.z + d.radius * 0.6, tmp)
      if (!tmp.visible) continue
      const px = tmp.u * W, py = (1 - tmp.v) * H, dir = px > W * 0.52 ? 1 : -1
      const kx = px + dir * 22, ky = py - 22, ex = kx + dir * 52
      ctx.fillStyle = '#d91e2a'; ctx.fillRect(px - 2.5, py - 2.5, 5, 5)
      ctx.strokeStyle = accent; ctx.lineWidth = 1.15
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(kx, ky); ctx.lineTo(ex, ky); ctx.stroke()
      const faceVal = d.faceValue !== undefined ? d.faceValue : (d.targetFace ? d.targetFace.value : '?')
      const tag = `${String(d.meshKey || 'D').toUpperCase()} // ${faceVal}`
      ctx.font = `700 10px ${FD_MONO_CODE}`
      const tw = ctx.measureText(tag).width + 10, bx = dir > 0 ? ex - tw : ex
      ctx.fillStyle = 'rgba(11, 10, 14, 0.86)'; ctx.fillRect(bx, ky - 16, tw, 15)
      ctx.fillStyle = accent; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
      ctx.fillText(tag, bx + 5, ky - 8.5)
    }
    ctx.restore()
  }

  _drawHiddenCensorSeals(ctx, W, H, dice, clock, projectToUV) {
    const tmp = { u: 0, v: 0, visible: false }
    const pulse = 0.72 + 0.28 * Math.sin(clock * 4.5)
    ctx.save()
    for (let i = 0; i < Math.min(6, dice.length); i++) {
      const d = dice[i]
      projectToUV(d.x, d.y, d.z + d.radius * 0.7, tmp)
      if (!tmp.visible) continue
      ctx.save()
      ctx.translate(tmp.u * W, (1 - tmp.v) * H); ctx.rotate(i % 2 === 0 ? -0.18 : 0.14)
      this._drawBoxBadge(ctx, -38, -12, 76, 24, {
        bg: '#0b0a0e', stroke: `rgba(217, 30, 42, ${pulse})`, lw: 1.8,
        fg: '#d91e2a', font: `900 11px ${FD_MONO_SERIF}`, text: (globalThis.__dshTavernT?.("fateDiceMonogatari.20c48e0f") ?? "検閲済"), tx: 0, ty: 1
      })
      ctx.restore()
    }
    ctx.restore()
  }

  _drawChapterSignature(ctx, W, H, { tier, total, settleTime, compactMode }) {
    const appear = fdMonoEaseOut((settleTime - 0.10) / 0.22)
    if (appear <= 0.01) return
    const lead = this.actor === 'dual' ? 'hitagi' : (this.actor === 'dual2' ? 'hanekawa' : this.actor)
    const meta = FD_MONO_ACTOR_META[lead] || FD_MONO_ACTOR_META.hitagi
    const cardW = compactMode ? 96 : 132, cardH = compactMode ? 46 : 62
    const sx = W - cardW * 0.5 - (compactMode ? 10 : 18)
    const sy = compactMode ? H - cardH * 0.5 - 10 : Math.min(118, H * 0.28)
    const tierLabel = { critical: (globalThis.__dshTavernT?.("common.8d1a9f28") ?? "大成功"), success: (globalThis.__dshTavernT?.("fateDiceMonogatari.d498662a") ?? "成立"), costly: (globalThis.__dshTavernT?.("fateDiceMonogatari.e17bd40f") ?? "代償"), failure: (globalThis.__dshTavernT?.("fateDiceMonogatari.27f34cc3") ?? "不成立"), fumble: (globalThis.__dshTavernT?.("fateDiceMonogatari.aee293ca") ?? "大失敗"), normal: (globalThis.__dshTavernT?.("fateDiceMonogatari.c02292dd") ?? "確定") }[tier] || (globalThis.__dshTavernT?.("fateDiceMonogatari.d498662a") ?? "成立")

    ctx.save()
    ctx.translate(sx, sy + (1 - appear) * 8); ctx.globalAlpha = appear
    ctx.fillStyle = 'rgba(11, 10, 14, 0.94)'; ctx.fillRect(-cardW * 0.5, -cardH * 0.5, cardW, cardH)
    ctx.strokeStyle = tier === 'fumble' ? '#d91e2a' : 'rgba(244, 241, 234, 0.72)'; ctx.lineWidth = 1.4
    ctx.strokeRect(-cardW * 0.5, -cardH * 0.5, cardW, cardH)
    ctx.fillStyle = meta.border; ctx.fillRect(-cardW * 0.5, -cardH * 0.5, 6, cardH)

    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
    ctx.fillStyle = meta.label; ctx.font = `700 ${compactMode ? 8 : 9}px ${FD_MONO_CODE}`
    ctx.fillText((globalThis.__dshTavernT ? globalThis.__dshTavernT("fateDiceMonogatari.666fa7b5", { p0: String(this.episodeNo).padStart(2, '0'), p1: meta.code }) : (`第${String(this.episodeNo).padStart(2, '0')}話 // ${meta.code}`)), -cardW * 0.5 + 14, -cardH * 0.24)
    ctx.fillStyle = tier === 'fumble' ? '#ff4252' : '#f4f1ea'; ctx.font = `900 ${compactMode ? 14 : 18}px ${FD_MONO_SERIF}`
    ctx.fillText(tierLabel, -cardW * 0.5 + 14, compactMode ? 5 : 4)
    ctx.textAlign = 'right'; ctx.fillStyle = meta.border; ctx.font = `900 ${compactMode ? 15 : 21}px ${FD_MONO_SERIF}`
    ctx.fillText(String(total), cardW * 0.5 - 10, compactMode ? 5 : 6)

    if (lead === 'hitagi' && this.stapleAge < 90) {
      ctx.strokeStyle = '#e8ecf2'; ctx.lineWidth = 2.4; ctx.beginPath()
      ctx.moveTo(-cardW * 0.5 - 4, -cardH * 0.5 + 10); ctx.lineTo(-cardW * 0.5 + 12, -cardH * 0.5 - 4)
      ctx.moveTo(cardW * 0.5 - 12, cardH * 0.5 + 4); ctx.lineTo(cardW * 0.5 + 4, cardH * 0.5 - 10)
      ctx.stroke()
    }
    ctx.restore()
  }
}
