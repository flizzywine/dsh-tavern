/**
 * Tavern launcher — browser half.
 *
 * Adds one settings page that shows which profile this Harness is running, which
 * other profiles exist, and switches the app's profile directory to the one you
 * pick (or reverts that switch). All file work happens in the Host half.
 */
import React from 'react'
import { Alert, Badge, Button, Card, Inline, Input, Link, Stack, Text } from '@dsh-tavern/ui'

const h = React.createElement
/* global __PB_KIT_CSS__ */
const KIT_CSS = typeof __PB_KIT_CSS__ === 'string' ? __PB_KIT_CSS__ : ''

    /** Shared RPC channel owned by this plugin's Host half. */
    const CHANNEL = '/profile-bridge'
    const ACHIEVEMENT_UNLOCK_EVENT = 'dsh-tavern-achievements:unlocked'
    /** Locale namespace of this page. */
    const NS = 'profileBridge'

    const zh = {
      management: "DSH 酒馆安装管理",
      appDir: "酒馆程序目录",
      profileDir: "酒馆配置与依赖目录",
      dataDir: "酒馆专属数据目录",
      sharedHome: "原版 DSH / 共享目录（不移动）",
      relocate: "切换安装目录",
      uninstall: "删除 DSH 酒馆",
      destination: "新的安装目录（绝对路径）",
      destinationHint: "选择一个不存在或为空的独立目录，例如 D:\\DSH-Tavern；不能是当前目录的上级或子目录。",
      relocationScope: "迁移酒馆程序、酒馆配置与依赖，以及全部酒馆专属数据（包括会话和存储）。原版 DSH、共享设置、凭据、缓存和已有备份不会移动。旧位置保留兼容链接。",
      backupSpace: "为便于失败恢复，旧磁盘上的回滚备份会保留，不会自动删除；本操作不保证立即释放旧磁盘空间。",
      uninstallScope: "将停用酒馆注册，把酒馆程序和配置移入可恢复的隔离备份。原版 Profile 与当前宿主兼容时才会自动启用，否则请使用与原版资料兼容的宿主。原版 DSH、两份资料、备份和共享凭据都会保留。",
      reviewRelocate: "确认迁移 DSH 酒馆",
      reviewUninstall: "确认删除 DSH 酒馆（保留数据）",
      restartWarning: "请先保存工作。确认后桌面将正常退出，操作完成后重新打开；若取消退出，操作会超时且不修改安装。",
      confirmRelocate: "确认迁移并重启",
      confirmUninstall: "确认删除",
      cancel: "取消",
      unavailable: "当前安装不支持此操作；请检查安装状态和日志。",
      desktopOnly: "请在官方桌面中管理安装。",
      operationPending: "操作已排队，等待桌面退出；请勿重复提交。",
      lastOperationFailure: "上次操作失败",
      operationDone: "上次操作已完成。",
      updates: '酒馆版本与更新',
      versions: '酒馆版本',
      launcherVersion: '启动器',
      about: '关于 DSH Tavern',
      notices: '项目引用与免责声明',
      releases: '下载安装包',
      packageManaged: '当前版本由 NEXT 插件市场管理，请从插件市场更新。',
      confirmCliUpdate: '安装期间页面会短暂断开，人物卡、资料和对话数据会保留。确认继续？',
      manualRestart: '请手动重启 DSH Tavern。',
      achievements: '成就库',
      refreshAchievements: '刷新成就',
      refreshingAchievements: '正在检查存档…',
      achievementsAdded: '已补记 {count} 项成就。',
      noNewAchievements: '没有新的成就可补记。',
      achievementRefreshUnavailable: '请在「酒馆插件」中启用成就插件后重试。',
      achievementRefreshFailed: '刷新成就失败，请重试。',
      achievementCharacter: '人物卡',
      achievementTotalChars: '总字数',
      achievementStartedAt: '开始游玩',
      achievementReached: '游玩满',
      achievementMilestoneSuffix: '轮！',
      achievementMemento: 'DSH Tavern 游玩纪念',
      achievementMotto: '愿每一次游玩，都有星光作伴',
      achievementCharUnit: '字',
      installedBuild: '当前安装',
      latestBuild: '最新发布',
      unknownBuild: '构建未知',
      unchecked: '尚未检查',
      checkUpdate: '检查更新',
      checkingUpdate: '正在检查更新…',
      updateSource: '更新源',
      updateSourceAuto: '自动（优先 GitHub）',
      updateSourceGithub: '仅 GitHub 直连（不走 CDN）',
      updateSourceCdn: 'CDN 加速',
      offlineImport: '导入离线安装包',
      offlineUploading: '正在上传离线安装包…',
      offlineInspecting: '正在校验离线安装包…',
      offlineConfirmTitle: '确认离线安装包升级',
      offlineTargetBuild: '离线安装包版本',
      offlineUpgrade: '升级到新版本',
      offlineReinstall: '同版本修复重装',
      offlineDowngrade: '降级到旧版本',
      offlineDowngradeWarn: '注意：该离线安装包版本低于当前已安装版本，确认降级吗？',
      offlineCompatOk: '宿主兼容性检查通过',
      offlineDepsPure: '依赖未变化，可纯离线完成升级。',
      offlineDepsChanged: '此版本包含依赖变更，安装时将通过 npmmirror 镜像拉取变更依赖（不依赖 GitHub）。',
      offlineConfirmBtn: '确认升级',
      offlineDropHint: '支持直接拖拽 dsh-tavern-vX.Y.Z-offline.zip 到此处',
      updateAvailable: '发现新版本',
      upToDate: '已是最新版本',
      updateTavern: '更新酒馆',
      repairTavern: '修复安装',
      switchToUpdate: '请先切换到 DSH 酒馆，再在启动器中更新。',
      standaloneUpdate: '请在系统 PowerShell 运行 dsh-tavern stop --host desktop 停止独立后台，然后在官方 DeepSeek Harness 中切换到酒馆并更新。',
      updating: '正在更新酒馆…',
      cancelUpdate: '取消更新',
      cancellingUpdate: '正在取消更新…',
      updateBlocked: '正在等待安装进程安全停止。',
      updateFailed: '更新失败，请重试。',
      updateComplete: '酒馆已更新。',
      cliHost: '命令行版',
      cliUpdateUnavailable: '酒馆更新服务尚未加载。',
      cliUpdateHint: '安装完成后会自动重启酒馆服务，页面可能短暂断开。',
      cliUpdateComplete: '酒馆服务已重启。刷新页面即可加载新版界面。',
      desktopUpdateReady: '新版已准备好。请先保存工作，重启后会应用更新。',
      desktopUpdateQuit: '请从应用菜单或托盘退出 DeepSeek Harness，更新完成后会自动打开。',
      updateRestart: '更新已安装。请退出并重新打开 DeepSeek Harness 以应用更新。',
      updateRestartWindow: '更新已安装。请重启酒馆服务后重新打开酒馆。',
      section: '酒馆启动器',
      install: '安装酒馆',
      confirmInstall: '确认安装',
      replacesNext: '检测到旧版 NEXT 酒馆。安装会备份它的 Profile，并为官方版生成新的配置。酒馆专属数据将继续使用。',
      installHint: '酒馆会安装到独立的 tavern 配置。安装期间可以继续使用桌面，装好后可重启并切换到 DSH 酒馆。',
      installing: '正在准备安装酒馆…',
      copyLogs: '复制诊断日志',
      logsCopied: '日志已复制',
      copyLogsFailed: '复制失败，可以在「说明与日志」中选中日志并手动复制。',
      installDone: '酒馆安装完成。',
      explain: '切换当前使用的配置并重启，不改变下次启动的默认设置。',
      nextExplain: '通过 DSH NEXT 的 Profile 功能在原版 DSH 和 DSH 酒馆之间切换。',
      nextSwitchUnavailable: '当前窗口没有提供 NEXT 的 Profile 切换功能，请在 DSH NEXT 桌面应用中切换。',
      nextInstallHint: '请保存工作。确认后请从托盘退出 DSH NEXT，安装完成后会重新打开。',
      nextSwitchToUpdate: '请在原版 DSH 或酒馆配置中更新。',
      nextUpdateHint: '准备更新期间可以继续使用酒馆。新版准备好后，你可以选择何时重启。',
      nextUpdate: '准备更新',
      nextRepair: '准备修复',
      nextUpdateReady: '新版已准备好，程序和配置均已验证。保存工作后，重启 NEXT 即可切换。',
      nextUpdateRestarting: '正在退出 NEXT，切换后会自动打开。若窗口仍在，请从应用菜单或托盘退出。',
      nextRestartUpdate: '重启并应用更新',
      nextManage: '请在原版 DSH 或酒馆配置中删除酒馆。',
      nextUninstallWarning: '请先保存工作。确认后 NEXT 将退出，删除完成后会重新打开原版 DSH。',
      nextQuit: '请在两分钟内从应用菜单或托盘退出 NEXT。操作完成后会重新打开。',
      nextUninstallQuit: '请在两分钟内从应用菜单或托盘退出 NEXT。卸载后仅在原版配置兼容时自动打开。',
      startupTitle: '默认启动配置',
      startupInvalid: '无法读取默认启动配置。可重置为原版 DSH，当前窗口不受影响。',
      resetDefault: '重置默认配置',
      relaunchFailure: '桌面启动失败',
      startupOriginal: '下次从官方入口启动时打开原版 DSH。',
      startupTavern: '下次从官方入口启动时打开 DSH 酒馆。',
      startupHint: '设置或取消默认只影响下次启动，不切换或重启当前窗口。',
      setDefault: '默认打开酒馆',
      clearDefault: '取消默认打开酒馆',
      current: '当前配置',
      profileDesktop: '原版 DSH',
      profileTavern: 'DSH 酒馆',
      profileReader: 'DSH 阅读器',
      toOriginal: '重启并切换到原版 DSH',
      toTavern: '重启并切换到 DSH 酒馆',
      noTavern: '还没有装好 DSH 酒馆，装好后这里就能切过去。',
      noOriginal: '找不到原版 DSH 的备份，暂时切不回去。请看下面的「说明与日志」。',
      nextOriginalLinked: '原版 desktop Profile 当前是目录链接。请在官方 DeepSeek Harness 的「设置 → 酒馆启动器」切回原版 DSH，退出官方桌面后重新打开 NEXT。',
      nextOriginalUnavailable: '酒馆启动器无法切到原版 desktop Profile。请在 NEXT 的「桌面设置 → Profile」中检查 desktop 是否可用。',
      standalone: '这是 DSH 酒馆的独立窗口，原版 DSH 就是 DeepSeek Harness 本身，不用切换、不用重启。',
      openOriginal: '打开原版 DSH',
      restarting: '正在重启…',
      waitingQuit: '正在重启，等待桌面退出。如果已在确认框中取消退出，请取消切换。',
      cancelSwitch: '取消切换',
      cancellingSwitch: '正在取消切换…',
      switchCancelled: '已取消切换，当前配置保持不变。',
      damagedTavern: '酒馆配置或启动器不完整，请先修复酒馆安装。',
      quitHint: '请从托盘退出桌面版，切换完成后会自动重新打开（两分钟内有效）。',
      loading: '读取中…',
      cliHint: '当前不是桌面版。命令行用户直接用 dsh --profile <名称> 选择即可。',
      failure: '操作失败',
      lastFailure: '上次切换失败',
      recoveryRequired: '切换结果需要人工确认，请勿再次切换；请检查日志中的入口和备份路径，必要时恢复原入口。',
      logLocation: '日志：',
      more: '说明与日志',
      shortcut: '添加桌面快捷方式',
      shortcutHint: '可以手动添加「DSH 酒馆」桌面快捷方式，方便直接打开酒馆。',
      shortcutDone: '已添加到桌面：',
      shortcutExists: '桌面上已经有了：',
      logEmpty: '（还没有日志）',
      why: '桌面版固定读取 profiles/desktop。切换到 DSH 酒馆时，会把当前入口链接到 profiles/tavern（Windows 用 junction，macOS/Linux 用符号链接）；原版配置先备份为 desktop.fresh-*，切回原版时恢复。切换需要桌面版先退出：重启走正常退出流程，有任务时会先请你确认。Windows 目录持续被占用时，请关闭占用目录的程序后重试。启动器不会强制结束后台任务。',
    }
    const en = {
      management: "DSH Tavern installation",
      appDir: "Tavern application directory",
      profileDir: "Tavern profile and dependencies",
      dataDir: "Tavern-owned data directory",
      sharedHome: "Original DSH / shared directory (not moved)",
      relocate: "Change installation directory",
      uninstall: "Remove DSH Tavern",
      destination: "New installation directory (absolute path)",
      destinationHint: "Choose an absent or empty separate directory, such as D:\\DSH-Tavern; it must not contain or be inside the current directory.",
      relocationScope: "Moves Tavern application files, profile and dependencies, and all Tavern-owned data (including sessions and storage). Original DSH, shared settings, credentials, caches, and existing backups stay in place. Compatibility links remain at the old paths.",
      backupSpace: "Rollback backups remain on the old disk and are not deleted automatically. This operation does not guarantee immediate disk-space savings.",
      uninstallScope: "Disables Tavern registration and moves Tavern application and profile files to recoverable backups. The original Profile is enabled automatically only if the current host can read it. If needed, use a host compatible with the original data. Original DSH, both sets of user data, backups, and shared credentials are kept.",
      reviewRelocate: "Review DSH Tavern relocation",
      reviewUninstall: "Review DSH Tavern removal (keep data)",
      restartWarning: "Save your work first. Confirmation requests a normal Desktop quit, then reopens it after the operation. Cancelling quit causes a timeout without changing the installation.",
      confirmRelocate: "Confirm migration and restart",
      confirmUninstall: "Confirm removal",
      cancel: "Cancel",
      unavailable: "This installation cannot be managed here. Check installation status and logs.",
      desktopOnly: "Manage this installation in the official Desktop app.",
      operationPending: "Operation queued; waiting for Desktop to exit. Do not submit again.",
      lastOperationFailure: "The last operation failed",
      operationDone: "The last operation completed.",
      updates: 'Tavern version and updates',
      versions: 'Tavern versions',
      launcherVersion: 'Launcher',
      about: 'About DSH Tavern',
      notices: 'References and legal notice',
      releases: 'Download packages',
      packageManaged: 'This version is managed by the NEXT plugin market. Check for updates there.',
      confirmCliUpdate: 'The page will briefly disconnect during installation. Cards, resources and conversations will be kept. Continue?',
      manualRestart: 'Restart DSH Tavern manually.',
      achievements: 'Achievements',
      refreshAchievements: 'Refresh achievements',
      refreshingAchievements: 'Checking saves…',
      achievementsAdded: 'Added {count} to the achievement library.',
      noNewAchievements: 'No new achievements found.',
      achievementRefreshUnavailable: 'Enable the achievement plugin in Tavern Plugins, then try again.',
      achievementRefreshFailed: 'Could not refresh achievements. Try again.',
      achievementCharacter: 'Character card',
      achievementTotalChars: 'Total characters',
      achievementStartedAt: 'Started playing',
      achievementReached: 'Reached',
      achievementMilestoneSuffix: 'rounds!',
      achievementMemento: 'DSHTavern Memento',
      achievementCharUnit: 'characters',
      installedBuild: 'Installed build',
      latestBuild: 'Latest release',
      unknownBuild: 'Unknown build',
      unchecked: 'Not checked yet',
      checkUpdate: 'Check for updates',
      checkingUpdate: 'Checking for updates…',
      updateSource: 'Update source',
      updateSourceAuto: 'Auto (GitHub first)',
      updateSourceGithub: 'GitHub direct only (no CDN)',
      updateSourceCdn: 'CDN mirror',
      offlineImport: 'Import offline package',
      offlineUploading: 'Uploading offline package…',
      offlineInspecting: 'Verifying offline package…',
      offlineConfirmTitle: 'Confirm offline package upgrade',
      offlineTargetBuild: 'Package build',
      offlineUpgrade: 'Upgrade',
      offlineReinstall: 'Reinstall / repair',
      offlineDowngrade: 'Downgrade',
      offlineDowngradeWarn: 'Warning: this package is older than the currently installed version. Continue?',
      offlineCompatOk: 'Host compatibility verified',
      offlineDepsPure: 'Dependencies unchanged — upgrade runs completely offline.',
      offlineDepsChanged: 'Dependencies changed — pnpm will fetch updated packages from the npm mirror (no GitHub access required).',
      offlineConfirmBtn: 'Confirm upgrade',
      offlineDropHint: 'Or drag and drop dsh-tavern-vX.Y.Z-offline.zip here',
      updateAvailable: 'Update available',
      upToDate: 'Already up to date',
      updateTavern: 'Update Tavern',
      repairTavern: 'Repair installation',
      switchToUpdate: 'Switch to DSH Tavern, then update from the launcher.',
      standaloneUpdate: 'Run dsh-tavern stop --host desktop in PowerShell, then switch to Tavern in the official DeepSeek Harness app and update.',
      updating: 'Updating Tavern…',
      cancelUpdate: 'Cancel update',
      cancellingUpdate: 'Cancelling update…',
      updateBlocked: 'Waiting for the installer to stop safely.',
      updateFailed: 'Update failed. Please try again.',
      updateComplete: 'Tavern was updated.',
      cliHost: 'Command-line edition',
      cliUpdateUnavailable: 'The Tavern update service has not loaded.',
      cliUpdateHint: 'Tavern restarts automatically after installation. This page may briefly disconnect.',
      cliUpdateComplete: 'The Tavern service restarted. Refresh this page to load the updated interface.',
      desktopUpdateReady: 'The update is ready. Save your work, then restart to apply it.',
      desktopUpdateQuit: 'Quit DeepSeek Harness from the app menu or tray. It will reopen after the update.',
      updateRestart: 'The update is installed. Quit and reopen DeepSeek Harness to apply it.',
      updateRestartWindow: 'The update is installed. Restart the Tavern service and reopen this window.',
      section: 'Tavern Launcher',
      install: 'Install Tavern',
      confirmInstall: 'Confirm installation',
      replacesNext: 'The installer will back up the existing NEXT Tavern profile, create a profile for official Desktop, and reuse Tavern data.',
      installHint: 'Tavern gets its own profile. You can keep using Desktop during installation. When it finishes, you can restart and switch to DSH Tavern.',
      installing: 'Preparing Tavern installation…',
      copyLogs: 'Copy diagnostic log',
      logsCopied: 'Log copied',
      copyLogsFailed: 'Could not copy automatically. Select the log under Help and logs to copy it.',
      installDone: 'Tavern installation complete.',
      explain: 'Switch the current profile and restart without changing the next-launch default.',
      nextExplain: 'Use DSH NEXT Profiles to switch between original DSH and DSH Tavern.',
      nextSwitchUnavailable: 'Profile switching is unavailable in this window. Switch profiles in the DSH NEXT desktop app.',
      nextInstallHint: 'Save your work. After confirming, quit DSH NEXT from the tray. It reopens after installation.',
      nextSwitchToUpdate: 'Update from the original DSH or Tavern Profile.',
      nextUpdateHint: 'Keep using Tavern while the update is prepared. Choose when to restart once it is ready.',
      nextUpdate: 'Prepare update',
      nextRepair: 'Prepare repair',
      nextUpdateReady: 'The new version and profile have been verified. Save your work and restart NEXT to switch.',
      nextUpdateRestarting: 'NEXT is closing and will reopen after switching. If the window stays open, quit from the menu or tray.',
      nextRestartUpdate: 'Restart and apply update',
      nextManage: 'Remove Tavern from the original DSH or Tavern Profile.',
      nextUninstallWarning: 'Save your work first. NEXT will quit after confirmation and reopen in original DSH when removal finishes.',
      nextQuit: 'Quit NEXT from the app menu or tray within two minutes. It reopens after the operation.',
      nextUninstallQuit: 'Quit NEXT from the app menu or tray within two minutes. It reopens after removal if the original Profile is compatible.',
      startupTitle: 'Default startup profile',
      startupInvalid: 'The startup preference could not be read. Reset it to original DSH without switching this window.',
      resetDefault: 'Reset startup profile',
      relaunchFailure: 'Desktop could not start',
      startupOriginal: 'The next fresh launch opens original DSH.',
      startupTavern: 'The next fresh launch opens DSH Tavern.',
      startupHint: 'Changing this setting affects the next launch, without switching or restarting this window.',
      setDefault: 'Open Tavern by default',
      clearDefault: 'Cancel Tavern default',
      current: 'Current profile',
      profileDesktop: 'Original DSH',
      profileTavern: 'DSH Tavern',
      profileReader: 'DSH Reader',
      toOriginal: 'Restart and switch to original DSH',
      toTavern: 'Restart and switch to DSH Tavern',
      noTavern: 'DSH Tavern is not installed yet; once it is, you can switch from here.',
      noOriginal: 'The original DSH backup is missing, so switching back is not possible right now. See "Details and log" below.',
      nextOriginalLinked: 'The original desktop Profile is currently a directory link. In the official DeepSeek Harness, use Settings → Tavern Launcher to switch back to original DSH, then quit that app and reopen NEXT.',
      nextOriginalUnavailable: 'The Tavern launcher cannot switch to the original desktop Profile. Check whether desktop is available under Desktop Settings → Profile in NEXT.',
      standalone: 'This is the standalone DSH Tavern window. The original DSH is DeepSeek Harness itself; no switch or restart needed.',
      openOriginal: 'Open original DSH',
      restarting: 'Restarting…',
      waitingQuit: 'Waiting for Desktop to quit. If you dismissed the quit prompt, cancel the switch here.',
      cancelSwitch: 'Cancel switch',
      cancellingSwitch: 'Cancelling switch…',
      switchCancelled: 'Switch cancelled. Your profile is unchanged.',
      damagedTavern: 'The Tavern profile or launcher is incomplete. Repair the installation before switching.',
      quitHint: 'Quit Desktop from the tray; it reopens by itself after the switch (valid for two minutes).',
      loading: 'Loading…',
      cliHint: 'This is not the Desktop app. Command-line users can pick one with dsh --profile <name>.',
      failure: 'Failed',
      lastFailure: 'The last switch failed',
      recoveryRequired: 'This switch needs manual inspection. Do not switch again; check the entry and backup paths in the log, and restore the original entry if needed.',
      logLocation: 'Log: ',
      more: 'Details and log',
      shortcut: 'Add desktop shortcut',
      shortcutHint: 'Add a desktop shortcut if you want to open DSH Tavern directly from your desktop.',
      shortcutDone: 'Added to the desktop: ',
      shortcutExists: 'Already on the desktop: ',
      logEmpty: '(no log yet)',
      why: 'Desktop always reads profiles/desktop. Switching the current profile to DSH Tavern links it to profiles/tavern (a junction on Windows, a symlink elsewhere); the original is first backed up as desktop.fresh-* and restored when you switch back. Desktop has to exit first: restarting is a normal quit that asks for confirmation when tasks are running. If a Windows directory stays busy, close the programs using it and retry. The launcher will not force background tasks to quit.',
    }

    /** Scoped layout stylesheet; visual tokens and controls come from @dsh-tavern/ui. */
    const CSS = `
@import url('/profile-bridge/achievement-art.css');
.pb { display: grid; gap: 16px; font-size: 13px; line-height: 1.6; color: var(--dsh-ui-text, inherit); width: 100%; max-width: 640px; min-width: 0; padding: 16px 16px 20px; }
.pb * { box-sizing: border-box; }
.pb-head { display: flex; align-items: center; gap: 12px; }
.pb-brand { display: grid; gap: 2px; min-width: 0; }
.pb-logo { display: block; flex: none; }
.pb-title { margin: 0; font-size: 17px; font-weight: 600; }
.pb-sub { margin: 0; color: var(--dsh-ui-text-secondary); font-size: 12.5px; }
.pb-bar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; background: var(--dsh-ui-accent-soft); border-color: var(--dsh-ui-accent-border); }
.pb-bar-text { flex: 1; min-width: 0; }
.pb-shortcut { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.pb-shortcut .pb-sub { margin: 0; }
.pb-done { margin: 4px 0 0; font-size: 12px; color: var(--dsh-ui-success); word-break: break-all; }
.pb-management { display: grid; gap: 10px; min-width: 0; }
.pb-management.pb-drop-active { border-color: var(--dsh-ui-accent); background: var(--dsh-ui-accent-soft); }
.pb-management h3, .pb-management p { margin: 0; }
.pb-builds { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 6px 12px; align-items: center; margin: 0; }
.pb-builds dt { color: var(--dsh-ui-text-secondary); }
.pb-builds dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
.pb-builds a { color: var(--dsh-ui-accent); text-decoration: none; }
.pb-builds a:hover { text-decoration: underline; }
.pb-select { height: 28px; padding: 0 8px; border: 1px solid var(--dsh-ui-border-strong); border-radius: var(--dsh-ui-radius-sm, 6px); background: var(--dsh-ui-surface-raised); color: var(--dsh-ui-text); font: inherit; font-size: 12.5px; max-width: 100%; }
.pb-management-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.pb-host-compatibility { margin-top: 4px; }
.pb-host-compatibility[role="alert"] { color: var(--dsh-ui-error); }
.pb-management progress { width: 100%; accent-color: var(--dsh-ui-accent); }
.pb-paths { margin: 0; display: grid; gap: 4px; min-width: 0; }
.pb-paths dt { color: var(--dsh-ui-text-secondary); font-size: 12px; }
.pb-paths dd { margin: 0 0 6px; overflow-wrap: anywhere; font-family: var(--dsh-ui-font-mono, ui-monospace, monospace); font-size: 12px; }
.pb-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.pb-review { display: grid; gap: 10px; border-top: 1px solid var(--dsh-ui-border); padding-top: 12px; }
.pb-fold summary { list-style: none; cursor: pointer; color: var(--dsh-ui-text-secondary); font-size: 12px; user-select: none; }
.pb-fold summary::-webkit-details-marker { display: none; }
.pb-fold summary::before { content: '›'; display: inline-block; width: 12px; transition: transform .15s; }
.pb-fold[open] summary::before { transform: rotate(90deg); }
.pb-fold summary:hover { color: var(--dsh-ui-text); }
.pb-fold p { margin: 6px 0; color: var(--dsh-ui-text-secondary); font-size: 12px; }
.pb-achievement-library { display: grid; gap: 12px; min-width: 0; }
.pb-achievement-library h3 { margin: 0; font-size: 14px; font-weight: 600; }
.pb-achievement-header { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.pb-achievements { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr)); gap: 14px; margin: 0; padding: 0; list-style: none; }
.pb-achievement-card { min-width: 0; width: 100%; max-width: 290px; aspect-ratio: 3 / 4; }
.pb-pre { margin: 0; padding: 10px 12px; border-radius: var(--dsh-ui-radius-md, 8px); background: var(--dsh-ui-surface); border: 1px solid var(--dsh-ui-border); max-height: 200px; overflow: auto; font: 12px/1.5 var(--dsh-ui-font-mono, ui-monospace, monospace); white-space: pre-wrap; word-break: break-all; }
.pb-link-btn { display: inline-flex; align-items: center; height: 28px; padding: 0 10px; border: 1px solid var(--dsh-ui-border-strong); border-radius: var(--dsh-ui-radius-sm, 6px); color: var(--dsh-ui-text); text-decoration: none; font-size: 12.5px; }
.pb-link-btn:hover { background: var(--dsh-ui-hover); }
`

    /** Describe one RPC failure for display. */
    function describeFailure(error) {
      if (error === undefined || error === null) return 'unknown error'
      return typeof error.message === 'string' ? error.message : String(error)
    }

    /** The menu names this page by side at once: the Tavern client marks a page that loaded it. */
    const inTavern = () => window.__dshTavernLoaded === true

    const updateInProgress = phase => ['running', 'cancelling', 'blocked'].includes(phase)

    function renderBuild(t, version, commit) {
      return h(React.Fragment, null,
        version && version !== 'unknown' ? `v${version} · ` : null,
        /^[0-9a-f]{40}$/i.test(commit || '')
          ? h('a', { href: `https://github.com/flizzywine/dsh-tavern/commit/${commit}`, target: '_blank', rel: 'noreferrer', title: commit }, h('code', null, commit.slice(0, 8)))
          : t('unknownBuild'))
    }

    function AchievementCard({ tier, t }) {
      const number = value => Number.isSafeInteger(value) && value >= 0 ? value.toLocaleString() : '—'
      const date = value => value ? new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' })
        .format(value).replaceAll('-', '.') : '—'
      const unlocked = tier.unlockedAt ? new Date(tier.unlockedAt) : null
      const chars = number(tier.contextChars)
      const motto = t('achievementMotto')
      const fields = [
        ['name', 'achievementCharacter', tier.cardName || '—'],
        ['words', 'achievementTotalChars', chars === '—' ? chars : chars + ' ' + t('achievementCharUnit')],
        ['date', 'achievementStartedAt', date(tier.startedAt)],
      ]
      return h('li', { className: 'pb-achievement-card achievement-art', 'data-tier': tier.id },
        tier.cover ? h('img', { className: 'achievement-art-cover', src: tier.cover, alt: '', draggable: false }) : null,
        motto !== 'achievementMotto' ? h('span', { className: 'achievement-art-motto', 'aria-hidden': 'true' }, motto) : null,
        h('img', { className: 'achievement-art-medal', src: '/profile-bridge/achievement-medal.webp', alt: '', draggable: false }),
        h('div', { className: 'achievement-art-stars', 'aria-hidden': 'true' },
          Array.from({ length: 6 }, (_, i) => h('span', { key: i }))),
        h('span', { className: 'achievement-art-badge', 'aria-hidden': 'true' }, tier.rounds),
        h('div', { className: 'achievement-art-pills' }, fields.map(([icon, label, value]) =>
          h('div', { className: 'achievement-art-pill', key: icon, 'data-stat': icon },
            h('span', { className: 'achievement-art-icon', 'data-icon': icon, 'aria-hidden': 'true' }),
            h('span', { className: 'achievement-art-pill-label' }, t(label)),
            h('b', { className: 'achievement-art-pill-value', title: icon === 'name' ? value : undefined }, value)))),
        h('div', { className: 'achievement-art-result' },
          h('div', { className: 'achievement-art-sticker' },
            t('achievementReached') + ' ', h('b', null, tier.rounds), ' ' + t('achievementMilestoneSuffix')),
          h('strong', { className: 'achievement-art-title' }, tier.title)),
        h('div', { className: 'achievement-art-footer' }, t('achievementMemento'),
          unlocked ? h(React.Fragment, null, ' · ', h('time', { dateTime: unlocked.toISOString() }, date(unlocked))) : null))
    }

    function AchievementLibrary({ call, refreshAchievements, t }) {
      const [earned, setEarned] = React.useState([])
      const [refresh, setRefresh] = React.useState(null)
      const request = React.useRef(0)
      const loadEarned = React.useCallback(async () => {
        const current = ++request.current
        const result = await call('achievements', {})
        if (result?.ok !== true || !Array.isArray(result.value)) throw new Error(describeFailure(result?.error))
        if (current === request.current) setEarned(result.value.filter(tier => tier.earned === true))
      }, [call])

      React.useEffect(() => {
        const onUnlock = () => { void loadEarned().catch(() => {}) }
        window.addEventListener(ACHIEVEMENT_UNLOCK_EVENT, onUnlock)
        onUnlock()
        return () => {
          request.current++
          window.removeEventListener(ACHIEVEMENT_UNLOCK_EVENT, onUnlock)
        }
      }, [loadEarned])

      async function refreshFromSaves() {
        setRefresh({ busy: true })
        try {
          const { added } = await refreshAchievements()
          await loadEarned()
          setRefresh({ added })
        } catch (error) {
          setRefresh({ error: error?.code === 'TAVERN_PLUGIN_NOT_FOUND' ? 'achievementRefreshUnavailable' : 'achievementRefreshFailed' })
        }
      }

      if (!earned.length && !refreshAchievements) return null
      return h('section', { className: 'pb-achievement-library', 'aria-label': t('achievements') },
        h('div', { className: 'pb-achievement-header' },
          h('h3', null, t('achievements')),
          refreshAchievements ? h(Button, { type: 'button', size: 'sm', variant: 'outline', disabled: refresh?.busy,
            onClick: () => void refreshFromSaves() }, t(refresh?.busy ? 'refreshingAchievements' : 'refreshAchievements')) : null),
        refresh?.error ? h(Alert, { tone: 'error', role: 'alert' }, t(refresh.error)) : null,
        refresh?.added !== undefined ? h(Text, { as: 'p', variant: 'caption', tone: 'secondary', role: 'status' },
          refresh.added ? t('achievementsAdded').replace('{count}', refresh.added) : t('noNewAchievements')) : null,
        earned.length ? h('ul', { className: 'pb-achievements' }, earned.map((tier, index) => h(AchievementCard, { key: [tier.id, tier.chatId || tier.cardPath || tier.cardName || '', tier.unlockedAt || index].join(':'), tier, t }))) : null)
    }

    /** @param {{ t: Function, rpcCall: Function }} props */
    function ProfileBridgeSettings(props) {
      const t = props.t
      const call = props.rpcCall
      const [status, setStatus] = React.useState(null)
      const [failure, setFailure] = React.useState(null)
      const [applied, setApplied] = React.useState(null)
      const [cancellingStamp, setCancellingStamp] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const actionInFlight = React.useRef(false)
      const [managementAction, setManagementAction] = React.useState(null)
      const [destination, setDestination] = React.useState('')
      const [logCopy, setLogCopy] = React.useState('')
      const [update, setUpdate] = React.useState(null)
      const [updateAction, setUpdateAction] = React.useState('')
      const [updateFailure, setUpdateFailure] = React.useState('')
      const [offlineReview, setOfflineReview] = React.useState(null)
      const [offlineDragOver, setOfflineDragOver] = React.useState(false)
      const offlineInputRef = React.useRef(null)
      const [aboutOpen, setAboutOpen] = React.useState(false)
      const { AboutModal, HostCompatibility } = props.tavernLauncherUi ?? {}
      const diagnosticLog = [status?.logTail?.trim(), status?.transcriptTail?.trim()].filter(Boolean).join('\n\n')
      async function copyLogs() {
        const nav = typeof window !== 'undefined' ? window.navigator : null
        if (nav?.clipboard && typeof nav.clipboard.writeText === 'function') {
          try {
            await nav.clipboard.writeText(diagnosticLog)
            setLogCopy('logsCopied')
            return
          } catch {}
        }
        const doc = typeof window !== 'undefined' ? window.document : null
        if (doc?.body && typeof doc.execCommand === 'function') {
          let area = null
          try {
            area = doc.createElement('textarea')
            area.value = diagnosticLog
            area.setAttribute('readonly', '')
            area.style.position = 'fixed'
            area.style.top = '-9999px'
            area.style.left = '-9999px'
            area.style.opacity = '0'
            doc.body.appendChild(area)
            if (typeof area.focus === 'function') area.focus({ preventScroll: true })
            area.select()
            if (typeof area.setSelectionRange === 'function') area.setSelectionRange(0, diagnosticLog.length)
            if (doc.execCommand('copy')) {
              setLogCopy('logsCopied')
              return
            }
          } catch {} finally {
            if (area) area.remove()
          }
        }
        setLogCopy('copyLogsFailed')
      }

      React.useEffect(() => {
        let alive = true
        call('status', {}).then((result) => {
          if (!alive) return
          if (result?.ok === true) setStatus(result.value)
          else setFailure(describeFailure(result?.error))
        }, (error) => { if (alive) setFailure(describeFailure({ message: error?.message ?? String(error) })) })
        return () => { alive = false }
      }, [call])

      // A quit can be cancelled or time out without closing this page. Keep the
      // durable result visible in that case, as well as after the app reopens.
      const pending = status?.lastResult?.status === 'pending'
      const next = status?.host === 'next'
      const switchPending = pending && !next && ['link', 'unlink'].includes(status.lastResult.mode) && !!status.lastResult.stamp
      const pendingSwitch = switchPending ? status.lastResult.stamp : undefined
      const cancellingSwitch = switchPending && cancellingStamp === pendingSwitch
      React.useEffect(() => {
        if (!pending) return
        let alive = true
        let timer
        // The worker checks cancellation every 150 ms. Look for its confirmation
        // promptly, then back off if the desktop is no longer responding.
        let interval = cancellingSwitch ? 200 : 1500
        const refresh = async () => {
          try {
            const result = await call('status', pendingSwitch ? { pendingSwitch } : {})
            if (!alive) return
            if (result?.ok === true && result.value?.lastResult) {
              const { lastResult, progressOnly } = result.value
              if (progressOnly) {
                setStatus(previous => {
                  const current = previous.lastResult
                  if (current?.stamp !== lastResult.stamp || current.status !== 'pending'
                      || lastResult.closesApp === undefined || current.closesApp === lastResult.closesApp) return previous
                  return { ...previous, lastResult }
                })
              } else {
                setStatus(result.value)
              }
              if (['failed', 'succeeded', 'cancelled'].includes(lastResult.status)) {
                setApplied(null)
                setFailure(null)
                return
              }
              if (pendingSwitch && lastResult.stamp !== pendingSwitch) setApplied(null)
            }
          } catch { /* Desktop may be between stopping and restarting. */ }
          interval = Math.min(interval * 2, 1500)
          if (alive) timer = setTimeout(refresh, interval)
        }
        timer = setTimeout(refresh, interval)
        return () => { alive = false; clearTimeout(timer) }
      }, [call, pending, pendingSwitch, cancellingSwitch])
      const lastFailure = status?.lastResult?.status === 'failed' ? status.lastResult : null
      const installDone = status?.lastResult?.status === 'succeeded' && status.lastResult.mode === 'install'

      const cli = status?.host === 'cli'
      const nextUpdatePreparation = pending ? status.nextUpdatePreparation : undefined
      const manualQuitPending = switchPending && !cancellingSwitch && (status.lastResult.closesApp ?? applied?.closesApp) === false
      const current = next ? status.activeName : status?.linkTargetName ?? (inTavern() ? 'tavern' : 'desktop')
      const standalone = status?.desktopApp === false
      const ready = (name) => (status?.profiles ?? []).some((profile) => {
        const bundles = profile.bundles ?? []
        return profile.name === name && profile.hasNodeModules && (!next || !profile.isLink) && !bundles.includes('dsh-tavern-bundle')
          && profile.hasBridge === true
      })
      const destinations = [
        { name: 'desktop', label: 'profileDesktop', action: 'toOriginal', ready: next ? ready('desktop') : !status?.backupError && (status?.backups ?? []).length > 0 },
        { name: 'tavern', label: 'profileTavern', action: 'toTavern', ready: ready('tavern') },
      ]
      const currentLabel = current === 'reader' ? 'profileReader' : destinations.find(({ name }) => name === current)?.label
      const options = destinations.filter(({ name, ready }) => name !== current && ready)
      let originalUnavailable = 'noOriginal'
      if (next) {
        const desktopIsLink = status.profiles?.some(profile => profile.name === 'desktop' && profile.isLink)
        originalUnavailable = desktopIsLink ? 'nextOriginalLinked' : 'nextOriginalUnavailable'
      }
      const tavernUnavailable = status?.profiles?.some(profile => profile.name === 'tavern') ? 'damagedTavern' : 'noTavern'
      const blocked = !switchPending && options.length === 0 && !status?.installAvailable
        ? current === 'desktop' ? t(tavernUnavailable) : status?.backupError || t(originalUnavailable)
        : null

      function switchStatus() {
        if (cancellingSwitch) return t('cancellingSwitch')
        if (switchPending) return t(manualQuitPending ? 'quitHint' : 'waitingQuit')
        const mode = status?.lastResult?.mode
        if (next && pending && !nextUpdatePreparation) return t(mode === 'uninstall' ? 'nextUninstallQuit' : 'nextQuit')
        if (mode !== 'install' && (pending || applied)) return t(applied?.closesApp === false ? 'quitHint' : 'restarting')
        return `${t('current')} · ${currentLabel ? t(currentLabel) : current}`
      }

      const [shortcut, setShortcut] = React.useState(null)
      async function addShortcut() {
        setBusy(true)
        setFailure(null)
        try {
          const result = await call('shortcut', {})
          if (result?.ok === true) setShortcut(result.value)
          else setFailure(describeFailure(result?.error))
        } catch (error) {
          setFailure(describeFailure({ message: error?.message ?? String(error) }))
        } finally {
          setBusy(false)
        }
      }

      async function openOriginal() {
        setFailure(null)
        try {
          const result = await call('openOriginal', {})
          if (result?.ok !== true) setFailure(describeFailure(result?.error))
        } catch (error) {
          setFailure(describeFailure({ message: error?.message ?? String(error) }))
        }
      }

      async function changeDefault(profile) {
        if (actionInFlight.current || busy || pending || updateInProgress(update?.phase)) return
        actionInFlight.current = true
        setBusy(true)
        setFailure(null)
        try {
          const result = await call('set-default', { profile })
          if (result?.ok === true) setStatus(previous => ({ ...previous, defaultProfile: result.value.defaultProfile, defaultProfileError: undefined }))
          else setFailure(describeFailure(result?.error))
        } catch (error) {
          setFailure(describeFailure(error))
        } finally {
          actionInFlight.current = false
          setBusy(false)
        }
      }

      async function cancelSwitch() {
        if (!switchPending || cancellingSwitch || actionInFlight.current) return
        actionInFlight.current = true
        const { stamp } = status.lastResult
        setCancellingStamp(stamp)
        setFailure(null)
        try {
          const result = await call('cancel-switch', { stamp })
          if (result?.ok !== true) {
            if (result?.error?.code === 'switch-expired') {
              try {
                const fresh = await call('status', {})
                if (fresh?.ok === true && fresh.value?.lastResult && ['failed', 'succeeded', 'cancelled'].includes(fresh.value.lastResult.status)) {
                  setStatus(fresh.value)
                  setApplied(null)
                  setFailure(null)
                  setCancellingStamp(null)
                  return
                }
              } catch {}
            }
            throw new Error(describeFailure(result?.error))
          }
        } catch (error) {
          setCancellingStamp(null)
          setFailure(describeFailure(error))
        } finally {
          actionInFlight.current = false
        }
      }

      async function apply(target) {
        if (actionInFlight.current || busy || (pending && !manualQuitPending) || updateInProgress(update?.phase) || lastFailure?.recoveryRequired) return
        actionInFlight.current = true
        setBusy(true)
        setFailure(null)
        try {
          if (next) {
            if (typeof window.desktopNext?.command !== 'function') throw new Error(t('nextSwitchUnavailable'))
            const check = await call('check-next-switch', { target })
            if (check?.ok !== true) throw new Error(describeFailure(check?.error))
            const token = check.value.token
            try {
              const start = await call('start-next-switch', { token })
              if (start?.ok !== true) throw new Error(describeFailure(start?.error))
              await window.desktopNext.command({ type: 'switch', name: check.value.target })
            } finally {
              try { await call('release-next-switch', { token }) } catch {}
            }
            return
          }
          const result = target === 'desktop' ? await call('unlink', {}) : await call('link', { target })
          if (result?.ok === true) {
            setApplied(result.value ?? {})
            setStatus(previous => ({ ...previous, lastResult: { status: 'pending', mode: target === 'desktop' ? 'unlink' : 'link', stamp: result.value?.stamp, closesApp: result.value?.closesApp } }))
          }
          else setFailure(describeFailure(result?.error))
        } catch (error) {
          setFailure(describeFailure({ message: error?.message ?? String(error) }))
        } finally {
          actionInFlight.current = false
          setBusy(false)
        }
      }

      const title = t('section')
      const isDesktop = !cli && (status?.appKind === 'desktop' || status?.desktopTavernWindow === true)
      const installation = status?.installation
      const showUpdates = cli || (isDesktop && (status?.desktopApp === true || status?.desktopTavernWindow === true) && installation?.available && !status?.installAvailable)
      const updateUnavailable = cli && !status.updateSupported
      const packageManaged = update?.pluginManaged === true || update?.phase === 'package-managed'
      const updating = updateInProgress(update?.phase)
      const nextManagementUnavailable = next && !['desktop', 'tavern'].includes(current)
      const managementBlocked = !isDesktop || status?.desktopApp !== true || nextManagementUnavailable || !installation?.available || busy || pending || !!updateAction || updating || Boolean(lastFailure?.recoveryRequired)
      React.useEffect(() => {
        if (!showUpdates || updateUnavailable || updateAction) return
        let alive = true, timer
        const refresh = async () => {
          try {
            const result = await call('update-status', {})
            if (!alive) return
            if (result?.ok !== true) throw new Error(describeFailure(result?.error))
            setUpdate(result.value)
            if (updating && !updateInProgress(result.value.phase)) setUpdateFailure('')
          } catch (error) {
            // An update may briefly make its installation files unavailable.
            // Keep polling its durable result, and never repeat the write request.
            if (alive && !updating) setUpdateFailure(describeFailure(error))
          }
          if (alive && updating) timer = setTimeout(refresh, 1500)
        }
        if (updating) timer = setTimeout(refresh, 1500)
        else void refresh()
        return () => { alive = false; clearTimeout(timer) }
      }, [call, showUpdates, updateUnavailable, updating, updateAction])
      async function changeUpdateSource(source) {
        if (actionInFlight.current || busy || pending || managementAction || lastFailure?.recoveryRequired) return
        actionInFlight.current = true
        setUpdateAction('set-update-source')
        setUpdateFailure('')
        try {
          const result = await call('set-update-source', { source })
          if (result?.ok !== true) throw new Error(describeFailure(result?.error))
          setUpdate(result.value)
        } catch (error) {
          setUpdateFailure(describeFailure(error))
        } finally {
          actionInFlight.current = false
          setUpdateAction('')
        }
      }
      async function applyUpdate(endpoint) {
        if (actionInFlight.current || busy || pending || managementAction || lastFailure?.recoveryRequired) return
        if (cli && endpoint === 'start-update' && !window.confirm(t('confirmCliUpdate'))) return
        actionInFlight.current = true
        setUpdateAction(endpoint)
        setUpdateFailure('')
        // The CLI can stop serving before the start receipt reaches the browser.
        // Keep reading status after a lost response without repeating the write.
        const restartingCli = cli && endpoint === 'start-update'
        if (restartingCli) setUpdate({ ...update, phase: 'running', cancellable: false })
        try {
          const result = await call(endpoint, {})
          if (result?.ok !== true) {
            if (restartingCli) setUpdate(update)
            throw new Error(describeFailure(result?.error))
          }
          setUpdate(result.value)
          if (endpoint === 'restart-desktop-update' && !result.value.closesApp) setUpdateFailure(t('desktopUpdateQuit'))
          if (result.value.scheduled) {
            setApplied(result.value.scheduled)
            setStatus(previous => ({ ...previous, nextUpdatePreparation: 'preparing', installProgress: '',
              lastResult: { status: 'pending', mode: 'install', stamp: result.value.scheduled.stamp } }))
          }
        } catch (error) {
          setUpdateFailure(describeFailure(error))
        } finally {
          actionInFlight.current = false
          setUpdateAction('')
        }
      }
      async function handleOfflineFile(file) {
        if (!file || !offlineImportAllowed || actionInFlight.current) return
        actionInFlight.current = true
        setUpdateAction('offline-upload')
        setUpdateFailure('')
        setOfflineReview(null)
        try {
          const response = await fetch(`${CHANNEL}/offline-update-upload`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: file,
          })
          const uploaded = await response.json().catch(() => ({ ok: false, error: `HTTP ${response.status}` }))
          if (!response.ok || uploaded?.ok !== true || !uploaded.uploadId) {
            throw new Error(uploaded?.error || `上传失败（HTTP ${response.status}）`)
          }
          setUpdateAction('offline-inspect')
          const inspected = await call('inspect-offline-update', { uploadId: uploaded.uploadId })
          if (inspected?.ok !== true) throw new Error(describeFailure(inspected?.error))
          setOfflineReview({ uploadId: uploaded.uploadId, fileName: file.name, ...inspected.value })
        } catch (error) {
          setUpdateFailure(describeFailure(error))
        } finally {
          actionInFlight.current = false
          setUpdateAction('')
        }
      }
      async function confirmOfflineUpdate() {
        if (!offlineReview?.inspection?.compatible || offlineReview.canUpdate === false || !offlineImportAllowed || actionInFlight.current) return
        const { uploadId } = offlineReview
        actionInFlight.current = true
        setUpdateAction('start-update')
        setUpdateFailure('')
        setOfflineReview(null)
        const restartingCli = cli
        if (restartingCli) setUpdate({ ...update, phase: 'running', cancellable: false })
        try {
          const result = await call('start-offline-update', { uploadId })
          if (result?.ok !== true) {
            if (restartingCli) setUpdate(update)
            throw new Error(describeFailure(result?.error))
          }
          setUpdate(result.value)
          if (result.value.scheduled) {
            setApplied(result.value.scheduled)
            setStatus(previous => ({ ...previous, nextUpdatePreparation: 'preparing', installProgress: '',
              lastResult: { status: 'pending', mode: 'install', stamp: result.value.scheduled.stamp } }))
          }
        } catch (error) {
          setUpdateFailure(describeFailure(error))
        } finally {
          actionInFlight.current = false
          setUpdateAction('')
        }
      }
      async function restartNextUpdate() {
        if (actionInFlight.current || !['ready', 'restarting'].includes(nextUpdatePreparation)) return
        actionInFlight.current = true
        setUpdateAction('restart-update')
        setUpdateFailure('')
        try {
          const result = await call('restart-update', { stamp: status.lastResult.stamp })
          if (result?.ok !== true) throw new Error(describeFailure(result?.error))
          setStatus(previous => ({ ...previous, nextUpdatePreparation: 'restarting' }))
          try { await window.desktopNext?.command?.({ type: 'quit' }) } catch { /* Keep the manual exit hint. */ }
        } catch (error) {
          setUpdateFailure(describeFailure(error))
        } finally {
          actionInFlight.current = false
          setUpdateAction('')
        }
      }
      const updateAvailable = update?.phase === 'update-available'
      const repairRequired = update?.phase === 'repair-required'
      const updateHint = next ? 'nextSwitchToUpdate' : standalone && status.platform === 'win32' ? 'standaloneUpdate' : 'switchToUpdate'
      const offlineGitBlocked = Boolean(update?.gitCheckout)
      const showUpdateAction = (updateAvailable || repairRequired) && update.canUpdate && !offlineGitBlocked && !pending && !updateAction && !offlineReview
      const updateButtonLabel = repairRequired ? (next ? 'nextRepair' : 'repairTavern') : (next ? 'nextUpdate' : 'updateTavern')
      const checking = updateAction === 'check-update'
      const updateRestart = update?.requiresRestart || ['restart-required', 'installed-restart-required'].includes(update?.phase)
      const updateButtonsBlocked = updateUnavailable || packageManaged || busy || pending || !!managementAction || !!updateAction || Boolean(lastFailure?.recoveryRequired)
      const offlineImportAllowed = Boolean(update) && !updateButtonsBlocked && !offlineGitBlocked && !updating && !updateRestart
      const updateError = !checking && (updateFailure || update?.error || (['failed', 'check-failed'].includes(update?.phase) ? t('updateFailed') : ''))
      const progressLabel = updateAction === 'cancel-update' || update?.phase === 'cancelling' ? t('cancellingUpdate')
        : update?.phase === 'blocked' ? t('updateBlocked') : update?.stage || t('updating')
      const installBlocked = !status?.installAvailable || busy || pending || Boolean(lastFailure?.recoveryRequired && !lastFailure.retryableInstall)
      const absoluteDestination = status?.platform === 'win32'
        ? /^[A-Za-z]:[\\/]/.test(destination.trim())
        : destination.trim().startsWith('/')
      function reviewManagement(action) {
        if ((action === 'install' ? installBlocked : managementBlocked) || actionInFlight.current) return
        setFailure(null)
        setManagementAction(action)
      }
      async function confirmManagement() {
        if ((managementAction === 'install' ? installBlocked : managementBlocked) || actionInFlight.current || !managementAction || (managementAction === 'relocate' && !absoluteDestination)) return
        actionInFlight.current = true
        setBusy(true)
        setFailure(null)
        try {
          const result = await call(managementAction, { confirmed: true, ...(managementAction === 'relocate' ? { destination: destination.trim() } : {}) })
          if (result?.ok === true) {
            setApplied(result.value ?? {})
            setStatus(previous => ({ ...previous, lastResult: { status: 'pending', mode: managementAction, stamp: result.value?.stamp } }))
            setManagementAction(null)
            if (next && managementAction === 'uninstall') {
              try { await window.desktopNext?.command?.({ type: 'quit' }) } catch { /* Keep the manual exit hint. */ }
            }
          } else setFailure(describeFailure(result?.error))
        } catch (error) {
          setFailure(describeFailure(error))
        } finally {
          actionInFlight.current = false
          setBusy(false)
        }
      }
      return h('section', { className: 'pb' },
        KIT_CSS ? h('style', { 'data-pb-kit': '' }, KIT_CSS) : null,
        h('style', null, CSS),
        h('header', { className: 'pb-head' },
          h('img', { className: 'pb-logo', src: `${CHANNEL}/logo.png`, width: 48, height: 48, alt: '' }),
          h('div', { className: 'pb-brand' },
            h('h2', { className: 'pb-title' }, title),
            h('p', { className: 'pb-sub' }, status === null ? t('loading') : cli ? t('cliHost') : !isDesktop ? t('cliHint') : standalone ? t('standalone') : t(next ? 'nextExplain' : 'explain')),
          ),
        ),
        !isDesktop ? null : standalone ? h(Card, { padding: 'sm', className: 'pb-bar' },
          h('span', { className: 'pb-bar-text' }),
          h(Button, { type: 'button', size: 'sm', variant: 'primary', className: 'pb-btn', disabled: busy, onClick: () => void openOriginal() }, t('openOriginal')),
        ) : blocked ? h(Alert, { tone: 'error', role: 'alert' }, blocked) : h(Card, { padding: 'sm', className: 'pb-bar' },
          h('span', { className: 'pb-bar-text', role: 'status' },
            switchStatus(),
            ...(applied?.warnings ?? []).map((warning) => h('span', { key: warning, style: { display: 'block', opacity: 0.75 } }, `• ${warning}`)),
          ),
          (switchPending || applied !== null) && !manualQuitPending ? null : h('div', { className: 'pb-actions' }, ...options.map(({ name, action }) =>
            h(Button, { key: name, type: 'button', size: 'sm', variant: 'primary', className: 'pb-btn', disabled: busy || (pending && !manualQuitPending) || !!updateAction || updating || lastFailure?.recoveryRequired, onClick: () => void apply(name) }, t(action)))),
          switchPending ? h(Button, { type: 'button', size: 'sm', variant: 'secondary', className: 'pb-btn pb-btn-quiet', disabled: busy || cancellingSwitch,
            onClick: () => void cancelSwitch() }, t('cancelSwitch')) : null,
        ),
        status?.lastResult?.status === 'cancelled' ? h('p', { className: 'pb-sub', role: 'status' }, t('switchCancelled')) : null,
        lastFailure ? h(Alert, { tone: 'error', role: 'alert' },
          h(Stack, { gap: 4 },
            h('strong', null, t(lastFailure.code === 'relaunch-failed' ? 'relaunchFailure'
              : ['install', 'relocate', 'uninstall'].includes(lastFailure.mode) ? 'lastOperationFailure' : 'lastFailure')),
            h('div', null, lastFailure.message),
            lastFailure.recoveryRequired && !lastFailure.retryableInstall ? h('div', null, t('recoveryRequired')) : null,
            h('div', null, t('logLocation') + (lastFailure.logPath || status.logPath || '')),
            diagnosticLog ? h('div', null, h(Button, { type: 'button', size: 'sm', variant: 'outline', onClick: copyLogs }, t('copyLogs'))) : null,
            logCopy ? h('div', { role: 'status' }, t(logCopy)) : null)) : null,
        status?.lastResult?.warning ? h(Alert, { tone: 'warning', role: 'status' }, status.lastResult.warning) : null,
        failure !== null ? h(Alert, { tone: 'error', role: 'alert' }, `${t('failure')}: ${failure}`) : null,
        installDone
          ? h('p', { className: 'pb-done', role: 'status' }, t(status.lastResult.updated ? 'updateComplete' : 'installDone')) : null,
        (status?.installAvailable || (pending && status?.lastResult?.mode === 'install' && !nextUpdatePreparation)) ? h(Card, { padding: 'md', className: 'pb-management', role: 'region', 'aria-label': t('management') },
          h('h3', null, t('management')),
          h('p', null, t(next ? 'nextInstallHint' : 'installHint')),
          status.replacesNext ? h('p', null, t('replacesNext')) : null,
          pending ? h('p', { role: 'status' }, status.installProgress || t('installing')) : null,
          !installBlocked ? h('div', { className: 'pb-actions' },
            h(Button, { type: 'button', size: 'sm', variant: 'primary',
              onClick: () => void (managementAction === 'install' ? confirmManagement() : reviewManagement('install')) },
            t(managementAction === 'install' ? 'confirmInstall' : 'install')),
            managementAction === 'install' ? h(Button, { type: 'button', size: 'sm', variant: 'outline', disabled: busy,
              onClick: () => setManagementAction(null) }, t('cancel')) : null) : null,
        ) : null,
        !isDesktop || next || standalone || status === null ? null : h(Card, { padding: 'sm', className: 'pb-shortcut pb-default', role: 'region', 'aria-label': t('startupTitle') },
          h('div', { className: 'pb-bar-text' },
            h('strong', null, t('startupTitle')),
            h('p', { className: 'pb-sub' }, t(status.defaultProfileError ? 'startupInvalid' : status.defaultProfile === 'tavern' ? 'startupTavern' : 'startupOriginal')),
            h('p', { className: 'pb-sub' }, t('startupHint'))),
          h(Button, { type: 'button', size: 'sm', variant: 'outline',
            disabled: busy || pending || updating || !!updateAction || lastFailure?.recoveryRequired || (!status.defaultProfileError && status.defaultProfile !== 'tavern' && !ready('tavern')),
            onClick: () => void changeDefault(status.defaultProfileError || status.defaultProfile === 'tavern' ? null : 'tavern') },
            t(status.defaultProfileError ? 'resetDefault' : status.defaultProfile === 'tavern' ? 'clearDefault' : 'setDefault')),
        ),
        !isDesktop || next || standalone || !ready('tavern') || status?.installAvailable ? null : h(Card, { padding: 'sm', className: 'pb-shortcut' },
          h('div', { className: 'pb-bar-text' },
            h('p', { className: 'pb-sub' }, t('shortcutHint')),
            shortcut ? h('p', { className: 'pb-done' }, (shortcut.existed ? t('shortcutExists') : t('shortcutDone')) + shortcut.path) : null),
          h(Button, { type: 'button', size: 'sm', variant: 'outline', disabled: busy || pending || lastFailure?.recoveryRequired, onClick: () => void addShortcut() }, t('shortcut')),
        ),
        h(Card, {
          padding: 'md',
          className: 'pb-management' + (offlineDragOver ? ' pb-drop-active' : ''),
          role: 'region',
          'aria-label': t(showUpdates ? 'updates' : 'versions'),
          onDragOver: showUpdates ? (event) => {
            if (!offlineImportAllowed) return
            event.preventDefault()
            setOfflineDragOver(true)
          } : undefined,
          onDragLeave: () => setOfflineDragOver(false),
          onDrop: showUpdates ? (event) => {
            event.preventDefault()
            setOfflineDragOver(false)
            const file = event.dataTransfer?.files?.[0]
            if (file) void handleOfflineFile(file)
          } : undefined,
        },
          showUpdates && !packageManaged ? h('input', {
            ref: offlineInputRef,
            type: 'file',
            accept: '.zip,application/zip,application/octet-stream',
            style: { display: 'none' },
            onChange: (event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void handleOfflineFile(file)
            },
          }) : null,
          h('div', { className: 'pb-management-head' },
            h('h3', null, t(showUpdates ? 'updates' : 'versions')),
            AboutModal ? h(Button, { type: 'button', size: 'sm', variant: 'outline', 'aria-haspopup': 'dialog', onClick: () => setAboutOpen(true) }, t('about')) : null),
          h('dl', { className: 'pb-builds' },
            h('dt', null, 'DSH Tavern'), h('dd', null, update ? renderBuild(t, update.currentVersion, update.currentCommit) : '—'),
            HostCompatibility ? h(HostCompatibility) : null,
            status?.launcherVersion ? h(React.Fragment, null, h('dt', null, t('launcherVersion')), h('dd', null, `v${status.launcherVersion}`)) : null,
            status?.nodeVersion ? h(React.Fragment, null, h('dt', null, 'Node.js'), h('dd', null, `v${status.nodeVersion}`)) : null),
          AboutModal ? h(AboutModal, { open: aboutOpen, onClose: () => setAboutOpen(false),
            versionLabel: update?.currentVersion && update.currentVersion !== 'unknown' ? `v${update.currentVersion}` : undefined }) : h('p', { className: 'pb-links' },
            h(Link, { href: 'https://github.com/flizzywine/dsh-tavern', target: '_blank', rel: 'noreferrer' }, t('about')),
            ' · ', h(Link, { href: 'https://github.com/flizzywine/dsh-tavern/blob/main/THIRD_PARTY_NOTICES.md', target: '_blank', rel: 'noreferrer' }, t('notices'))),
          packageManaged ? h('p', { className: 'pb-sub', role: 'status' }, t('packageManaged')) : null,
          showUpdates && !packageManaged ? h(React.Fragment, null,
          nextUpdatePreparation === 'ready' ? h('p', { role: 'status' }, t('nextUpdateReady')) : null,
          nextUpdatePreparation === 'restarting' ? h('p', { role: 'status' }, t('nextUpdateRestarting')) : null,
          nextUpdatePreparation === 'preparing' ? h(React.Fragment, null,
            h('p', { role: 'status' }, status.installProgress || t('updating')),
            h('progress', { 'aria-label': status.installProgress || t('updating') })) : null,
          h('dl', { className: 'pb-builds' },
            h('dt', null, t('latestBuild')), h('dd', null, update?.latestVersion || update?.latestCommit ? renderBuild(t, update.latestVersion, update.latestCommit) : t('unchecked')),
            h('dt', null, t('updateSource')), h('dd', null, h('select', {
              className: 'pb-select',
              'aria-label': t('updateSource'),
              value: ['auto', 'github', 'cdn'].includes(update?.updateSource) ? update.updateSource : 'auto',
              disabled: updateButtonsBlocked || pending || updating || updateRestart,
              onChange: (event) => void changeUpdateSource(event.target.value),
            },
              h('option', { value: 'auto' }, t('updateSourceAuto')),
              h('option', { value: 'github' }, t('updateSourceGithub')),
              h('option', { value: 'cdn' }, t('updateSourceCdn'))))),
          !checking && !updateAction && (updateAvailable || update?.phase === 'up-to-date') ? h('div', { role: 'status' },
            h(Badge, { tone: updateAvailable ? 'accent' : 'neutral' }, t(updateAvailable ? 'updateAvailable' : 'upToDate'))) : null,
          !checking && (updateAvailable || repairRequired) && update?.canUpdate === false && !pending ? h('p', { className: 'pb-sub' }, t(updateHint)) : null,
          next && showUpdateAction && !pending ? h('p', { className: 'pb-sub' }, t('nextUpdateHint')) : null,
          cli && showUpdateAction ? h('p', { className: 'pb-sub' }, t('cliUpdateHint')) : null,
          updateUnavailable ? h(Alert, { tone: 'error', role: 'alert' }, t('cliUpdateUnavailable')) : null,
          offlineGitBlocked && update?.inAppUpdateBlockedReason ? h('p', { className: 'pb-sub', role: 'note' }, update.inAppUpdateBlockedReason) : null,
          !checking && update?.checkWarning ? h('p', { className: 'pb-sub' }, update.checkWarning) : null,
          checking ? h('p', { role: 'status' }, t('checkingUpdate')) : null,
          updateAction === 'offline-upload' ? h('p', { role: 'status' }, t('offlineUploading')) : null,
          updateAction === 'offline-inspect' ? h('p', { role: 'status' }, t('offlineInspecting')) : null,
          offlineReview ? h('div', { className: 'pb-review', role: 'group', 'aria-label': t('offlineConfirmTitle') },
            h('strong', null, t('offlineConfirmTitle')),
            h('dl', { className: 'pb-builds' },
              h('dt', null, t('installedBuild')), h('dd', null, renderBuild(t, offlineReview.inspection?.currentVersion, offlineReview.inspection?.currentCommit)),
              h('dt', null, t('offlineTargetBuild')), h('dd', null, renderBuild(t, offlineReview.inspection?.version, offlineReview.inspection?.revision),
                ' · ', t(offlineReview.inspection?.relation === 'downgrade' ? 'offlineDowngrade' : offlineReview.inspection?.relation === 'reinstall' ? 'offlineReinstall' : 'offlineUpgrade'))),
            offlineReview.inspection?.relation === 'downgrade' ? h(Alert, { tone: 'error', role: 'alert' }, t('offlineDowngradeWarn')) : null,
            offlineReview.inspection?.compatible
              ? h('p', { className: 'pb-sub' }, '✓ ' + t('offlineCompatOk'))
              : h(Alert, { tone: 'error', role: 'alert' }, offlineReview.inspection?.compatibilityReason),
            offlineReview.inspection?.compatible
              ? h('p', { className: 'pb-sub' }, t(offlineReview.inspection?.depsChanged ? 'offlineDepsChanged' : 'offlineDepsPure'))
              : null,
            offlineReview.canUpdate === false ? h('p', { className: 'pb-sub' }, t(updateHint)) : null,
            h('div', { className: 'pb-actions' },
              h(Button, {
                type: 'button',
                size: 'sm',
                variant: 'primary',
                disabled: updateButtonsBlocked || !offlineReview.inspection?.compatible || offlineReview.canUpdate === false,
                onClick: () => void confirmOfflineUpdate(),
              }, t('offlineConfirmBtn')),
              h(Button, {
                type: 'button',
                size: 'sm',
                variant: 'outline',
                disabled: updateButtonsBlocked,
                onClick: () => setOfflineReview(null),
              }, t('cancel')))) : null,
          update?.awaitingDesktopExit ? h('p', { role: 'status' }, t('desktopUpdateReady'))
            : updating || updateAction === 'start-update' ? h(React.Fragment, null,
            h('p', { role: 'status' }, progressLabel),
            update?.phase !== 'blocked' ? h('progress', { 'aria-label': progressLabel }) : null) : null,
          updateError ? h(Alert, { tone: 'error', role: 'alert' }, updateError) : null,
          updateRestart && update?.phase !== 'completed' ? h('p', { className: 'pb-sub', role: 'status' }, t('manualRestart')) : null,
          update?.phase === 'completed' ? h('p', { className: 'pb-done', role: 'status' }, t(cli ? 'cliUpdateComplete' : updateRestart ? (standalone ? 'updateRestartWindow' : 'updateRestart') : 'updateComplete')) : null,
          h('div', { className: 'pb-actions' },
            ['ready', 'restarting'].includes(nextUpdatePreparation) ? h(Button, { type: 'button', size: 'sm', variant: 'primary',
              disabled: Boolean(updateAction), onClick: () => void restartNextUpdate() }, t('nextRestartUpdate')) : null,
            update?.awaitingDesktopExit && !standalone ? h(Button, { type: 'button', size: 'sm', variant: 'primary',
              disabled: updateButtonsBlocked, onClick: () => void applyUpdate('restart-desktop-update') }, t('nextRestartUpdate')) : null,
            !pending && !updating && !updateRestart ? h(Button, { type: 'button', size: 'sm', variant: 'outline', disabled: updateButtonsBlocked, onClick: () => void applyUpdate('check-update') }, t('checkUpdate')) : null,
            !pending && !updating && !updateRestart && !offlineReview ? h(Button, { type: 'button', size: 'sm', variant: 'outline', disabled: !offlineImportAllowed, title: offlineGitBlocked ? (update?.inAppUpdateBlockedReason || '') : undefined, onClick: () => offlineInputRef.current?.click() }, t('offlineImport')) : null,
            showUpdateAction ? h(Button, { type: 'button', size: 'sm', variant: 'primary', disabled: updateButtonsBlocked, onClick: () => void applyUpdate('start-update') }, t(updateButtonLabel)) : null,
            update?.phase === 'running' && update.canUpdate && update.cancellable ? h(Button, { type: 'button', size: 'sm', variant: 'outline', disabled: updateButtonsBlocked, onClick: () => void applyUpdate('cancel-update') }, t('cancelUpdate')) : null,
            h('a', { className: 'pb-link-btn', href: 'https://github.com/flizzywine/dsh-tavern/releases', target: '_blank', rel: 'noreferrer' }, t('releases')))) : null),
        installation && !status?.installAvailable ? h(Card, { padding: 'md', className: 'pb-management', role: 'region', 'aria-label': t('management') },
          h('h3', null, t('management')),
          h('dl', { className: 'pb-paths' },
            ...['appDir', 'profileDir', 'dataDir', 'sharedHome'].flatMap(key => [
              h('dt', { key: key + '-label' }, t(key)),
              h('dd', { key }, installation[key] || '—'),
            ])),
          next ? null : h('p', { className: 'pb-sub' }, t('relocationScope')),
          h('p', null, t('backupSpace')),
          !installation.available ? h(Alert, { tone: 'error', role: 'alert' }, installation.reason || t('unavailable')) : null,
          !isDesktop || status?.desktopApp !== true ? h('p', null, t('desktopOnly')) : null,
          nextManagementUnavailable ? h('p', null, t('nextManage')) : null,
          pending ? h('p', { role: 'status' }, t(next && status.lastResult?.mode === 'uninstall' ? 'nextUninstallQuit' : 'operationPending')) : null,
          status?.lastResult?.status === 'succeeded' && ['relocate', 'uninstall'].includes(status.lastResult.mode)
            ? h('p', { role: 'status' }, t('operationDone')) : null,
          h('div', { className: 'pb-actions' },
            next ? null : h(Button, { type: 'button', size: 'sm', variant: 'outline', disabled: managementBlocked || managementAction !== null, onClick: () => reviewManagement('relocate') }, t('relocate')),
            h(Button, { type: 'button', size: 'sm', variant: 'outline', tone: 'danger', disabled: managementBlocked || managementAction !== null, onClick: () => reviewManagement('uninstall') }, t('uninstall'))),
          managementAction ? h('div', { className: 'pb-review', role: 'group', 'aria-label': t(managementAction === 'relocate' ? 'reviewRelocate' : 'reviewUninstall') },
            h('strong', null, t(managementAction === 'relocate' ? 'reviewRelocate' : 'reviewUninstall')),
            managementAction === 'relocate' ? h(React.Fragment, null,
              h('label', { htmlFor: 'pb-destination' }, t('destination')),
              h(Input, { id: 'pb-destination', size: 'sm', type: 'text', value: destination, disabled: busy || pending, autoComplete: 'off', spellCheck: false, 'aria-describedby': 'pb-destination-hint', onChange: event => setDestination(event.target.value) }),
              h('p', { id: 'pb-destination-hint', className: 'pb-sub' }, t('destinationHint')),
            ) : h('p', null, t('uninstallScope')),
            h('p', null, t(next ? 'nextUninstallWarning' : 'restartWarning')),
            h('div', { className: 'pb-actions' },
              h(Button, { type: 'button', size: 'sm', variant: 'primary', tone: managementAction === 'uninstall' ? 'danger' : undefined, disabled: managementBlocked || (managementAction === 'relocate' && !absoluteDestination), onClick: () => void confirmManagement() }, t(managementAction === 'relocate' ? 'confirmRelocate' : 'confirmUninstall')),
              h(Button, { type: 'button', size: 'sm', variant: 'outline', disabled: busy || pending, onClick: () => { setManagementAction(null); setDestination(''); setFailure(null) } }, t('cancel'))),
          ) : null,
        ) : null,
        h(AchievementLibrary, { call, refreshAchievements: inTavern() ? props.refreshAchievements : undefined, t }),
        cli ? null : h('details', { className: 'pb-fold' },
          h('summary', null, t('more')),
          h('p', null, t(next ? 'nextExplain' : 'why')),
          status?.transcriptPath ? h('p', { className: 'pb-sub' }, t('logLocation') + status.transcriptPath) : null,
          diagnosticLog ? h(Button, { type: 'button', size: 'sm', variant: 'outline', onClick: copyLogs }, t('copyLogs')) : null,
          logCopy ? h('p', { role: 'status' }, t(logCopy)) : null,
          h('pre', { className: 'pb-pre' }, diagnosticLog || t('logEmpty')),
        ),
      )
    }

