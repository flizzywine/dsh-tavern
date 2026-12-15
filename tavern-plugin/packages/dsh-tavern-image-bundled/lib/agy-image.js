import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { lstat, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'

const windows = process.platform === 'win32'
const missingCli = '未找到 dsh-agy-image，请在当前 DSH 配置中安装或更新 dsh-agy-link，或将它的命令行工具加入 PATH。'

// Use the installed npm entry directly on Windows. A .cmd shim would send the
// prompt through cmd.exe, which interprets quotes and shell metacharacters.
function imageCli() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  const roots = [
    process.env.DSH_PROFILE_DIR, join(home, 'profiles', 'tavern'), join(home, 'profiles', 'desktop'),
    home, join(home, 'tools', 'dsh-agy-image'),
  ]
  const script = root => join(root, 'node_modules', 'dsh-agy-link', 'dist', 'cli-image.mjs')
  for (const root of roots) {
    if (root && isAbsolute(root) && existsSync(script(root))) return { script: script(root) }
  }
  for (const dir of (process.env.PATH || '').split(delimiter)) {
    if (!isAbsolute(dir)) continue
    const binary = join(dir, windows ? 'dsh-agy-image.exe' : 'dsh-agy-image')
    if (existsSync(binary)) return { binary }
    if (windows && existsSync(script(dir))) return { script: script(dir) }
  }
  throw new Error(missingCli)
}

function stopCli(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
  if (windows) {
    const taskkill = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe')
    const stop = spawn(taskkill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    stop.once('error', () => child.kill())
    stop.once('exit', code => { if (code) child.kill() })
  } else {
    // The detached CLI and its agy child share a private process group.
    try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill() }
  }
}

function runCli({ script, binary }, args, { signal, cwd, noteSubmission }) {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(binary || process.execPath, script ? [script, ...args] : args, {
      cwd, windowsHide: true, detached: !windows, stdio: ['ignore', 'pipe', 'ignore'],
      env: script && process.versions.electron ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : process.env,
    })
    const abort = () => stopCli(child)
    signal.addEventListener('abort', abort, { once: true })
    if (noteSubmission) child.once('spawn', () => noteSubmission())
    let output = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => { if (output.length < 256 * 1024) output += chunk })
    child.once('error', () => reject(new Error('无法启动 dsh-agy-image，请检查 dsh-agy-link 安装。')))
    child.once('close', code => {
      signal.removeEventListener('abort', abort)
      if (signal.aborted) reject(signal.reason)
      else resolve({ code, output: output.trim() })
    })
  })
}

export async function probeAgy({ signal } = {}) {
  const timeout = AbortSignal.timeout(8000)
  try {
    const { code, output } = await runCli(imageCli(), ['--version'], {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    if (code !== 0 || !/^\d+\.\d+\.\d+/.test(output)) throw new Error('dsh-agy-image 版本检查失败，请更新 dsh-agy-link。')
    return { ok: true, status: 'reachable', message: '已找到 dsh-agy-image。实际生图需要可用的 agy 和已登录的账号。' }
  } catch (error) {
    signal?.throwIfAborted()
    return { ok: false, status: 'configured', message: timeout.aborted ? 'dsh-agy-image 检查超时' : error.message }
  }
}

function checkGeneration({ code, output }) {
  // The CLI error text and full JSON can contain account details and the original prompt.
  let result
  try { result = JSON.parse(output) } catch {}
  if (code === 0 && result?.ok === true) return
  const message = {
    2: 'dsh-agy-image 参数无效，请检查提示词和参考图。',
    3: '未找到 Antigravity 的 agy 命令行工具，请先安装。',
    5: 'dsh-agy-image 返回的图片未通过校验。',
    6: 'Antigravity 账号或地区不可用，请检查 dsh-agy-link 的登录状态。',
  }[code] || 'dsh-agy-image 生图失败，请检查 dsh-agy-link。'
  const detail = /^[A-Z_]{2,48}$/.test(result?.code) ? ' (' + result.code + ')' : ''
  const error = new Error(message + detail)
  if ([2, 3, 6].includes(code)) error.providerDefinitiveFailure = true
  throw error
}

export async function generateAgy({ prompt, references, aspectRatio, signal, channel, max, onGenerationSubmit, noteSubmission }) {
  signal.throwIfAborted()
  if (!prompt.trim()) throw new Error('请先填写生图提示词')
  const cli = imageCli()
  const cwd = await mkdtemp(join(tmpdir(), 'dsh-agy-image-'))
  try {
    const out = join(cwd, 'result.png')
    // The upstream argument parser rejects values starting with a dash and trims the prompt afterwards.
    const args = ['--json', '--quiet', '-p', prompt.startsWith('-') ? ' ' + prompt : prompt, '-a', aspectRatio, '-o', out, '--max-bytes', String(max)]
    const timeout = Number(channel.options?.timeoutMs)
    if (timeout > 0) args.push('--timeout', String(Math.min(600, Math.ceil(timeout / 1000))))
    for (const ref of references) {
      const path = join(cwd, ref.name)
      await writeFile(path, ref.bytes, { signal, flag: 'wx', mode: 0o600 })
      args.push('-i', path)
    }
    signal.throwIfAborted()
    await onGenerationSubmit?.()
    checkGeneration(await runCli(cli, args, { signal, cwd, noteSubmission }))
    // Only accept the fixed -o file in this request's workspace, never an arbitrary JSON path.
    const info = await lstat(out).catch(() => null)
    if (!info?.isFile() || !info.size || info.size > max) throw new Error('dsh-agy-image 未生成有效文件或图片超过允许大小。')
    return await readFile(out, { signal })
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 })
  }
}
