# DSH Tavern

DSH Tavern 的长期目标是在现有酒馆内容生态上，发挥 Agent 能力，建立相对于酒馆的局部优势。

直接回答用户问的问题。不要说“不能确定”，“不能证明”，“不等于”之类的套话。

## Issue 与 PR

- Issue 中原因和修法明确的小问题，直接修复、跑相关测试、单独提交并推送。评论写明修复、提交和验证结果，随后关闭已解决的 issue。需求不清或有较大取舍时先确认。仍未解决则保持开启并说明阻碍。
- 用户要求查看或审查 PR 时，审查无问题、相关测试及必需检查通过且可合并后，直接合并到目标分支。还有问题时说明原因并保持开启。

## 提交与测试

- 有比较大的改动后自动提交。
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
- 同步完成后，用常驻守护方式运行 `dsh-tavern restart` 重启服务（避免单次命令退出时顺带回收 DSH 后台进程），再通过 `dsh-tavern status` 确认服务进程存活且端口可达。

## 发布与 CDN

- 构建、更新安装入口或排查 CDN 时，查阅 [发布工作流](.github/workflows/publish-runtime-manifest.yml)。`runtime-archive-<分支>` 只放安装入口、清单和 `runtime.zip`，清单固定引用不可变的压缩包提交。修改入口时核对安装和应用内更新。验证入口与清单同批发布，文件字节数和 SHA-256 与清单一致。
- CDN 单包须小于 20,000,000 字节（含 NEXT 的 `.tgz`），分发树须小于 50,000,000 字节。超限先清理冗余产物，核对运行时和旧版安装器的引用，保留许可证及必需的运行文件，再验证 CDN 实际下载。
- CDN 滞后时查看工作流摘要，按限流提示用 [刷新脚本](.github/scripts/refresh-cdn.mjs) 重试分发分支，核对 CDN 清单的 `revision` 和压缩包下载。旧安装器仍读取源码分支时，通过新版安装入口迁移。