export default {
  inject: ['slots', 'locale', 'connection'],
  apply(ctx) {
        if (typeof window.desktopNext?.state === 'function') {
          // dshmarket draws its own mark, but only hides a direct-child SVG.
          // NEXT wraps the fallback gear in an aria-hidden span.
          ctx.effect(() => {
            const style = window.document.createElement('style')
            style.textContent = '[data-dsh-market-nav-icon] > span[aria-hidden="true"] { display: none; }'
            window.document.head.appendChild(style)
            return () => style.remove()
          }, 'NEXT: hide the duplicate market settings icon')
        }
        const t = ctx.locale.bind(NS)
        const rpcCall = (endpoint, payload) => ctx.connection.rpc.call(CHANNEL, endpoint, payload)
        let tavernUi
        ctx.inject?.(['tavernUi'], owner => owner.effect(() => {
          tavernUi = owner.tavernUi
          return () => { tavernUi = undefined }
        }, 'profile-bridge: achievement refresh'))
        const refreshAchievements = () => {
          if (!tavernUi) throw Object.assign(new Error('Tavern UI is unavailable'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
          return tavernUi.callHost('dsh-tavern-achievements/refresh-achievements', {})
        }
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'profile-bridge: locale dictionaries')
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'profile-bridge',
          order: 60,
          label: () => t('section'),
          inject: () => ({ rpcCall, refreshAchievements, t, tavernLauncherUi: ctx.get?.('tavernLauncherUi') }),
        }, ProfileBridgeSettings))
        ctx.effect(() => {
          const root = window.document.documentElement
          root.setAttribute('data-tavern-launcher-updates', '')
          return () => root.removeAttribute('data-tavern-launcher-updates')
        }, 'profile-bridge: launcher updates')
  },
}
