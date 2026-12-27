---
name: create-card
description: "从零创建原创文字/MVU 人物卡：补齐角色、玩家身份、世界与开场，可选 MVU 和前端美化，需要时先预览 HTML 草图，再创建并校验。已有卡的普通修改直接用工作台工具；已有卡转 MVU 或程序化升级用 adapt-dsht；舞台素材与 .dshcard 卡包交付用 create-dsh-card；从剧本抽取不使用本 Skill。"
---

# 新建人物卡

交付可直接开局的卡片。先提取用户已给的信息，只询问会明显改变结果的缺项；一次一个小主题，可提供差异明确的选项，也允许自由回答、跳过或交由你决定。不为凑齐问题清单追问。

用户明确要求 DSH 原生卡、舞台卡或 .dshcard 卡包时，直接加载 `create-dsh-card`，由其独立处理；不先创建传统卡再转换。

若设置了工作台性格，用该性格的口吻提问并撰写选项说明；默认空白性格时用自然直接的口吻。参考选项用 Markdown 列表 `- **A. 标签**：一句说明`，字母从 A 起连续，最后一项固定为「其他想法 / 你定」。桌宠按此格式生成按钮。

## 确定内容

按需覆盖题材与尺度、角色动机与说话方式、玩家身份及初始关系、世界设定、开场数量和切入点。设定较多时才建世界书。

功能取舍由用户决定：MVU 将随剧情变化的状态交给后台结算，会增加后台调用；不用 MVU 的状态美化依赖模型输出格式，可能失效。信息足够后展示卡名、玩家、角色、世界书、开场及功能摘要；已明确要求直接制作时不重复确认。

## 美化草图

选择美化但尚未确定风格时，展示风格不同的静态 HTML 草图，每种放进闭合的 html 代码块供工作台预览。使用本卡示例数据和内联样式，360px 窄屏及长文本可读；草图不运行脚本或加载外部图片、字体，不把静态预览当作成品验证。按用户选择实现正式样式与交互。

## 创建与校验

- 空白工作台用 `tavern_json`（`action: "patch"`，传入 `createName`、`player` 与 `ops`）一步创建并保存正式卡（字段位于 `/raw/data/{description,personality,scenario,first_mes,alternate_greetings,mes_example,creator_notes,tags}`）；开场给玩家留下行动空间，不替玩家决定言行。
- 需要世界书时，在同一次或后续 `tavern_json`（`action: "patch"`）中向 `/raw/data/character_book/entries` 写入条目（`id`、`comment`、`content`、`keys`、`constant`、`enabled`）；游玩时多数条目要靠模型自己搜、自己读，先用 `tavern_read_skill_reference` 读取本 Skill 的 [references/worldbook-entries.md](references/worldbook-entries.md) 再写。标题用「类别·名称」，别名和外观、用途写进正文，称呼可用 `{{user}}` 或 `{{char}}`，资料多时加常驻资料索引。重要人物单独成条；只有一两句描写的小地点、小配角并进所属的条目，每处一行；对剧情重要、有实质内容的地点（如主角的家）才单独成条。
- 选择 MVU 或程序化适配时加载 `adapt-dsht`，在新卡上加入初值、更新规则与面板；采用选定草图，未选美化则做简洁字段列表。
- 美化不用 MVU 时，开场主页放在开场 html 代码块；状态栏约定模型输出标签，通过 `/raw/data/extensions/regex_scripts` 的展示正则替换为 HTML，并用 promptOnly 正则移除模型历史中的旧状态块。
- 检查 `tavern_json` 保存回执附带的格式校验；若直接编辑文件则调用 `tavern_json`（`action: "validate"`）。修复本次引入的问题并重新保存或校验。

报告卡片路径、开场切入点、启用功能与校验结果。如需看实际开场或对话效果，请用户在游玩区打开新卡。
