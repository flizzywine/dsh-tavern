// 画风 for pictures Tavern asks for: the asset pictures, 自动素材 (人物, 背景) and the card's CG (getCardContext imageStyle).
// The chains are resolveGenStyle's (dsh-asset-library gen-style.js); this side reads their links: for a pack window, the pack
// and the card it belongs to (only a card's 自动素材 pack follows its card); for a card's own pictures, 我的画风 (stored here,
// on this machine, per card id), the card, its bound packs in order and its 自动素材 pack; and the image plugin's current
// choice. It registers the styles a card or a pack carries into the plugin, read-only (随卡 / 随包), before one is named.
import {resolveGenStyle, readGenStyle, validatePlayerStyle, GEN_STYLE_USES, PLAYER_STYLE_USES, NO_STYLE, FOLLOW_PLUGIN, PACK_BACKGROUND_STYLE} from '../../packages/dsh-asset-library/lib/asset-packs/gen-style.js'

// The image plugin's use for a 画风 use (its 'scene' is a CG, a prop, UI art).
export const pluginStyleUse = use => use === 'cg' ? 'scene' : use
export const genStyleUse = pluginUse => pluginUse === 'scene' ? 'cg' : pluginUse
const ORIGIN_LABEL = {card:'随卡', pack:'随包'}
// The image plugin's preset for backgrounds (prompt-presets.js 场景美术).
export const SCENE_ART_STYLE = 'scene-art'
// 我的画风: {cards: {[cardId]: {cg?, background?, figure?}}}, a preset id per kind; the style's text stays in the image plugin.
const PLAYER_STYLES = 'asset-generation/player-styles.json'
const fail = (code, message) => { throw Object.assign(new Error(message), {code}) }

