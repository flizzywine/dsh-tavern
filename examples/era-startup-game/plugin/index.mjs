import { AsyncLocalStorage } from 'node:async_hooks'

export const name = 'era-startup-1980'
export const inject = ['tavern']

// ============================================================================
// 1. 世界静态目录（5 大年代、历史大事件轴、行业赛道、股市、商业阶段）
// ============================================================================

const ERAS = [
  {
    id: '80s', label: '80年代', startYear: 1980, endYear: 1989,
    vibe: '改革开放初期，价格双轨制与特区热潮并存。财富具象：报纸包着十元大钞、金利来领带、算盘与公文包、国营厂门口的批条。',
    capitalA: '港台客商', capitalB: '民间个体大户', capitalC: '地方信用社与国企联营',
  },
  {
    id: '90s', label: '90年代', startYear: 1990, endYear: 1999,
    vibe: '下海经商与南巡浪潮，股市开市、房改启动。财富具象：1390 大哥大、传真机热敏纸、酒楼包间里的 XO 洋酒、桑塔纳轿车。',
    capitalA: '早期外资财团', capitalB: '下海实业老板', capitalC: '国有四大行授信',
  },
  {
    id: '00s', label: '00年代', startYear: 2000, endYear: 2009,
    vibe: '入世红利、地产起飞、PC 互联网爆发。财富具象：定制西装、高尔夫球场千万订单、诺基亚键盘、早期美元基金路演。',
    capitalA: '海外美元基金', capitalB: '温州民间资本', capitalC: '地方产业引导基金',
  },
  {
    id: '10s', label: '10年代', startYear: 2010, endYear: 2019,
    vibe: '移动互联网与双创狂潮，烧钱补贴与独角兽频出。财富具象：创业大街咖啡馆里的 MacBook、云端协作文档、顶级 VC 合伙人。',
    capitalA: '国际顶级 VC', capitalB: '互联网战投基金', capitalC: '国家大基金与银行授信',
  },
  {
    id: '20s', label: '20年代', startYear: 2020, endYear: 2030,
    vibe: '硬科技、新能源与 AI 算力革命，资本趋于理性。财富具象：恒温机房里轰鸣的算力集群、专精特新授信、中东主权基金入账提醒。',
    capitalA: '中东主权基金', capitalB: '硬科技产业链主', capitalC: '国家级硬科技大基金',
  },
]

const HISTORICAL_EVENTS = [
  { id: 'ev_1988', year: 1988, q: 2, title: '1988 价格闯关与抢购潮', macroDelta: -12, stockShock: -0.06, summary: '物价放开引发通胀与抢购风潮，现金贬值加快，紧俏轻工实物大幅涨价。', paper: '《时代商报》头版：多地百货商店出现抢购潮，物价闯关考验民企现金流。' },
  { id: 'ev_1989', year: 1989, q: 3, title: '1989 治理整顿与银根收紧', macroDelta: -15, stockShock: -0.08, summary: '银行信贷大幅收紧，高负债企业面临三角债与资金链断档风险。', paper: '《红头文件》：全面开展经济治理整顿，严控非必要基建与信贷规模。' },
  { id: 'ev_1990', year: 1990, q: 4, title: '1990 上海证券交易所鸣锣开市', macroDelta: +10, stockShock: +0.18, summary: 'A 股正式开市，老八股引发全城认购狂潮，资本市场时代开启！', paper: '《时代商报》号外：上海证券交易所正式开业，A 股市场全面解锁。' },
  { id: 'ev_1992', year: 1992, q: 1, title: '1992 南巡讲话与下海狂潮', macroDelta: +22, stockShock: +0.25, summary: '改革春风吹遍全国，体制内大批精英辞职下海，实业与地产迎来黄金窗口。', paper: '《时代商报》社论：发展才是硬道理，全国掀起新一轮创业下海热潮。' },
  { id: 'ev_1994', year: 1994, q: 1, title: '1994 分税制改革与汇率并轨', macroDelta: +6, stockShock: -0.04, summary: '财税规范化，出口外贸迎来汇率红利，粗放经营的作坊开始被淘汰。', paper: '《红头文件》：新税制与汇率并轨正式实施，外向型制造企业迎重大利好。' },
  { id: 'ev_1997', year: 1997, q: 3, title: '1997 亚洲金融风暴', macroDelta: -18, stockShock: -0.22, summary: '泰铢崩盘席卷亚洲，港股暴跌，外贸订单锐减，现金为王。', paper: '《时代商报》急讯：亚洲金融风暴冲击港股，外向型企业需严防坏账。' },
  { id: 'ev_1998', year: 1998, q: 3, title: '1998 福利分房终结与房改启动', macroDelta: +14, stockShock: +0.10, summary: '商品房时代正式来临，建材、家电与房地产产业链迎来二十年超级周期。', paper: '《红头文件》：停止住房实物分配，全面推行住房分配货币化改革。' },
  { id: 'ev_2001', year: 2001, q: 4, title: '2001 中国正式加入 WTO', macroDelta: +24, stockShock: +0.14, summary: '世界工厂大幕拉开，外贸、制造业与互联网迎来爆发式增长。', paper: '《时代商报》特刊：入世签字落槌！中国企业正式迈入全球大市场。' },
  { id: 'ev_2003', year: 2003, q: 2, title: '2003 非典冲击与线上契机', macroDelta: -14, stockShock: -0.10, summary: '线下门店与餐饮受创，但远程通讯、电商与网游意外迎来爆发前夜。', paper: '《时代商报》：线下客流骤降，线上交易与远程办公需求逆势上扬。' },
  { id: 'ev_2008', year: 2008, q: 3, title: '2008 全球金融危机爆发', macroDelta: -22, stockShock: -0.32, summary: '雷曼倒闭引发全球流动性冰封，外贸与高杠杆企业命悬一线。', paper: '《时代商报》头版：华尔街风暴席卷全球，欧美股市与 A 股双双深跌。' },
  { id: 'ev_2009', year: 2009, q: 1, title: '2009 四万亿经济刺激计划', macroDelta: +25, stockShock: +0.28, summary: '天量信贷与基建投资落地，地产、基建与股市强势反弹。', paper: '《红头文件》：扩大内需十项措施落地，基建与制造业信贷全面放宽。' },
  { id: 'ev_2014', year: 2014, q: 3, title: '2014 双创热潮与移动互联网大战', macroDelta: +18, stockShock: +0.16, summary: '大众创业万众创新启动，O2O、外卖、网约车与风险投资全面井喷。', paper: '《时代商报》：中关村创业大街彻夜灯火，移动互联网独角兽竞速开启。' },
  { id: 'ev_2015', year: 2015, q: 2, title: '2015 A 股杠杆牛与剧烈股灾', macroDelta: -10, stockShock: -0.28, summary: '配资清理引发千股跌停，杠杆资金瞬间灰飞烟灭。', paper: '《时代商报》快讯：场外配资全面清理，A 股经历罕见剧烈震荡。' },
  { id: 'ev_2018', year: 2018, q: 2, title: '2018 贸易摩擦与 P2P 爆雷潮', macroDelta: -16, stockShock: -0.18, summary: '芯片卡脖子警钟敲响，民间金融风险出清，硬科技国产替代成新共识。', paper: '《时代商报》：外部关税阴影叠加金融去杠杆，自主可控赛道受关注。' },
  { id: 'ev_2019', year: 2019, q: 3, title: '2019 科创板鸣锣开市', macroDelta: +10, stockShock: +0.15, summary: '硬科技企业迎来专属资本通道，科创板正式开放交易。', paper: '《时代商报》号外：科创板正式开市，半导体与硬科技估值重塑。' },
  { id: 'ev_2020', year: 2020, q: 1, title: '2020 全球疫情与美股熔断', macroDelta: -20, stockShock: -0.24, summary: '全球供应链停摆，线上经济、医疗与新能源逆势崛起。', paper: '《时代商报》特稿：全球经济按下暂停键，线上化转型刻不容缓。' },
  { id: 'ev_2022', year: 2022, q: 2, title: '2022 地产深度出清', macroDelta: -12, stockShock: -0.12, summary: '高周转地产模式终结，资金全面转向新能源与高端制造。', paper: '《时代商报》：多家头部房企债务展期，旧地产周期落幕。' },
  { id: 'ev_2023', year: 2023, q: 1, title: '2023 大模型与 AI 算力降临', macroDelta: +22, stockShock: +0.24, summary: '生成式 AI 引爆全球新一轮技术革命，算力集群与 AI 应用成为时代风口。', paper: '《时代商报》头版：大模型浪潮席卷全球，算力即新一代石油！' },
]

