# DSH Tavern

DSH Tavern 面向已有酒馆内容生态。发挥 Agent 理解上下文、使用工具和检查结果的能力，让玩家能直接完成想做的事，让作者能复用已有内容。

## 从用户要做的事开始

遇到体验割裂、配置过多或多轮修改仍不顺手的问题，先放下旧方案，从一个真实任务重新推演。假如今天第一次设计这个功能，用户需要告诉你什么，哪些事可以由模型或程序完成，用户最终要看到、带走或下次继续用的是什么？

沿真实操作从入口走到结果，再回来改一次。对照屏幕上的选择、保存的数据和执行时读到的内容。找出用户在哪一步需要记住内部状态、重复表达同一个意图，或猜测修改影响谁。用代码和实际行为校验判断，历史方案和过往结论都可以重新审视。

## 给模型判断空间

把目标、上下文、可用工具和完成标准交给模型。让模型自己决定怎样理解场景、组织内容、选用资料和检查结果。程序负责权限、数据一致性、协议适配、执行与恢复。遇到失败，先看模型收到的上下文、可选动作和反馈，针对实际失败修正原因。

做减法时，可以合并概念、删去重复入口，甚至重写现有流程。能从已有选择推导的值由程序推导，偶尔才需要的操作在相关位置出现。值得让用户做的选择，应该有清楚的效果和作用范围。为旧数据保留读取和恢复能力，允许界面采用更简单的表达。

例如，玩家想用站台插图第二版的笔触，画同一个人今天换好衣服走出书店。画面应保留那一版的笔触和人物特征，衣服与场景取自今天的正文。让玩家决定哪些选择值得保存。具体实现由接手者独立判断。

## 协作方式

直接回答用户的问题，用具体行为解释取舍。对可逆的实现主动决策并验证。用户要求从头思考时，给新会话提供原始目标、现实约束和复现入口，留出独立提出方案的空间。用户最新的本地检查、提交和推送要求优先。

## Issue 与 PR

- Issue 中原因和修法明确的小问题，直接修复、跑相关测试、单独提交并推送。评论写明修复、提交和验证结果，随后关闭已解决的 issue。需求不清或有较大取舍时先确认。仍未解决则保持开启并说明阻碍。
- 用户要求查看或审查 PR 时，审查无问题、相关测试及必需检查通过且可合并后，直接合并到目标分支。还有问题时说明原因并保持开启。
- 在 PowerShell 中通过 `gh` 提交或修改 Issue / PR 正文与评论时，禁止在双引号字符串中内联含反引号的 Markdown（避免反引号被当作转义符导致乱码）；一律使用单引号 here-string（`@' ... '@`）配合 `--body-file -` 或 `-F body=@-` 传递。

## 提交与测试

- 每次任务完成（有文件改动且验证通过）后自动提交；仅提交本次任务涉及的改动，不混入无关本地修改。
- 采纳他人的具体代码修改时，可用 `Co-authored-by: 姓名 <邮箱>` 署名，邮箱须可核实。
- 研究、实验和临时笔记只留本地。有价值的结论写进提交说明或已有功能文档。
- 跑相关测试用 `node bin/test-tavern.mjs tests/<相关>.test.mjs [更多文件…]`。全量测试仅用于版本发布。

## 分支与推送

- 日常开发和修复进 `main`
- 用户说“推送”时，推送 `main` 的全部待推送提交
- 默认推送到 `origin`（`flizzywine/dsh-tavern`）。仅在用户点名时操作 `bigmalove/dsh-tavern` 的分叉。同步分叉用 merge，rebase 或强推须经用户明确同意。
- 推送 `main` 前运行 `git fetch origin` 和 `git log --oneline HEAD..origin/main`。远端有本地尚未包含的提交时，直接运行 `git rebase origin/main`，解决冲突并验证后推送。

## 本地同步

