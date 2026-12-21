# 目录结构、打包规范与验收清单

## 1. 推荐项目目录结构

采用“源码模块化 + 构建脚本自动拼装单文件 `client.js` 与 `.dshcard`”的工程方式，便于写单元测试与长期迭代：

```text
my-program-card/
├── package.json              # 本地 test / build 脚本（零运行时外部依赖）
├── build.mjs                 # 拼装 client.js、生成 [mvu_code] 条目并打 .dshcard ZIP
├── card/
│   ├── card-source.mjs       # Character Card V3 元信息、开场白与世界书装配
│   └── zip-writer.mjs        # 零依赖标准 ZIP 写入器
├── mvu-plugin/
│   ├── package.json          # 随卡插件清单（name 与 dsh.json.plugins 一致）
│   ├── index.mjs             # 极简入口：registerMvuController + registerContext
│   ├── controller.mjs        # classification / derived DAG / modulate / tick / worldbookGate
│   ├── context.mjs           # turnSection / candidateSection / settlementSection / playerAction
│   ├── timeline-store.mjs    # 时间线前态读取与版本一致性校验
│   ├── economy.mjs           # 可选：钱包、发薪、购物与库存纯函数
│   ├── phone.mjs             # 可选：正文工具驱动的微信/朋友圈投影模块
│   ├── appointments.mjs      # 可选：onTurnSettled 驱动的独立日程 Agent
│   ├── ui/                   # 前端模块化源码（不打入 .dshcard，由 build.mjs 拼装为 client.js）
│   │   ├── styles.js
│   │   ├── helpers.js
│   │   ├── status-tabs.js
│   │   └── entry.js
│   └── client.js             # 构建产物：单文件前端插件
├── assets/
│   └── icon/images/main.png  # 封面图（URI: embeded://assets/icon/images/main.png）
└── tests/
    ├── controller.test.mjs   # DAG、时钟跨日、阶段晋升、重试幂等测试
    ├── economy.test.mjs      # 扣款、发薪、入库、回退测试
    └── ui.test.mjs           # 前端组件与回执摘要测试
```

---

## 2. 世界书条目组织规范

| 类别 | 命名约定 | 初始 `enabled` | 说明 |
| --- | --- | --- | --- |
| 初始变量 | `[initvar]<卡名>初始变量` | `false` | 存放 `stat_data` 初始 JSON 与 `$meta` |
| 后台常驻更新 | `01_[mvu_update] 时空与移动` 等 | `true` | 纯中文、零 EJS，仅写 LLM 负责的少量字段 |
| 后台阶段任务 | `03a_[mvu_update] 阶段1软任务…` | `false` | 由 `registerWorldbookGate` 仅在 `settlement` 且当前阶段未完成时开启 |
| 前台门控设定 | `[阶段1] …`、`[生理] …`、`[地点] …` | `false` | 由 `registerWorldbookGate` 按状态动态开启，零 EJS，打开世界书一目了然 |
| 程序托管说明 | `[mvu_code] <模块名>` | `false` | 构建时从插件源码自动生成，前后台 0 Token 屏蔽，仅作只读说明 |

---

## 3. `.dshcard` 卡包清单规范（`dsh.json`）

标准 MVU 程序型人物卡包**不设置** `gameMode`，保持原生文字对话 + 右侧栏状态面板体验：

```json
{
  "format": "dshcard",
  "formatVersion": 1,
  "card": {
    "version": "2.0.0",
    "title": "人物卡名称",
    "author": "作者名"
  },
  "requires": {
    "tavernApi": 8
  },
  "plugins": [
    {
      "name": "my-card-controller",
      "path": "plugins/my-card-controller/",
      "purpose": "MVU 程序控制、世界书动态门控与侧栏状态面板"
    }
  ]
}
```

打包时注意：
1. `card.json` 为标准 Character Card V3，封面位于 `data.assets`（`type: "icon"`, `name: "main"`, `uri: "embeded://assets/icon/images/main.png"`）。
2. `plugins/<pluginName>/` 只打入运行时需要的文件（`package.json`、`index.mjs`、服务端 `.mjs` 模块和拼装后的单文件 `client.js`），排除 `ui/` 散文件与 `tests/`。
3. 插件 `package.json` 的 `name`、`index.mjs` 的 `export const name`、`client.js` 的 `window.__ModuleLoader__.load({ id })`、以及 `dsh.json` 的 `plugins[].name` **四处必须完全一致**。

---

## 4. 交付前验收清单

交付前必须逐项验证（先跑自动化测试，再导入实局核对）：

- [ ] **单元测试全绿**：运行 `node --test`，覆盖 DAG 派生、跨日/跨月进位、好感限幅与晋升、界面操作扣款/发薪、以及**同一轮重试不叠加**。
- [ ] **0 Token 隔离检查**：
  - `codeOnly` 变量与 `[mvu_code]` 条目未进入前台与后台 LLM 提示词；
  - `foregroundHidden` 字段与 `[mvu_update]` 条目未进入前台正文提示词。
- [ ] **世界书动态门控白盒检查**：在人物卡/游玩界面查看世界书，确认当前阶段/周期/地点条目显示「程序开启」，其余显示「程序待命」。
- [ ] **时间线一致性检查**：
  - 重生成当前正文：时间、余额、库存、日程、手机消息不重复累加；
  - 回退到上一楼层：状态、日程与手机消息准确回到上一轮快照；
  - 分叉对话：两条分支各自独立演化，互不串档。
- [ ] **卡包导入检查**：重新导入产出的 `.dshcard`，确认封面显示正常、随卡插件自动加载、右侧栏「酒馆状态」正常渲染。