const INDUSTRIES = {
  garment: { id: 'garment', name: '外贸服装厂', icon: '🧵', unlockYear: 1980, cost: 20000, baseRevenue: 14000, baseCost: 7500, desc: '80年代起家利器，现金流稳健，入世后迎来外贸红利' },
  electronics: { id: 'electronics', name: '家电与寻呼机厂', icon: '📟', unlockYear: 1988, cost: 60000, baseRevenue: 34000, baseCost: 18000, desc: '88年后热门消费电子，利润丰厚但需防库存积压' },
  realestate: { id: 'realestate', name: '商品房开发公司', icon: '🏗️', unlockYear: 1992, cost: 200000, baseRevenue: 115000, baseCost: 58000, desc: '南巡与房改超级红利，2022年后风险剧增' },
  portal_ec: { id: 'portal_ec', name: '电商与门户网站', icon: '💻', unlockYear: 1999, cost: 180000, baseRevenue: 95000, baseCost: 52000, desc: 'PC 互联网风口，03年后呈指数级增长' },
  mobile_app: { id: 'mobile_app', name: '移动互联网平台', icon: '📱', unlockYear: 2011, cost: 600000, baseRevenue: 320000, baseCost: 175000, desc: '移动互联与双创独角兽赛道，易获顶级 VC 追捧' },
  ai_compute: { id: 'ai_compute', name: 'AI 大模型与算力中心', icon: '🤖', unlockYear: 2020, cost: 2000000, baseRevenue: 1100000, baseCost: 560000, desc: '2020年代终极风口，高投入高估值硬科技赛道' },
}

const MARKETS = {
  hk: { id: 'hk', name: '港股恒生', unlockYear: 1980, basePrice: 28, volatility: 0.14, desc: '外资风向标，最早开放的国际市场' },
  us: { id: 'us', name: '美股纳指', unlockYear: 1980, basePrice: 45, volatility: 0.16, desc: '全球科技股大本营，长牛与泡沫并存' },
  ashare: { id: 'ashare', name: 'A股主板', unlockYear: 1990, basePrice: 16, volatility: 0.22, desc: '1990年上交所开市解锁，高弹性政策市' },
  star: { id: 'star', name: '科创板', unlockYear: 2019, basePrice: 68, volatility: 0.25, desc: '2019年鸣锣开市，硬科技与半导体主阵地' },
}

const STAGES = [
  { index: 0, id: 'peddler', title: '草根起家', badge: '阶段 1/5', netWorthCap: 200000, hint: '积攒第一桶金：创办首家企业，并在商战谈判中站稳脚跟。' },
  { index: 1, id: 'factory', title: '实业厂长', badge: '阶段 2/5', netWorthCap: 1500000, hint: '扩大产能与渠道：总资产突破 50 万，拿下首轮关键融资或银行授信。' },
  { index: 2, id: 'tycoon', title: '区域大亨', badge: '阶段 3/5', netWorthCap: 15000000, hint: '跨赛道布局与资本运作：总资产突破 300 万，化解一次重大商业危机。' },
  { index: 3, id: 'magnate', title: '资本巨鳄', badge: '阶段 4/5', netWorthCap: 100000000, hint: '登陆资本市场：总资产突破 2000 万，成为跨年代商业帝国掌门。' },
  { index: 4, id: 'legend', title: '时代掌舵者', badge: '阶段 5/5', netWorthCap: 9999999999, hint: '站在时代浪潮之巅，书写平行世界的中国商业传奇！' },
]