- 测试开发中的新功能时，先同步到本机 CLI，再在 CLI 上验证功能。用户说“同步到 CLI”时也直接执行。
- 在仓库根目录运行 `node bin/dev-sync-cli.mjs`，将本地运行时改动同步到已安装的 CLI，报错时按错误排查。
- **严禁直接由 Orca / Agent 子进程（含 `IsDaemon: true` 托管任务）拉起 `dsh-tavern start/restart`**：否则进程会归属到 Agent/Orca 生命周期内，在会话空闲、结束或服务重启时被自动回收。必须通过系统服务管理器脱离调用者进程树启动：
  - **macOS（`launchd`）**：**严禁使用 `launchctl submit`**——它默认带 `OnDemand = false`（等价于 `KeepAlive = true`）且 `AbandonProcessGroup = false`，会导致 `dsh-tavern restart` 退出后每 10 秒被 `launchd` 循环重跑、不断杀旧进程并换新 token，使浏览器一直停在“正在重新连接”；而 `launchctl remove` 又会连带杀掉刚拉起的守护进程。必须用临时 plist 配合 `launchctl bootstrap` 显式声明 `RunAtLoad = true`、`KeepAlive = false`、`AbandonProcessGroup = true`（传 `PATH` 和 `HOME` 以保留 nvm / Node 路径）：
    ```bash
    PLIST="/tmp/com.dsh-tavern.cli-restart.plist"
    UID_NUM="$(id -u)"
    launchctl bootout "gui/$UID_NUM/com.dsh-tavern.cli-restart" 2>/dev/null || true
    cat > "$PLIST" <<EOF
    <?xml version="1.0" encoding="UTF-8"?>
    <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
    <plist version="1.0"><dict>
      <key>Label</key><string>com.dsh-tavern.cli-restart</string>
      <key>ProgramArguments</key><array>
        <string>/usr/bin/env</string><string>PATH=$PATH</string><string>HOME=$HOME</string>
        <string>dsh-tavern</string><string>restart</string>
      </array>
      <key>RunAtLoad</key><true/>
      <key>KeepAlive</key><false/>
      <key>AbandonProcessGroup</key><true/>
    </dict></plist>
    EOF
    launchctl bootstrap "gui/$UID_NUM" "$PLIST"
    ```
  - **Linux（`systemd`）**：`systemd-run --user --unit=dsh-tavern-cli-restart --collect --setenv=PATH="$PATH" -- dsh-tavern restart`（无 systemd 时改用 `setsid -f dsh-tavern restart </dev/null >/dev/null 2>&1`）。
  - **Windows**：通过独立于调用者 Job Object 的方式（如 `Start-Process` 或计划任务）启动，避免随 Agent 终端退出被回收。
- 触发重启后，稍等几秒再运行 `dsh-tavern status`（及必要时 `ps -o pid,ppid,pgid -p <PID>` 确认 `PPID=1`）验证服务进程存活、已脱离 Agent 进程树且端口可达；确认就绪后再清理一次性任务（macOS：`launchctl bootout "gui/$(id -u)/com.dsh-tavern.cli-restart" 2>/dev/null || true; rm -f /tmp/com.dsh-tavern.cli-restart.plist`，并复查 `dsh-tavern status` 确认同一 PID 仍存活）。

## 发布与 CDN

- 构建、更新安装入口或排查 CDN 时，查阅 [发布工作流](.github/workflows/publish-runtime-manifest.yml)。`runtime-archive-<分支>` 只放安装入口、清单和 `runtime.zip`，清单固定引用不可变的压缩包提交。修改入口时核对安装和应用内更新。验证入口与清单同批发布，文件字节数和 SHA-256 与清单一致。
- CDN 单包须小于 20,000,000 字节（含 NEXT 的 `.tgz`），分发树须小于 50,000,000 字节。超限先清理冗余产物，核对运行时和旧版安装器的引用，保留许可证及必需的运行文件，再验证 CDN 实际下载。
- CDN 滞后时查看工作流摘要，按限流提示用 [刷新脚本](.github/scripts/refresh-cdn.mjs) 重试分发分支，核对 CDN 清单的 `revision` 和压缩包下载。旧安装器仍读取源码分支时，通过新版安装入口迁移。
