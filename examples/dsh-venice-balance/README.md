# Venice 余额

在 DSH 的「设置 → Venice 余额」打开面板。游玩时也可以在右侧栏点「＋」，打开「Venice 余额」。面板显示 Venice 返回的 USD、DIEM、套餐额度和奖励额度。打开面板时查询，可手动刷新，面板可见时每 5 分钟自动刷新。查询失败会标明错误和上次成功查询的时间。

## 安装与配置

将整个 `dsh-venice-balance` 文件夹复制到 Tavern 数据目录的 `plugins/` 下。在「设置 → DSH Tavern → 插件」检查加载状态，刷新网页后打开侧栏页。

插件优先读取 DSH 凭据或环境变量中的 `VENICE_API_KEY`，也兼容 Orca 版使用的 `~/.pi/agent/models.json` 中 `providers.venice.apiKey`。宿主通过 Venice 官方地址查询余额，浏览器收到金额和查询状态。账单接口返回 401 或 403 时，改用额度接口重试，普通推理 Key 也可以使用。

接口参考：[账单余额](https://docs.venice.ai/api-reference/endpoint/billing/balance)和[额度与余额](https://docs.venice.ai/api-reference/endpoint/api_keys/rate_limits)。