const MILESTONES = [
  { id: 'ms_first_biz', stageIndex: 0, type: 'auto', title: '创办第一家实体企业', check: (s) => (s.companies || []).length >= 1 },
  { id: 'ms_nw_100k', stageIndex: 0, type: 'auto', title: '净资产达到 10 万元', check: (s) => getNetWorth(s) >= 100000 },
  { id: 'ms_first_deal', stageIndex: 0, type: 'llm', title: '在商战谈判中拿下第一笔关键大单或批条', minStep: 2, hint: '玩家在对话中通过谈判拿下关键订单、渠道或关键人脉支持时汇报' },
  { id: 'ms_nw_500k', stageIndex: 1, type: 'auto', title: '净资产达到 50 万元', check: (s) => getNetWorth(s) >= 500000 },
  { id: 'ms_financing', stageIndex: 1, type: 'auto', title: '完成至少一次融资或银行授信', check: (s) => (s.financingCount || 0) >= 1 },
  { id: 'ms_nw_3m', stageIndex: 2, type: 'auto', title: '净资产达到 300 万元', check: (s) => getNetWorth(s) >= 3000000 },
  { id: 'ms_crisis_pass', stageIndex: 2, type: 'llm', title: '在对话中主导化解一次重大商业/政策危机', minStep: 4, hint: '玩家在剧情中通过公关、谈判或战略调整成功化险为夷时汇报' },
  { id: 'ms_nw_20m', stageIndex: 3, type: 'auto', title: '净资产达到 2000 万元', check: (s) => getNetWorth(s) >= 20000000 },
]

const CATALOG = { eras: ERAS, industries: INDUSTRIES, markets: MARKETS, stages: STAGES, milestones: MILESTONES }

// ============================================================================
// 2. 纯函数计算工具（0 Token 经济/资产/年代引擎）
// ============================================================================

const clamp = (v, min, max) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)))
const toCleanJson = (v) => JSON.parse(JSON.stringify(v))
const getEra = (year) => ERAS.find((e) => year >= e.startYear && year <= e.endYear) || ERAS[ERAS.length - 1]
const getStage = (state) => STAGES[clamp(state.stageIndex ?? 0, 0, STAGES.length - 1)]
const fmtMoney = (n) => {
  const v = Math.round(Number(n) || 0)
  const abs = Math.abs(v)
  const sign = v < 0 ? '-' : ''
  if (abs >= 100000000) return `${sign}${(abs / 100000000).toFixed(2)} 亿`
  if (abs >= 10000) return `${sign}${(abs / 10000).toFixed(1)} 万`
  return `${sign}${abs} 元`
}

function getStockValue(state) {
  let total = 0
  for (const [id, h] of Object.entries(state.holdings || {})) {
    const price = state.marketPrices?.[id]?.price || MARKETS[id]?.basePrice || 10
    total += (h.shares || 0) * price
  }
  return Math.round(total)
}

function getCompanyValue(state) {
  return (state.companies || []).reduce((sum, c) => sum + Math.round(c.valuation || 0), 0)
}

function getNetWorth(state) {
  return Math.round((state.cash || 0) + getStockValue(state) + getCompanyValue(state) - (state.debt || 0))
}

function getStageMilestones(state) {
  return MILESTONES.filter((m) => m.stageIndex === getStage(state).index)
}

function getPendingLlmMilestones(state) {
  return getStageMilestones(state).filter((m) => m.type === 'llm' && !state.completedMilestones?.[m.id])
}

// ============================================================================
// 3. 统一子系统隔离总线（SUBSYSTEMS）
// ============================================================================

