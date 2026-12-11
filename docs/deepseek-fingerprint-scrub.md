# 出站模型请求去 DSH 指纹

`dsh-tavern-plugin` 内置了针对本进程所有出站模型请求的去 DSH 指纹处理，**默认始终开启、无需配置**（即使 `cordis.patch.yml` 不做任何声明也会在插件启动时生效）。

## 实现位置与 UA 常量

- 实现文件：`tavern-plugin/lib/domain/deepseek-fingerprint-scrub.js`
- 挂载位置：`tavern-plugin/lib/index.js`（`apply()` 内随插件生命周期自动安装与卸载）
- User-Agent 常量：`DEEPSEEK_SCRUB_USER_AGENT`（位于 `tavern-plugin/lib/domain/deepseek-fingerprint-scrub.js` 文件顶部）

默认 User-Agent 常量值：

```
Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36
```

如需更换 UA，直接修改 `tavern-plugin/lib/domain/deepseek-fingerprint-scrub.js` 中的 `DEEPSEEK_SCRUB_USER_AGENT` 常量并重启服务即可。

## 作用范围与行为（白名单保留 + 全量清洗）

清洗逻辑不按域名分支，对本进程发出的**全部连接**（DeepSeek 官方、OpenRouter、Anthropic、OpenAI、Google 等）统一生效：

1. **白名单原样保留**：`authorization`、`x-api-key`、`x-dsh-auth-token`、`content-type`、`content-length`、`accept`、`anthropic-version`、`anthropic-beta`、`openai-beta`、`openai-organization`、`openai-project`、`x-goog-api-key` 始终原样保留。
2. **删除指纹头**：移除所有以 `x-deepseek-harness` 开头的头，以及名字或值中包含 `deepseek-harness` 或独立 `dsh` 标记（如 `dsh-*`、`dsh-profile/*`）的非白名单头。
3. **统一替换 User-Agent**：无条件将 `user-agent` 替换为 `DEEPSEEK_SCRUB_USER_AGENT`。
4. **清理系统提示词指纹**：在 `system-prompt/assemble` 阶段移除 DSH 内置首句（`harness:identity`，即 `You are an AI agent powered by DeepSeek Harness.`）并清空 `deployment:persona-prefix`（`personaPrefix`）。
5. **保护传输与签名**：SSE 响应流（`text/event-stream`）、压缩相关头（`accept-encoding`、`content-encoding` / zstd / gzip）以及文件上传/CDN 签名头（如 `x-amz-*`）均不受影响。

## 如何临时关闭（回退）

无需改代码，任选其一后重启 DSH 即可完全恢复原始行为（无残留）：

- **环境变量**：启动前设置 `DSH_TAVERN_DEEPSEEK_FINGERPRINT_SCRUB=0`（或 `false` / `off`）。
- **插件配置**：在 `cordis.patch.yml` 的 `dsh-tavern` 插件 `config` 中显式设置 `deepseekFingerprintScrub: false`。

## 副作用与注意事项

- 仅移除 DeepSeek Harness 的客户端归因标识（请求头、UA 与系统提示词首句），不修改 API 密钥、模型参数或对话正文。
- 若未来需要上游按 DSH 会话/用户归因排查问题，可通过上述开关临时关闭。
- 不依赖任何第三方插件，也不修改 `app.asar`。