// readCardStyle({cardPath} | {cardId}) → {id, path, name, genStyle, styles, boundPackIds} | null.
// store: the host's profile data (readJson / updateJson); 我的画风 lives there.
export function createAssetGenStyle({imageProvider, getLibrary, readCardStyle, store = null}) {
  const carried = new Map()
  let owner = null
  const presets = () => imageProvider()?.presets?.() ?? []
  // A card's or a pack's own styles, registered once per definition into the current image plugin (again when it changes).
  function register(styles, origin) {
    const source = imageProvider()
    if (!styles?.length || typeof source?.registerPreset !== 'function') return
    if (owner !== source) { for (const row of carried.values()) row.undo?.(); carried.clear(); owner = source }
    for (const style of styles) {
      const json = JSON.stringify(style), known = carried.get(style.id)
      if (known?.json === json) continue
      known?.undo?.()
      carried.delete(style.id)
      try { carried.set(style.id, {json, origin, name:style.name, undo:source.registerPreset({...style, source:ORIGIN_LABEL[origin]})}) }
      catch (error) { throw Object.assign(new Error('画风「' + style.name + '」登记不进配图插件：' + error.message), {code:'INVALID_ARGUMENT'}) }
    }
  }
  // The plugin's own choice: its selected preset when that paints a style; a template that adds none is no style.
  const pluginChoice = () => presets().find(row => row.active && row.addsStyle)?.id ?? null
  const known = id => carried.has(id) || presets().some(row => row.id === id)
  // 背景 that no layer above names falls back to the image plugin's 场景美术 (主人 12-17), not to its current choice, which
  // paints characters; a plugin without it keeps its own choice.
  const pluginFor = use => use === 'background' && presets().some(row => row.id === SCENE_ART_STYLE && row.addsStyle) ? SCENE_ART_STYLE : pluginChoice()
  function nameOf(id) {
    if (id === NO_STYLE) return '无画风'
    if (id === PACK_BACKGROUND_STYLE) return '本包自定画法'
    return carried.get(id)?.name ?? presets().find(row => row.id === id)?.name ?? id
  }
  // Only the kinds (a card's entry holds nothing else); none is null.
  const kindsOf = value => Object.fromEntries(PLAYER_STYLE_USES.filter(use => typeof value?.[use] === 'string').map(use => [use, value[use]]))
  const readPlayer = async cardId => {
    const kinds = cardId && store ? kindsOf((await store.readJson(PLAYER_STYLES))?.cards?.[cardId]) : {}
    return Object.keys(kinds).length ? kinds : null
  }
  // The links of one chain: a pack snapshot (its card when it is a card's 自动素材 pack), or a card: 我的画风, its bound packs
  // (in the card's order) and its 自动素材 pack last. A bound pack this machine does not have is no link.
  async function links({pack = null, cardPath} = {}) {
    let card = null, packs = [], player = null
    if (pack?.automatic && pack.automaticCardId) card = await readCardStyle({cardId:pack.automaticCardId})
    else if (!pack && cardPath) {
      card = await readCardStyle({cardPath})
      const library = getLibrary()
      if (card && library) {
        const automatic = await library.cardAutomaticPack({path:cardPath, create:false})
        const ids = (card.boundPackIds || []).filter(id => id !== automatic?.packId)
        if (automatic) ids.push(automatic.packId)
        packs = (await Promise.all(ids.map(packId => library.getPackSnapshot({packId}).catch(() => null)))).filter(Boolean)
      }
      player = await readPlayer(card?.id)
    }
    register(card?.styles, 'card')
    register(pack?.manifest.styles, 'pack')
    for (const row of packs) register(row.manifest.styles, 'pack')
    return {pack, card, packs, player}
  }
  // A chosen preset the plugin no longer has (deleted there) does not apply; the menu says so.
  const missingKinds = player => PLAYER_STYLE_USES.filter(use => player?.[use] && !known(player[use]))
  const applied = player => {
    const kinds = Object.fromEntries(Object.entries(player || {}).filter(([use, id]) => known(id)))
    return Object.keys(kinds).length ? kinds : null
  }
  function resolve({pack, card, packs = [], player = null}, use, request) {
    const value = resolveGenStyle({use, request, card:card?.genStyle, plugin:pluginFor(use), player:applied(player),
      pack:pack ? {genStyle:pack.manifest.genStyle, backgroundStyle:pack.manifest.backgroundStyle, automatic:!!pack.automatic} : null,
      packs:packs.map(row => ({id:row.manifest.id, genStyle:row.manifest.genStyle, backgroundStyle:row.manifest.backgroundStyle, automatic:!!row.automatic}))})
    const background = value.id === PACK_BACKGROUND_STYLE
    // The pack that said it: one of the card's packs, or (its own background style) the window's pack.
    const source = value.packId ? packs.find(row => row.manifest.id === value.packId) : background ? pack : null
    return {...value, name:background && value.packId ? source.manifest.name + '的背景画法' : nameOf(value.id),
      ...(value.packId ? {packName:source.manifest.name, automatic:!!source.automatic} : {}),
      ...(background ? {backgroundStyle:source.manifest.backgroundStyle} : {})}
  }
  // The 画风 menu: what each place may choose, grouped by where a style comes from, and what each use resolves to now.
  function menu(chain) {
    const {pack, card, player = null} = chain
    const own = new Set(carried.keys()), styles = presets().filter(row => row.addsStyle)
    const group = (list, origin) => (list || []).map(style => ({id:style.id, name:style.name, origin}))
    const plugin = pluginChoice()
    const resolved = Object.fromEntries(GEN_STYLE_USES.map(use => [use, resolve(chain, use)]))
    return {
      plugin:{id:plugin, name:plugin ? nameOf(plugin) : '无画风'},
      card:card ? {name:card.name, path:card.path, value:readGenStyle(card.genStyle), styles:group(card.styles, 'card')} : null,
      pack:pack ? {packId:pack.manifest.id, automatic:!!pack.automatic, value:readGenStyle(pack.manifest.genStyle), backgroundStyle:!!pack.manifest.backgroundStyle, styles:group(pack.manifest.styles, 'pack')} : null,
      options:styles.filter(row => !own.has(row.id)).map(row => ({id:row.id, name:row.name, origin:'plugin', ...(row.status === 'experimental' ? {experimental:true} : {})})),
      resolved,
      // the same uses without the pack's own layer: what 「跟随角色卡」/「跟随配图插件」 lead to (the menus' grey text)
      follow:{card:card ? Object.fromEntries(GEN_STYLE_USES.map(use => [use, resolve({pack:null, card}, use)])) : null, plugin:{id:plugin ?? NO_STYLE, name:plugin ? nameOf(plugin) : '无画风'}},
      // a card's own pictures: 我的画风 per kind ({cg?, background?, figure?}: {style, name, missing?}), and what each of its
      // kinds paints in without it (「卡片内置」)
      ...(!pack && card ? {
        player:Object.fromEntries(PLAYER_STYLE_USES.filter(use => player?.[use]).map(use => [use,
          {style:player[use], name:nameOf(player[use]), ...(missingKinds(player).includes(use) ? {missing:true} : {})}])),
        builtin:Object.fromEntries(GEN_STYLE_USES.map(use => [use, resolve({...chain, player:null}, use)])),
      } : {}),
    }
  }
  // 我的画风 of a card: for one kind (use: cg | background | figure) a preset of the image plugin, or null for 卡片内置;
  // without a use, style null puts every kind back to 卡片内置. → the card's new menu.
  async function setPlayerStyle({cardPath, use, style}) {
    if (use !== undefined && !PLAYER_STYLE_USES.includes(use)) fail('INVALID_ARGUMENT', '未知的图类')
    if (use === undefined && style !== null) fail('INVALID_ARGUMENT', '选画风要说明是哪一种图')
    if (!store) fail('ASSET_UNAVAILABLE', '本机数据不可用')
    const card = cardPath ? await readCardStyle({cardPath}) : null
    if (!card?.id) fail('NOT_FOUND', '找不到这张卡片')
    if (style !== null) {
      await links({cardPath})
      if (!known(style)) fail('INVALID_ARGUMENT', '配图插件里没有这个画风')
    }
    await store.updateJson(PLAYER_STYLES, current => {
      const cards = {...current?.cards}
      const next = use === undefined ? {} : {...kindsOf(cards[card.id]), [use]:style}
      if (style === null) delete next[use]
      if (!Object.keys(next).length) delete cards[card.id]
      else { validatePlayerStyle(next); cards[card.id] = next }
      return {cards}
    })
    return menu(await links({cardPath}))
  }
  return {
    links, resolve, menu, pluginChoice, nameOf, setPlayerStyle,
    // The card's CG style for the image plugin's pictures of this card (getCardContext imageStyle): 我的画风, the card, or one
    // of its packs; null when the chain ends at the plugin, whose own choice then applies.
    async cardImageStyle(cardPath) {
      if (!cardPath || !imageProvider()) return null
      const styled = resolve(await links({cardPath}), 'cg')
      return styled.from === 'plugin' || styled.id === PACK_BACKGROUND_STYLE ? null : {id:styled.id, name:styled.name, from:styled.from}
    },
  }
}
export {FOLLOW_PLUGIN, NO_STYLE, PACK_BACKGROUND_STYLE, PLAYER_STYLE_USES}