const SUBSYSTEMS = [
  // 子系统 1：时代与季度时钟（非当前 4 个年代 0 Token 注入）
  {
    id: 'era-clock',
    injectPrompt(state) {
      const era = getEra(state.year)
      return `- 当前时代：${state.year} 年 Q${state.quarter}（${era.label}）· 宏观景气度 ${state.macroIndex}/100。${era.vibe}`
    },
  },

  // 子系统 2：历史大事件时间轴（平时 0 Token 注入，仅在爆发当季注入）
  {
    id: 'history-events',
    onQuarterAdvance(state, executed) {
      const hit = HISTORICAL_EVENTS.find((ev) => ev.year === state.year && ev.q === state.quarter && !state.triggeredEvents?.[ev.id])
      if (!hit) {
        state.activeEvent = null
        return
      }
      state.triggeredEvents = { ...(state.triggeredEvents || {}), [hit.id]: true }
      state.activeEvent = { id: hit.id, title: hit.title, summary: hit.summary }
      state.macroIndex = clamp((state.macroIndex ?? 55) + hit.macroDelta, 15, 95)
      state.papers = [{ id: hit.id, time: `${state.year} Q${state.quarter}`, headline: hit.paper, summary: hit.summary }, ...(state.papers || [])].slice(0, 12)
      executed.push(`📰 历史大事件爆发：【${hit.title}】${hit.summary}`)
      // 冲击所有已开市股票
      for (const [mId, mInfo] of Object.entries(state.marketPrices || {})) {
        if (state.year >= (MARKETS[mId]?.unlockYear || 1980)) {
          const nextPrice = Math.max(2, Number((mInfo.price * (1 + hit.stockShock)).toFixed(2)))
          state.marketPrices[mId] = { ...mInfo, price: nextPrice, changePct: Number((hit.stockShock * 100).toFixed(1)) }
        }
      }
    },
    injectPrompt(state) {
      if (!state.activeEvent) return ''
      return `- 📰 本季历史大事件：【${state.activeEvent.title}】${state.activeEvent.summary}（请将其自然融入角色谈资、新闻背景或商业机会中，切勿说教科普）。`
    },
  },

  // 子系统 3：企业经营、季报与危机引擎（纯程序 0 Token 算财报）
  {
    id: 'enterprise',
    onQuarterAdvance(state, executed) {
      const macroFactor = 0.65 + ((state.macroIndex ?? 55) / 100) * 0.75
      let totalProfit = 0
      for (const comp of (state.companies || [])) {
        const def = INDUSTRIES[comp.industryId]
        if (!def) continue
        const levelMul = 1 + ((comp.level || 1) - 1) * 0.55
        const rev = Math.round(def.baseRevenue * levelMul * macroFactor * (0.9 + Math.random() * 0.25))
        const cost = Math.round(def.baseCost * levelMul * (0.95 + Math.random() * 0.12))
        const profit = rev - cost
        comp.lastRevenue = rev
        comp.lastProfit = profit
        comp.valuation = Math.max(Math.round(def.cost * 0.6), Math.round(comp.valuation + profit * 2.2))
        totalProfit += profit
      }
      const interest = Math.round((state.debt || 0) * 0.03)
      const netCashflow = totalProfit - interest
      if ((state.companies || []).length || interest > 0) {
        state.cash = Math.round((state.cash || 0) + netCashflow)
        executed.push(`📊 ${state.year} Q${state.quarter} 季报：企业净利 ${fmtMoney(totalProfit)}${interest ? `，利息 -${fmtMoney(interest)}` : ''}，现金流 ${netCashflow >= 0 ? '+' : ''}${fmtMoney(netCashflow)}`)
      }
      // 危机推进或触发
      if (state.activeCrisis) {
        state.activeCrisis.turnsLeft -= 1
        if (state.activeCrisis.turnsLeft <= 0) {
          const penalty = Math.max(15000, Math.round(Math.abs(state.cash) * 0.25))
          state.cash -= penalty
          executed.push(`💥 危机暴雷：「${state.activeCrisis.title}」未能及时化解，损失 ${fmtMoney(penalty)}！`)
          state.activeCrisis = null
        }
      } else if (state.cash < 0 || ((state.debt || 0) > Math.max(80000, getNetWorth(state) * 0.8))) {
        state.activeCrisis = { id: `cr-${state.year}-${state.quarter}`, title: '现金流紧张与债主上门催款', turnsLeft: 2, costToFix: Math.max(25000, Math.round(Math.abs(state.cash) + 20000)) }
        executed.push(`⚠️ 爆发经营危机：「${state.activeCrisis.title}」（限 2 季内化解）`)
      }
    },
    injectPrompt(state) {
      const comps = (state.companies || []).map((c) => `${c.name}(Lv.${c.level}，估值${fmtMoney(c.valuation)})`).join('、')
      const crisisLine = state.activeCrisis ? `；⚠️ 当前危机：「${state.activeCrisis.title}」（剩余 ${state.activeCrisis.turnsLeft} 季）` : ''
      return `- 商业状态：主角「${state.protagonistName}」，现金 ${fmtMoney(state.cash)}，负债 ${fmtMoney(state.debt)}，净资产 ${fmtMoney(getNetWorth(state))}；名下企业：${comps || '暂无（个体起步）'}${crisisLine}。`
    },
  },

  // 子系统 4：四大股市纯程序行情模拟（未开市自动锁定，0 Token 算涨跌）
  {
    id: 'stock-market',
    onQuarterAdvance(state) {
      const macroBias = ((state.macroIndex ?? 55) - 50) / 350
      for (const [id, def] of Object.entries(MARKETS)) {
        if (state.year < def.unlockYear) continue
        const cur = state.marketPrices?.[id] || { price: def.basePrice, changePct: 0 }
        const rnd = (Math.random() * 2 - 1) * def.volatility + macroBias
        const nextPrice = Math.max(2, Number((cur.price * (1 + rnd)).toFixed(2)))
        state.marketPrices[id] = { price: nextPrice, changePct: Number((rnd * 100).toFixed(1)) }
      }
    },
  },

  // 子系统 5：商业帝国阶段与软里程碑汇报（未达门槛 0 Token 注入）
  {
    id: 'stage-empire',
    injectPrompt(state) {
      const st = getStage(state)
      const readyLlm = getPendingLlmMilestones(state).filter((m) => (state.step || 0) >= (m.minStep || 0))
      const llmHint = readyLlm.length
        ? `；可触发里程碑：${readyLlm.map((m) => `「${m.title}」(id="${m.id}")`).join('、')}（仅当玩家在对话中真实达成时调 use_scene_tool({ tool: "complete_milestone", params: { milestoneId, summary } })）`
        : ''
      return `- 商业阶段：【${st.badge} · ${st.title}】${st.hint}${llmHint}`
    },
    getTools(state) {
      const readyLlm = getPendingLlmMilestones(state).filter((m) => (state.step || 0) >= (m.minStep || 0))
      if (!readyLlm.length) return []
      return [{
        name: 'complete_milestone',
        signature: `complete_milestone({ milestoneId: ${readyLlm.map((m) => `"${m.id}"`).join('|')}, summary: string })`,
        desc: '当玩家在商战对话中真实达成阶段里程碑时向程序汇报',
        execute(params, next, executed, rejected) {
          const id = String(params?.milestoneId || '').trim()
          const def = readyLlm.find((m) => m.id === id)
          if (!def) { rejected.push(`当前没有待汇报的里程碑「${id}」`); return }
          next.completedMilestones[def.id] = { year: next.year, q: next.quarter, summary: String(params?.summary || def.title).slice(0, 60) }
          executed.push(`🏆 达成商业里程碑：「${def.title}」`)
        },
      }]
    },
  },
]

const getActiveDynamicTools = (state) => SUBSYSTEMS.flatMap((s) => s.getTools?.(state) || [])

function buildPromptDiff(state) {
  const prev = state.injectedSnapshots || {}
  const nextSnapshots = {}
  const blocks = []
  for (const s of SUBSYSTEMS) {
    const curText = String(s.injectPrompt?.(state) || '').trim()
    let sig = curText
    if (s.id === 'era-clock') sig = `${getEra(state.year).id}|${state.year}`
    if (s.id === 'enterprise') sig = `${(state.companies || []).length}|${state.activeCrisis?.id || ''}|${Math.floor((state.cash || 0) / 50000)}`
    nextSnapshots[s.id] = curText ? sig : ''
    if (curText && sig !== prev[s.id]) blocks.push(`[挂载 · ${s.id}]\n${curText}`)
  }
  const toolsBlock = getActiveDynamicTools(state).map((t) => `- ${t.signature}：${t.desc}`).join('\n')
  nextSnapshots.tools = toolsBlock
  if (toolsBlock && toolsBlock !== prev.tools) blocks.push(`[挂载 · 临时工具（通过 use_scene_tool 调用）]\n${toolsBlock}`)
  return { blocks, nextSnapshots }
}

// ============================================================================
// 4. 状态初始化、季度推进、融资提案与动作分发
// ============================================================================

