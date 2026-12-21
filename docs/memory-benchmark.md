# Memory Benchmark

基准使用合成文本、图片和临时数据目录。模型流由本地脚本生成。浏览器连接临时回环地址，拦截其他来源的请求，本机酒馆数据和付费服务均不参与。使用 macOS 或 Linux、Node 24、锁定的 pnpm 依赖和 Playwright Chromium。GitHub 上的预算以 Ubuntu 24.04 x64 为校准环境。

## 本地重跑

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium --only-shell
pnpm run build:client
node scripts/memory-benchmark.mjs --out /tmp/memory-baseline.json
node scripts/memory-benchmark.mjs --out /tmp/memory-candidate.json
node scripts/memory-benchmark/compare.mjs /tmp/memory-candidate.json /tmp/memory-baseline.json /tmp/memory-verdict.json
node bin/test-tavern.mjs tests/memory-benchmark.test.mjs
```

默认读取已安装 CLI 的独立运行时。使用 `DSH_BOOT_MODULE` 可选择其他运行时的 `@deepseek-ai/dsh-app-boot/lib/index.js` 绝对路径。两次比较使用同一运行时、Chromium、Node、系统和样本数量。验证不同代码版本时，在两个检出目录复制同一套基准脚本，两边分别安装各自锁定依赖并构建客户端，再运行以上采样命令。全套比较至少需要三个独立重复。单项排查可用 `--scenario attachmentSearch --repeats 1` 快速生成原始读数。

原始报告包含环境、代码 SHA、各次耗时、预热样本、逐轮测量和失败状态。比较报告记录所有指标的每次读数和中位数。退出码 `0` 表示通过，`1` 表示已测量且有告警，`2` 表示输入不完整或不可比。手动模拟候选快照一直驻留时，运行第二次采样加 `--control retain-candidates`，比较加 `--allow-control`。该控制应在 `disconnect` 的 GC 后堆占用、增长率或两处触发告警。

## 场景和读数

| 场景 | 每个进程预热一次后重复的操作 |
|---|---|
| `longSave` | 360 楼合成长存档。六轮，每轮消费 24,000 个约 512 字的 reasoning 分片，再写入一轮并读取最近正文窗口。 |
| `sessionSwitch` | 六次打开有 180 轮的原生 DSH Agent 存档，滚动保留一局，显式释放旧局，最后关闭全部。 |
| `disconnect` | 五轮切换候选订阅，每轮访问 16 个新会话，断开后重连一个旧会话，候选正文各 256 KiB。 |
| `attachmentSearch` | 四轮并发执行四路约 32 MiB 文本附件搜索，另执行中途取消并确认读流结束。 |
| `images` | 四轮、每轮四张 1152 像素的确定性噪声图，经 DSH 原生附件存储并发上传处理、预览读取和请求图读取，随后在本地编码 Base64。 |
| `browserPages` | 移动 Chromium 在真实酒馆中四次打开同一局，上传两张图片并移除预览，采样后关页。首次开局作为预热。 |

服务端记录 Node RSS、V8 已用堆、external 和 arrayBuffers。ArrayBuffers 是 external 的组成部分。使用约 8 ms 定时器和关键操作点采样峰值，每轮结束后静置 100 ms，再采样两次显式 GC 后的内存。增长率使用同一进程各实测轮之间所有 GC 后斜率的中位数。摘要中的 `gc` 取最终一轮，`peak` 取实测轮最大值。

Chromium 使用 CDP 进程列表与系统进程表，每约 90 ms 获取浏览器进程和其 renderer RSS。树内 RSS 求和包含共享页重复计数，适合相同条件下对比。关页等待 400 ms 后读取树 RSS。关页前对当前页面单独获取 V8 堆、backing storage、DOM 计数和显式 GC 后堆。页面 GC 值按轮取中位数。浏览器的关页 RSS 仍可包含浏览器缓存和 Chromium 刚结束的进程，诊断时可对照逐轮记录。

`browserPages` 的四轮依次复用同一浏览器，只打开一个待测标签页。实测峰值取预热之后四轮的最大值。Playwright 通过内存 buffer 设置文件输入时，会在 renderer 里解码 Base64 并构造字节数组。这个步骤能在上传开始附近产生明显的短时峰值。排查实际选图的成本时，可以另跑一个对照组，把相同的 PNG 写入临时文件，再让 Chromium 从文件路径设置同一个输入框。两组均应确认上传成功、显示预览以及移除后的对象 URL 回收。正式配对基准继续使用原来的输入路径和预算。

Linux 上可在峰值附近按同一份 PID 清单读取 `/proc/<pid>/smaps_rollup`，取 `Pss` 估算按比例分摊后的驻留页，取 `Private_Clean + Private_Dirty` 估算私有驻留页。给进程样本标上开页、加载、选图、移除和关页阶段，能区分峰值是在哪一步形成的。原基准在关页前采两次显式 GC 后的页面堆，用于观察仍可达的数据。评估正常使用中的长期驻留时，可另跑同页反复添加和移除附件的对照，观察自然回收及关页后的 renderer 退出。

服务端和 Chromium 数字各有边界。定时采样可能错过短于间隔的峰值。RSS 包含分配器保留、共享页及部分映射，GC 后高 RSS 本身无法证明泄漏。服务端测试覆盖生产组件边界，模型流和存档提交采用各自真实路径但通过夹具串接。图片请求在原生存储和 Base64 编码结束。浏览器用 Chromium 模拟手机尺寸。Android 真机、真实模型、GPU 专用内存以及完整网络提供商请求需要单独测量。

## GitHub Actions

PR 对比合并预览与目标分支 SHA。main push 对比此次推送前的 SHA。同一 runner 顺序构建和执行两边，使用相同脚本、锁定的 DSH runtime、Node 及 Chromium，工作负载各预热一轮并采集三个独立进程。相关路径触发，重复 PR 更新取消旧运行。

只有读数中位数同时超过绝对差、相对差及基线三倍中位绝对偏差，并有至少两次样本越线，才报配对回归。固定预算也需要中位数加两次越线，因此能够拦住缓慢漂移。RSS 预算比可回收堆或 Buffer 的差值更宽，以允许分配器和 Chromium 进程复用。全部预算见 `scripts/memory-benchmark/compare.mjs`。查看告警时先下载当前尝试的 `memory-results-<attempt>` artifact，再通过 Actions 的 **Run workflow** 调度 `aa`、`compare` 或 `control`。注入控制故意产生红灯，应核对告警落在 `disconnect`。

PR 和手动运行只写摘要与 14 天原始 artifact。main push 由独立写入任务追加 [趋势表和逐次报告](https://github.com/flizzywine/dsh-tavern/tree/memory-benchmark-history)，记录通过、回归和可归档的测量错误。历史在专用分支，带运行号及尝试号，冲突按最新提交重试，逐次记录可追溯。预算固定于源码，历史结果用于诊断。

## 首轮校准记录

在 macOS arm64、Node 24.24.0、DSH 0.2.2-rc.5 的三次重复试采中，长档操作的中位峰值堆为 78.1 MiB，GC 后为 25.4 MiB。多局切换后 GC 堆为 21.3 MiB，候选断开后为 5.1 MiB。四路附件搜索的 external 和 ArrayBuffer 峰值分别为 157.9 和 112.8 MiB，GC 后 ArrayBuffer 为 0.3 MiB。图片峰值 RSS 为 202.7 MiB，Chromium 树峰值 RSS 为 883.3 MiB，关页后为 205.8 MiB。单边六个场景共 109.8 秒，包含浏览器冷启动和预热。

关闭候选取消订阅时的快照释放，再跑三次断开夹具，GC 堆达到 29.2 MiB，增长达到约 4.0 MiB/轮。两项同时越过配对差和固定预算。控制只改动快照释放，其余数据复用同次基线报告。Linux 首次 PR 对照和后续 main 数值以对应运行 artifact 为准。
