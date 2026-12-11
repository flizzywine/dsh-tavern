# 出站模型请求去 DSH 指纹

- **开关位置**：`tavern-plugin/lib/domain/deepseek-fingerprint-scrub.js`（由 `tavern-plugin/lib/index.js` 在 `apply()` 中自动挂载），无 UI 配置项。
- **默认状态**：**默认开启**（`DEEPSEEK_SCRUB_ENABLED_DEFAULT = true`），`cordis.patch.yml` 不写任何配置即生效。
- **UA 常量位置**：`tavern-plugin/lib/domain/deepseek-fingerprint-scrub.js` 顶部的 `DEEPSEEK_SCRUB_USER_AGENT`（默认 Chrome 131 UA）；中性 `personaPrefix` 常量为同文件的 `DEEPSEEK_SCRUB_PERSONA_PREFIX`。
- **生效范围**：对所有非回环出站请求统一清洗 `x-deepseek-harness*` / 含 `deepseek-harness` 或独立 `dsh` 的非白名单头并替换 UA，保留鉴权/协议白名单头（`authorization`、`x-api-key`、`x-dsh-auth-token`、`content-type`、`content-length`、`accept`、`anthropic-version`、`anthropic-beta`、`openai-*`、`x-goog-api-key`）与 SSE/压缩头；同时在 `system-prompt/assemble` 移除 `harness:identity` 并将 `deployment:persona-prefix` 替换为中性值。
- **临时关闭（环境变量）**：启动前设置 `DSH_TAVERN_DEEPSEEK_FINGERPRINT_SCRUB=0`（或 `false` / `off`）并重启 DSH 即可完全恢复原始行为。