function createInitialState() {
  const marketPrices = Object.fromEntries(Object.entries(MARKETS).map(([k, v]) => [k, { price: v.basePrice, changePct: 0 }]))
  return {
    step: 0,
    protagonistName: '陆远',
    year: 1988,
    quarter: 1,
    macroIndex: 58,
    cash: 35000,
    debt: 0,
    financingCount: 0,
    stageIndex: 0,
    companies: [],
    holdings: {},
    marketPrices,
    activeEvent: null,
    triggeredEvents: {},
    activeCrisis: null,
    activeFinancing: null,
    contacts: [
      { id: 'c-1', name: '赵建国', role: '国营纺织厂采购科长', affinity: 35, note: '手握紧俏面料批条，爱在老酒楼喝二锅头' },
      { id: 'c-2', name: '陈阿明', role: '深圳蛇口港商代表', affinity: 25, note: '手里有香港外贸订单，看重交货信誉' },
    ],
    papers: [
      { id: 'p-init', time: '1988 Q1', headline: '《时代商报》：沿海开放区商品经济活跃，个体与乡镇企业迎来新机遇', summary: '1988年春，手握三万五千元启动资金，是下海实业还是静观其变？' },
    ],
    completedMilestones: {},
    pendingForAgent: [],
    injectedSnapshots: {},
    choices: [],
    lastChoiceStep: -1,
    history: [{
      id: 'init', step: 0, kind: 'chat', playerText: '',
      narration: '1988 年初春，羊城老街的骑楼下飘着早茶和煤炉混杂的气味。你（陆远）把装有三万五千元存款折的旧皮包往桌上一放，隔壁国营厂的赵科长正端着搪瓷缸子打量你：“小陆，今年风声可紧，你是真打算自己拉摊子干，还是先倒腾几批紧俏货试试水？”',
      executed: [], rejected: [], usedAi: false,
    }],
  }
}

function advanceQuarter(next, executed) {
  next.quarter += 1
  if (next.quarter > 4) {
    next.quarter = 1
    next.year += 1
  }
  const era = getEra(next.year)
  executed.push(`📅 时间推进至 ${next.year} 年 Q${next.quarter}（${era.label}）`)
  for (const s of SUBSYSTEMS) s.onQuarterAdvance?.(next, executed)
}

function evaluateMilestones(next, executed) {
  let progressed = true
  while (progressed) {
    progressed = false
    const ms = getStageMilestones(next)
    if (!ms.length) break
    for (const m of ms) {
      if (m.type === 'auto' && !next.completedMilestones[m.id] && m.check(next)) {
        next.completedMilestones[m.id] = { year: next.year, q: next.quarter }
        executed.push(`🎯 自动达成里程碑：「${m.title}」`)
      }
    }
    if (ms.every((m) => Boolean(next.completedMilestones[m.id])) && next.stageIndex < STAGES.length - 1) {
      next.stageIndex += 1
      const st = getStage(next)
      executed.push(`✨ 帝国跃迁：晋升【${st.badge} · ${st.title}】！${st.hint}`)
      progressed = true
    }
  }
}

function buildFinancingProposal(state) {
  const era = getEra(state.year)
  const base = Math.max(50000, Math.round(getNetWorth(state) * 0.6))
  return {
    eraLabel: era.label,
    options: [
      { id: 'A', name: era.capitalA, cash: Math.round(base * 1.4), debt: 0, equityNote: '出让 22% 股权，附带海外渠道', tag: '高资金·让股' },
      { id: 'B', name: era.capitalB, cash: Math.round(base * 0.9), debt: Math.round(base * 0.3), equityNote: '出让 10% 股权 + 短期过桥借款', tag: '灵活·中杠杆' },
      { id: 'C', name: era.capitalC, cash: Math.round(base * 1.0), debt: Math.round(base * 1.0), equityNote: '不稀释股权，季息 3% 政策授信', tag: '保控制权·负债' },
    ],
  }
}

