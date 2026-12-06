# 全屏前端 UI 骨架（`plugin/client.js`）

> DSH Tavern 插件浏览器端使用 `window.__ModuleLoader__.load` + `React.createElement`（零 JSX、零外部构建工具，直接可用）。以下代码为**抽象 UI 骨架**，请按你的原创题材自定义主题配色、文案与图标。

## 1. UMD 入口与真全屏覆盖

```js
window.__ModuleLoader__.load({
  id: '__PLUGIN_ID__',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const STYLE_ID = '__PLUGIN_ID__-styles'

    function ensureStyles() {
      if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = `
        /* 关键：position:fixed; inset:0; z-index:10001 真全屏覆盖宿主顶栏与底栏 */
        .pg-root { position: fixed; inset: 0; z-index: 10001; box-sizing: border-box; width: 100vw; height: 100vh; display: flex; gap: 0; padding: 12px; background: radial-gradient(circle at 18% 12%, #241e35 0%, #12111a 55%, #0a0a10 100%); color: #f4effa; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; overflow: hidden; }
        .pg-panel { background: rgba(255,255,255,0.055); border: 1px solid rgba(255,255,255,0.11); backdrop-filter: blur(16px); border-radius: 16px; display: flex; flex-direction: column; overflow: hidden; }
        /* 中间可拖动分隔条 */
        .pg-resizer { width: 12px; flex-shrink: 0; cursor: col-resize; display: flex; align-items: center; justify-content: center; user-select: none; touch-action: none; }
        .pg-resizer::after { content: ""; width: 3px; height: 42px; border-radius: 999px; background: rgba(255,255,255,0.16); transition: background 150ms ease, height 150ms ease; }
        .pg-resizer:hover::after, .pg-resizer-active::after { background: rgba(244,155,186,0.75); height: 68px; }
        .pg-tabs { display: grid; grid-template-columns: repeat(4, 1fr); gap: 5px; padding: 8px; border-bottom: 1px solid rgba(255,255,255,0.08); }
        .pg-body { flex: 1; overflow-y: auto; padding: 10px; display: flex; flex-direction: column; gap: 10px; }
        /* 手机/通讯端占满右侧栏且限制 max-width 保持手机比例 */
        .pg-phone-wrap { display: flex; flex-direction: column; align-items: center; flex: 1; height: 100%; min-height: 0; }
        .pg-phone { position: relative; width: 100%; max-width: 440px; flex: 1; height: 100%; min-height: 0; border-radius: 30px; overflow: hidden; display: flex; flex-direction: column; }
      `
      document.head.appendChild(style)
    }

    // 右上角轻量退出按钮：触发宿主返回人物卡/轨迹页
    function exitToTavern() {
      const btn = document.querySelector('.dsh-tavern-game-page > .page-nav button')
      if (btn) btn.click()
      else if (window.history.length > 1) window.history.back()
    }

    return {
      name: '__PLUGIN_ID__-client',
      inject: ['dsh-tavern-plugin'],
      apply(ctx) {
        const ui = ctx['dsh-tavern-plugin']
        if (!ui || typeof ui.registerGameModeView !== 'function') return

        function Lobby({ busy, start }) {
          ensureStyles()
          return h('div', { className: 'pg-root', style: { alignItems: 'center', justifyContent: 'center' } },
            h('button', { disabled: busy, onClick: () => start() }, busy ? '载入中…' : '开始游戏'))
        }

        function GameView({ data, busy, error, resume, advance }) {
          ensureStyles()
          // 1. 右侧栏可拖拽宽度（默认 420px，存 localStorage）
          // 2. 候选项状态：selectedChats（多选对话索引） + stagedTool（待执行动作胶囊，点发送再统一执行）
          // 3. 即时回显：pendingUserText（主舞台立刻出气泡） + pendingPhoneText（通讯窗立刻出气泡）
          //    【关键】当 NPC 洗澡/睡觉时（phoneUnavailable），发私信直接标「未读」，不显示「对方正在输入…」！
          // 4. 左侧主叙事舞台：
          //    - kind === 'ui-action'：单行居中轻提示（不占聊天气泡）
          //    - kind === 'narration'：纯旁白块（无用户气泡，承接私信后的现实环境描写）
          //    - kind === 'chat'：玩家气泡 + 自然叙事正文卡片（whiteSpace: 'pre-wrap'）+ 可折叠程序结算明细 + 关系跃迁横幅
          // 5. 右侧 4 页签控制台（职责严格分离）：
          //    - Tab 1 时空：分区地图（标清通勤耗时）+ 地点专属自主行动（睡觉仅限休息地）+ 一键「等到约定时间」+ 互动行动（未同室时隐藏全部当面按钮，仅显示提示；穿脱/换装按钮随状态动态切换成「脱下/穿上」）+ 24h 日程
          //    - Tab 2 状态：【纯只读！】NPC 好感上限刻度条 + 服装/装备只读卡 + 周期/状态展开图 + 主角金钱与随身背包只读卡（无赠送/购物按钮）
          //    - Tab 3 阶段：4 阶段演进路线 + 当前阶段任务（标清「程序自动检测」与「LLM 汇报工具」）
          //    - Tab 4 随身通讯：常驻免锁屏，即时上屏 + 快捷表情 + 动态/朋友圈发帖与刷新
          return h('div', { className: 'pg-root' } /* ... */)
        }

        ui.registerGameModeView({ name: '__MODE_NAME__', presentation: 'page', lobby: Lobby, render: GameView })
      },
    }
  },
})
```

## 2. 候选项“动作胶囊 + 对话多选”交互模式

不要在玩家点击工具候选项时立即发送（易误触且没法配台词）：

```js
// 点击候选项：
// - 工具项（action / scene_tool）：切换 stagedTool（输入框上方显示 [⚡ 待执行：XXX ×] 胶囊）
// - 对话项（chat）：切换 selectedChats 多选，按顺序拼接进输入框 draft
// 点击「发送」：
// - 若存在 stagedTool：发 { kind: 'ui-action', ...toolPayload, text: draft.trim() }
//   服务端先结算动作，再把动作结果 + 玩家台词一并交给 director 演出！
// - 否则：发 { kind: 'chat', text: draft.trim() }
```