function dispatchAction(prevState, action, target, params = {}) {
  const next = structuredClone(prevState)
  const executed = [], rejected = []
  const act = String(action || '').trim()

  if (act === 'next_quarter') {
    advanceQuarter(next, executed)
    evaluateMilestones(next, executed)
    return { state: next, executed, rejected }
  }

  if (act === 'found_company') {
    const def = INDUSTRIES[target]
    if (!def) { rejected.push('未知行业赛道'); return { state: next, executed, rejected } }
    if (next.year < def.unlockYear) { rejected.push(`「${def.name}」需等到 ${def.unlockYear} 年后才出现商业窗口`); return { state: next, executed, rejected } }
    if (next.cash < def.cost) { rejected.push(`现金不足（创办需 ${fmtMoney(def.cost)}，当前 ${fmtMoney(next.cash)}）`); return { state: next, executed, rejected } }
    next.cash -= def.cost
    const compName = String(params.name || `${next.protagonistName}记${def.name}`).slice(0, 20)
    next.companies = [...(next.companies || []), { id: `co-${Date.now() % 100000}`, industryId: def.id, name: compName, level: 1, valuation: Math.round(def.cost * 1.2), lastRevenue: 0, lastProfit: 0 }]
    executed.push(`🏭 创办「${compName}」（投入 ${fmtMoney(def.cost)}）`)
    evaluateMilestones(next, executed)
    return { state: next, executed, rejected }
  }

  if (act === 'upgrade_company') {
    const comp = (next.companies || []).find((c) => c.id === target)
    if (!comp) { rejected.push('找不到对应企业'); return { state: next, executed, rejected } }
    const def = INDUSTRIES[comp.industryId]
    const cost = Math.round((def?.cost || 50000) * (comp.level || 1) * 0.85)
    if (next.cash < cost) { rejected.push(`现金不足（扩产升级需 ${fmtMoney(cost)}）`); return { state: next, executed, rejected } }
    next.cash -= cost
    comp.level = (comp.level || 1) + 1
    comp.valuation = Math.round(comp.valuation + cost * 1.45)
    executed.push(`📈 「${comp.name}」扩产升级至 Lv.${comp.level}（投入 ${fmtMoney(cost)}）`)
    evaluateMilestones(next, executed)
    return { state: next, executed, rejected }
  }

  if (act === 'open_financing') {
    next.activeFinancing = buildFinancingProposal(next)
    executed.push(`💼 发起 ${next.activeFinancing.eraLabel} 融资路演，收到三方资本报价`)
    return { state: next, executed, rejected }
  }

  if (act === 'accept_financing') {
    const prop = next.activeFinancing
    const opt = prop?.options?.find((o) => o.id === target)
    if (!opt) { rejected.push('当前没有对应的融资方案'); return { state: next, executed, rejected } }
    next.cash += opt.cash
    next.debt = (next.debt || 0) + opt.debt
    next.financingCount = (next.financingCount || 0) + 1
    next.activeFinancing = null
    executed.push(`🤝 签约「${opt.name}」融资：到账 ${fmtMoney(opt.cash)}${opt.debt ? `（新增负债 ${fmtMoney(opt.debt)}）` : ''}`)
    evaluateMilestones(next, executed)
    return { state: next, executed, rejected }
  }

  if (act === 'repay_debt') {
    if ((next.debt || 0) <= 0) { rejected.push('当前无负债'); return { state: next, executed, rejected } }
    const pay = Math.min(next.debt, Math.max(0, Math.round(Number(params.amount) || next.cash * 0.5)))
    if (pay <= 0 || next.cash < pay) { rejected.push('现金不足以还债'); return { state: next, executed, rejected } }
    next.cash -= pay
    next.debt -= pay
    executed.push(`💳 偿还负债 ${fmtMoney(pay)}（剩余负债 ${fmtMoney(next.debt)}）`)
    return { state: next, executed, rejected }
  }

  if (act === 'resolve_crisis') {
    if (!next.activeCrisis) { rejected.push('当前没有待化解危机'); return { state: next, executed, rejected } }
    const cost = next.activeCrisis.costToFix || 25000
    if (next.cash < cost) { rejected.push(`现金不足（应急公关/垫资需 ${fmtMoney(cost)}）`); return { state: next, executed, rejected } }
    next.cash -= cost
    const title = next.activeCrisis.title
    next.activeCrisis = null
    executed.push(`🛡️ 筹资化解危机「${title}」（花费 ${fmtMoney(cost)}）`)
    return { state: next, executed, rejected }
  }

  if (act === 'buy_stock' || act === 'sell_stock') {
    const mDef = MARKETS[target]
    if (!mDef) { rejected.push('未知股市'); return { state: next, executed, rejected } }
    if (next.year < mDef.unlockYear) { rejected.push(`「${mDef.name}」将于 ${mDef.unlockYear} 年开市`); return { state: next, executed, rejected } }
    const price = next.marketPrices?.[target]?.price || mDef.basePrice
    const qty = Math.max(100, Math.round(Number(params.shares) || 500))
    const curH = next.holdings?.[target] || { shares: 0, avgCost: 0 }
    if (act === 'buy_stock') {
      const total = Math.round(price * qty)
      if (next.cash < total) { rejected.push(`现金不足（买入 ${qty} 股需 ${fmtMoney(total)}）`); return { state: next, executed, rejected } }
      next.cash -= total
      const newShares = curH.shares + qty
      const newAvg = Number((((curH.shares * curH.avgCost) + total) / newShares).toFixed(2))
      next.holdings = { ...(next.holdings || {}), [target]: { shares: newShares, avgCost: newAvg } }
      executed.push(`📈 买入「${mDef.name}」${qty} 股（均价 ${price}，花费 ${fmtMoney(total)}）`)
    } else {
      const sellQty = Math.min(curH.shares, qty)
      if (sellQty <= 0) { rejected.push(`未持有「${mDef.name}」股票`); return { state: next, executed, rejected } }
      const proceeds = Math.round(price * sellQty)
      next.cash += proceeds
      const left = curH.shares - sellQty
      if (left <= 0) {
        const copy = { ...(next.holdings || {}) }
        delete copy[target]
        next.holdings = copy
      } else {
        next.holdings = { ...(next.holdings || {}), [target]: { ...curH, shares: left } }
      }
      executed.push(`📉 卖出「${mDef.name}」${sellQty} 股（回笼现金 ${fmtMoney(proceeds)}）`)
    }
    evaluateMilestones(next, executed)
    return { state: next, executed, rejected }
  }

  rejected.push(`未知操作：${act}`)
  return { state: next, executed, rejected }
}

// ============================================================================
// 5. 主演出 Agent（完整继承原卡叙事灵魂）+ 商业决策顾问 Agent
// ============================================================================

const DIRECTOR_SYSTEM = [
  '你是《重回1980-2020：年代创业》的商战叙事导演与群像扮演者，主角名叫「陆远」。',
  '所有年份时钟、历史大事件、股市行情、企业季报与负债危机均由程序 0 Token 精准模拟，你不要自己算账。',
  '【核心叙事原则（严格遵守）】',
  '1. 拒绝机械化名词与说教科普：不要把融资、危机、政策写成干瘪结论，要还原成具体场景与人物动作（报纸包着十元大钞、大哥大、传真机、红头文件印章、路演台、酒楼包间谈判）。',
  '2. 平行世界蝴蝶效应：绝不强行照搬现实竞品名字，顺着陆远自己的企业与决策动态推演。',
  '3. 直接输出 80~200 字极具年代质感的商战叙事正文与人物对话，无需调用任何“说话”工具。',
  '【你的硬状态工具（仅在剧情产生明确硬变更时调用）】',
  '1. adjust_cash({ delta, reason })：对话谈判达成订单/分红/违约金等现金变动时调用。',
  '2. add_contact({ name, role, note })：结识新的关键商界/政界人物写入人脉网时调用。',
  '3. use_scene_tool({ tool, params })：调用临时挂载的里程碑汇报工具（complete_milestone）。',
].join('\n')

const ADVISOR_SYSTEM = [
  '你是《重回1980-2020》的商业战略顾问 Agent，根据当前年代、企业财务、危机与未完成里程碑，为陆远生成 3 条高质量下一步候选项。',
  '只调用一次 submit_choices({ choices })，每条支持 kind="action"（从白名单选）或 kind="chat"（商战谈判/战略指令话术）。',
].join('\n')

function getValidAdvisorActions(state) {
  const list = [{ action: 'next_quarter', target: '', desc: `推进至下一季度并结算财报与行情` }]
  if (state.activeCrisis && state.cash >= (state.activeCrisis.costToFix || 25000)) {
    list.push({ action: 'resolve_crisis', target: '', desc: `筹资化解危机「${state.activeCrisis.title}」` })
  }
  for (const def of Object.values(INDUSTRIES)) {
    if (state.year >= def.unlockYear && state.cash >= def.cost) {
      list.push({ action: 'found_company', target: def.id, desc: `创办「${def.name}」（投入 ${fmtMoney(def.cost)}）` })
    }
  }
  if (!state.activeFinancing) list.push({ action: 'open_financing', target: '', desc: '发起本年代融资路演，获取三方资本报价' })
  return list.slice(0, 6)
}

export function apply(ctx) {
  const tavern = ctx.tavern
  if (!tavern || !tavern.capabilities?.gameMode) return

  const turnStorage = new AsyncLocalStorage()
  let fallbackSlot = null
  const getSlot = () => turnStorage.getStore() || fallbackSlot

  tavern.member({
    name: 'director',
    title: '年代商战叙事导演',
    system: DIRECTOR_SYSTEM,
    tools: [
      {
        name: 'adjust_cash',
        description: '因商战谈判、签单或违约调整陆远现金',
        parameters: { type: 'object', properties: { delta: { type: 'integer' }, reason: { type: 'string' } }, required: ['delta', 'reason'] },
        execute: async (args) => {
          const slot = getSlot()
          if (!slot) return { ok: false }
          const delta = clamp(args.delta || 0, -5000000, 5000000)
          slot.state.cash = Math.round((slot.state.cash || 0) + delta)
          slot.executed.push(`💵 现金 ${delta >= 0 ? '+' : ''}${fmtMoney(delta)}（${args.reason}）`)
          evaluateMilestones(slot.state, slot.executed)
          return { ok: true, cash: slot.state.cash, netWorth: getNetWorth(slot.state) }
        },
      },
      {
        name: 'add_contact',
        description: '将新结识的重要商界/政界人脉记入人际网络',
        parameters: { type: 'object', properties: { name: { type: 'string' }, role: { type: 'string' }, note: { type: 'string' } }, required: ['name', 'role'] },
        execute: async (args) => {
          const slot = getSlot()
          if (!slot) return { ok: false }
          const nm = String(args.name || '').trim().slice(0, 16)
          if (!nm) return { ok: false }
          slot.state.contacts = [...(slot.state.contacts || []).filter((c) => c.name !== nm), { id: `c-${Date.now() % 10000}`, name: nm, role: String(args.role || '').slice(0, 24), affinity: 30, note: String(args.note || '').slice(0, 40) }].slice(-12)
          slot.executed.push(`🤝 结识新人脉：「${nm}」（${args.role}）`)
          return { ok: true }
        },
      },
      {
        name: 'use_scene_tool',
        description: '调用临时挂载的里程碑汇报工具',
        parameters: { type: 'object', properties: { tool: { type: 'string' }, params: { type: 'object' } }, required: ['tool'] },
        execute: async (args) => {
          const slot = getSlot()
          if (!slot) return { ok: false }
          const def = getActiveDynamicTools(slot.state).find((t) => t.name === args.tool)
          if (!def) { const msg = `当前无可用临时工具「${args.tool}」`; slot.rejected.push(msg); return { ok: false, error: msg } }
          const next = structuredClone(slot.state)
          const ex = [], rj = []
          def.execute(args.params || {}, next, ex, rj)
          evaluateMilestones(next, ex)
          slot.state = next
          slot.executed.push(...ex)
          slot.rejected.push(...rj)
          return { ok: rj.length === 0, executed: ex, rejected: rj }
        },
      },
    ],
  })

  tavern.member({
    name: 'choice-advisor',
    title: '商业战略顾问',
    system: ADVISOR_SYSTEM,
    tools: [{
      name: 'submit_choices',
      description: '提交 3 条结构化商战候选项',
      parameters: {
        type: 'object',
        properties: {
          choices: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                kind: { type: 'string', enum: ['chat', 'action'] },
                label: { type: 'string' },
                text: { type: 'string' },
                action: { type: 'string' },
                target: { type: 'string' },
                questHint: { type: 'string' },
              },
              required: ['kind', 'label'],
            },
          },
        },
        required: ['choices'],
      },
      execute: async (args) => {
        const slot = getSlot()
        if (!slot) return { ok: false }
        const valid = getValidAdvisorActions(slot.state)
        const raw = Array.isArray(args?.choices) ? args.choices : []
        slot.choices = raw.map((c) => {
          if (c?.kind === 'action') {
            const ok = valid.find((v) => v.action === c.action && v.target === (c.target || ''))
            if (!ok) return null
            return { kind: 'action', label: String(c.label || ok.desc).slice(0, 26), action: ok.action, target: ok.target, ...(c.questHint ? { questHint: String(c.questHint).slice(0, 20) } : {}) }
          }
          const txt = String(c?.text || c?.label || '').trim().slice(0, 80)
          return txt ? { kind: 'chat', label: String(c.label || txt).slice(0, 26), text: txt, ...(c.questHint ? { questHint: String(c.questHint).slice(0, 20) } : {}) } : null
        }).filter(Boolean).slice(0, 3)
        return { ok: true, count: slot.choices.length }
      },
    }],
  })

  tavern.gameMode({
    name: 'era-startup',
    title: '重回1980-2020：年代创业',
    version: 1,

    async create() {
      return toCleanJson({ state: createInitialState(), events: [{ type: 'game-started', at: Date.now() }] })
    },

    async advance({ gameId, state, input, signal, agent }) {
      const payload = input && typeof input === 'object' ? input : {}
      const kind = payload.kind === 'chat' ? 'chat' : payload.kind === 'generate-choices' ? 'generate-choices' : 'ui-action'
      const nextStep = (state.step || 0) + 1

      if (kind === 'generate-choices') {
        const working = structuredClone(state)
        const valid = getValidAdvisorActions(working)
        const pendingMs = getStageMilestones(working).filter((m) => !working.completedMilestones?.[m.id])
        const slot = { state: working, executed: [], rejected: [], choices: [] }
        fallbackSlot = slot
        const prompt = `[${working.year} Q${working.quarter} · ${getEra(working.year).label} · 现金 ${fmtMoney(working.cash)} · 净资产 ${fmtMoney(getNetWorth(working))}]\n请结合未完成里程碑与可用动作提交 3 条候选项。`
        const context = [
          '未完成里程碑：',
          ...(pendingMs.length ? pendingMs.map((m) => `- ${m.title}`) : ['- 当前阶段已达标']),
          '可执行程序动作白名单：',
          ...valid.map((v) => `- action="${v.action}", target="${v.target}"：${v.desc}`),
        ].join('\n')
        if (typeof tavern.runTask === 'function') {
          try {
            await turnStorage.run(slot, () => tavern.runTask({ gameId, member: 'choice-advisor', history: 'conversation', fromUser: true, prompt, context, signal, acceptWithoutText: true }))
          } finally { if (fallbackSlot === slot) fallbackSlot = null }
        }
        working.choices = slot.choices.length ? slot.choices : [
          valid[0] ? { kind: 'action', label: valid[0].desc.slice(0, 24), action: valid[0].action, target: valid[0].target } : null,
          { kind: 'chat', label: '请赵科长喝茶聊面料批条', text: '赵科长，今晚老酒楼我做东，顺便聊聊这批紧俏面料的渠道？' },
          { kind: 'chat', label: '找港商打听外贸风向', text: '陈老板，香港那边最近什么轻工货最紧俏？我们能接一批急单。' },
        ].filter(Boolean).slice(0, 3)
        working.lastChoiceStep = working.step || 0
        return toCleanJson({ state: working, events: [{ type: 'choices-generated' }] })
      }

      if (kind === 'ui-action') {
        const res = dispatchAction(state, payload.action, payload.target, payload.params || {})
        const after = res.state
        after.step = nextStep
        after.choices = []
        const extraText = String(payload.text || '').trim()
        const shouldReact = res.rejected.length === 0 && (Boolean(extraText) || payload.action === 'found_company' || payload.action === 'accept_financing' || Boolean(after.activeEvent && payload.action === 'next_quarter'))
        if (!shouldReact) {
          if (res.executed.length) after.pendingForAgent = [...(state.pendingForAgent || []), ...res.executed].slice(-5)
          after.history = [...(state.history || []).slice(-39), { id: `step-${nextStep}`, step: nextStep, kind: 'ui-action', playerText: payload.label || payload.action, narration: '', executed: res.executed, rejected: res.rejected, usedAi: false }]
          return toCleanJson({ state: after, events: [{ type: 'step-completed', step: nextStep, usedAi: false }] })
        }

        const diff = buildPromptDiff(after)
        const slot = { state: after, executed: [...res.executed], rejected: [...res.rejected] }
        fallbackSlot = slot
        const pending = Array.isArray(state.pendingForAgent) ? state.pendingForAgent : []
        const actionDesc = payload.label || payload.action
        const persistedPrompt = [
          ...diff.blocks,
          ...(pending.length ? [`【此前经营进展：${pending.join('；')}】`] : []),
          `（玩家执行商业决策：${actionDesc}；程序已结算：${res.executed.join('；')}）`,
          ...(extraText ? [`陆远补充道：「${extraText}」`] : []),
          '请直接写出本季极具年代质感的商战叙事画面与现场人物反应（80~180字）。',
        ].filter(Boolean).join('\n')
        let resText = ''
        try {
          const llmRes = await turnStorage.run(slot, () => typeof tavern.runTask === 'function'
            ? tavern.runTask({ gameId, member: 'director', history: 'conversation', fromUser: true, prompt: persistedPrompt, signal, acceptWithoutText: true })
            : (typeof agent === 'function' ? agent({ id: 'director', member: 'director', system: DIRECTOR_SYSTEM, prompt: persistedPrompt }) : { text: '' }))
          resText = llmRes?.text || ''
        } finally { if (fallbackSlot === slot) fallbackSlot = null }
        const finalState = slot.state
        evaluateMilestones(finalState, slot.executed)
        finalState.pendingForAgent = []
        finalState.injectedSnapshots = diff.nextSnapshots
        finalState.history = [...(state.history || []).slice(-39), { id: `step-${nextStep}`, step: nextStep, kind: 'chat', playerText: extraText ? `【${actionDesc}】${extraText}` : actionDesc, narration: String(resText).trim(), executed: slot.executed, rejected: slot.rejected, usedAi: true }]
        return toCleanJson({ state: finalState, events: [{ type: 'step-completed', step: nextStep, usedAi: true }] })
      }

      // 自由商战对话
      const playerText = String(payload.text || '').trim()
      const working = structuredClone(state)
      working.step = nextStep
      const diff = buildPromptDiff(working)
      const slot = { state: working, executed: [], rejected: [] }
      fallbackSlot = slot
      const pending = Array.isArray(state.pendingForAgent) ? state.pendingForAgent : []
      const persistedPrompt = [...diff.blocks, ...(pending.length ? [`【此前经营进展：${pending.join('；')}】`] : []), playerText].filter(Boolean).join('\n')
      let resText = ''
      try {
        const llmRes = await turnStorage.run(slot, () => typeof tavern.runTask === 'function'
          ? tavern.runTask({ gameId, member: 'director', history: 'conversation', fromUser: true, prompt: persistedPrompt, signal, acceptWithoutText: true })
          : (typeof agent === 'function' ? agent({ id: 'director', member: 'director', system: DIRECTOR_SYSTEM, prompt: persistedPrompt }) : { text: '' }))
        resText = llmRes?.text || ''
      } finally { if (fallbackSlot === slot) fallbackSlot = null }
      const finalState = slot.state
      evaluateMilestones(finalState, slot.executed)
      finalState.choices = []
      finalState.pendingForAgent = []
      finalState.injectedSnapshots = diff.nextSnapshots
      finalState.history = [...(state.history || []).slice(-39), { id: `step-${nextStep}`, step: nextStep, kind: 'chat', playerText, narration: String(resText).trim(), executed: slot.executed, rejected: slot.rejected, usedAi: true }]
      return toCleanJson({ state: finalState, events: [{ type: 'step-completed', step: nextStep, usedAi: true }] })
    },

    project({ state }) {
      const era = getEra(state.year)
      const stage = getStage(state)
      return toCleanJson({
        state,
        era,
        stage,
        netWorth: getNetWorth(state),
        stockValue: getStockValue(state),
        companyValue: getCompanyValue(state),
        catalog: CATALOG,
      })
    },
  })
}
