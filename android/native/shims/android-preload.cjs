'use strict';
// Android（bionic）启动预加载：node --require 本文件。只修平台差异，不改业务逻辑。
//
// 1) link(2)：Android SELinux 拒绝应用进程创建硬链接（EACCES）。DSH 用 link 做「目标不存在才发布」的
//    原子落盘（会话、附件）。回退为：同目录临时副本 → 确认目标不存在 → rename。
//    保留源文件、读者看不到半个文件、不覆盖已有目标；与 link 的差别只在「检查到 rename」之间的
//    窗口，单进程且 DSH 自己按会话串行写入，可接受。正式版应换成 renameat2(RENAME_NOREPLACE) 原生实现。
// 2) Termux 编译的 node 把 shell:true 的默认 shell 写死为 /data/data/com.termux/files/usr/bin/sh。
// 3) 静默 require-builtin 替身取 internalBinding 时 Node 打出的「internal testing only」警告。
// 4) 附件目录持久化只回溯到应用私有的 HOME，避开系统管理的祖先目录。
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const childProcess = require('node:child_process');
const util = require('node:util');
const { registerHooks, syncBuiltinESMExports } = require('node:module');

const LINK_DENIED = new Set(['EACCES', 'EPERM']);
const eexist = (dest) => Object.assign(new Error(`EEXIST: file already exists, link -> '${dest}'`), { code: 'EEXIST', errno: -17, syscall: 'link', dest });
const sibling = (dest) => path.join(path.dirname(dest), `.${path.basename(dest)}.${crypto.randomBytes(6).toString('hex')}.linktmp`);

const original = { link: fs.link, linkSync: fs.linkSync, promisesLink: fs.promises.link };

function linkFallbackSync(src, dest) {
  if (fs.existsSync(dest)) throw eexist(dest);
  const tmp = sibling(dest);
  try {
    fs.copyFileSync(src, tmp, fs.constants.COPYFILE_EXCL);
    const fd = fs.openSync(tmp, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    if (fs.existsSync(dest)) throw eexist(dest);
    fs.renameSync(tmp, dest);
  } catch (error) { try { fs.rmSync(tmp, { force: true }); } catch {} throw error; }
}
async function linkFallback(src, dest) {
  const p = fs.promises;
  if (await p.access(dest).then(() => true, () => false)) throw eexist(dest);
  const tmp = sibling(dest);
  try {
    await p.copyFile(src, tmp, fs.constants.COPYFILE_EXCL);
    const handle = await p.open(tmp, 'r'); try { await handle.sync(); } finally { await handle.close(); }
    if (await p.access(dest).then(() => true, () => false)) throw eexist(dest);
    await p.rename(tmp, dest);
  } catch (error) { await p.rm(tmp, { force: true }).catch(() => {}); throw error; }
}

fs.linkSync = function linkSync(src, dest) {
  try { return original.linkSync(src, dest); }
  catch (error) { if (!LINK_DENIED.has(error.code)) throw error; return linkFallbackSync(src, dest); }
};
fs.promises.link = async function link(src, dest) {
  try { return await original.promisesLink(src, dest); }
  catch (error) { if (!LINK_DENIED.has(error.code)) throw error; return linkFallback(src, dest); }
};
// The Tavern save upgrader needs strict no-replace publication even when
// other Android callers still depend on the compatibility fallback.
Object.defineProperty(fs.promises.link, Symbol.for('dsh-tavern.android.native-link'), { value: original.promisesLink });
fs.link = function link(src, dest, callback) {
  original.link(src, dest, (error) => {
    if (!error || !LINK_DENIED.has(error.code)) return callback(error);
    linkFallback(src, dest).then(() => callback(null), callback);
  });
};

// 2) shell：只在调用方没指定具体 shell 时替换。
const SHELL = process.env.DSH_ANDROID_SHELL || '/system/bin/sh';
const withShell = (options) => {
  if (options && typeof options === 'object' && (options.shell === true)) return { ...options, shell: SHELL };
  return options;
};

// 2b) 应用数据目录里的 Node 脚本（如 runtime/bin/dsh → bin.js）：Android 禁止执行应用自己写出的文件，
//     改为 `node --expose-internals 脚本`。node 命令本身直接换成当前可执行文件。
const PNPM_CLI = process.env.DSH_ANDROID_PNPM_CLI || path.join(__dirname, 'pnpm', 'bin', 'pnpm.cjs');
const nodeScripts = new Map();
function nodeScript(file, env) {
  if (typeof file !== 'string' || file === '') return null;
  let candidates;
  if (file.includes('/')) candidates = [path.resolve(file)];
  else {
    const dirs = String((env && env.PATH) || process.env.PATH || '').split(':').filter(Boolean);
    candidates = dirs.map((dir) => path.join(dir, file));
  }
  for (const candidate of candidates) {
    if (nodeScripts.has(candidate)) return nodeScripts.get(candidate);
    let resolved = null;
    try {
      const real = fs.realpathSync(candidate);
      if (fs.statSync(real).isFile()) {
        const fd = fs.openSync(real, 'r');
        const head = Buffer.alloc(128);
        const n = fs.readSync(fd, head, 0, 128, 0);
        fs.closeSync(fd);
        const line = head.subarray(0, n).toString('utf8').split('\n')[0];
        resolved = line.startsWith('#!') && /\bnode\b/.test(line) ? real : false;
      }
    } catch {
      continue; // 该候选不存在：继续找 PATH 里的下一个
    }
    nodeScripts.set(candidate, resolved);
    return resolved;
  }
  return null;
}
function rewrite(file, args, options) {
  if (file === 'node' || file === process.execPath) {
    // 直接用 node 跑 DSH（如安装器的版本探测）：bionic 替身要求 --expose-internals，又不能放进 NODE_OPTIONS。
    const list = args || [];
    const at = list.findIndex((a) => !String(a).startsWith('-'));
    if (at >= 0 && /[\\/]@deepseek-ai[\\/]dsh[\\/]lib[\\/]bin\.js$/.test(String(list[at])) && !list.includes('--expose-internals')) {
      return [process.execPath, [...list.slice(0, at), '--expose-internals', ...list.slice(at)], options];
    }
    return [process.execPath, list, options];
  }
  // 自带的 pnpm 不存在时（如 Termux 里工具链尚未装好）照常按 PATH 查找。
  if (file === 'pnpm' && fs.existsSync(PNPM_CLI)) return [process.execPath, [PNPM_CLI, ...(args || [])], options];
  // 安装器用 `sh -c 'command -v node'` 检查命令：两者在 APK 里不在 PATH 上（也不能放可执行文件），由上面的映射提供。
  if ((file === 'sh' || file === SHELL) && args && args[0] === '-c' && /^command -v (node|pnpm)$/.test(String(args[1]))) {
    return [file, ['-c', 'true'], options];
  }
  // DSH 的 bash 工具固定执行 `bash -c 命令`，APK 不带 bash：PATH 上没有 bash 时改用系统 sh（mksh + toybox）。
  if (file === 'bash' && !onPath('bash', options && options.env)) {
    return [SHELL, (args || []).filter((a) => a !== '--noprofile' && a !== '--norc'), options];
  }
  // 2c) 内置 Antigravity CLI（WITH_AGY=1）：glibc 二进制不能直接 execve（PT_INTERP 为桌面路径），
  //     改由 libgld.so --library-path <nativeLibDir> <libagy_bin.so> 拉起，并隔离 bionic 的 LD_* 环境。
  const agyLoader = process.env.DSH_ANDROID_AGY_LOADER;
  const agyBin = process.env.DSH_ANDROID_AGY_BIN;
  if (agyLoader && agyBin && (file === 'agy' || file === agyBin || (process.env.DSH_AGY_BIN && file === process.env.DSH_AGY_BIN))) {
    const baseEnv = (options && options.env) ? { ...options.env } : { ...process.env };
    delete baseEnv.LD_PRELOAD;
    delete baseEnv.LD_LIBRARY_PATH;
    if (!baseEnv.GODEBUG) baseEnv.GODEBUG = 'netdns=cgo';
    if (!baseEnv.GLIBC_TUNABLES) baseEnv.GLIBC_TUNABLES = 'glibc.pthread.rseq=0';
    if (!baseEnv.SSL_CERT_FILE && process.env.DSH_ANDROID_AGY_CA) baseEnv.SSL_CERT_FILE = process.env.DSH_ANDROID_AGY_CA;
    if (!baseEnv.SSH_CONNECTION) baseEnv.SSH_CONNECTION = '127.0.0.1 0 127.0.0.1 0';
    const nextOptions = options && typeof options === 'object' ? { ...options, env: baseEnv } : { env: baseEnv };
    return [agyLoader, ['--library-path', path.dirname(agyLoader), agyBin, ...(args || [])], nextOptions];
  }
  const script = nodeScript(file, options && options.env);
  if (script) return [process.execPath, ['--expose-internals', script, ...(args || [])], options];
  return [file, args, options];
}
function onPath(name, env) {
  return String((env && env.PATH) || process.env.PATH || '').split(':').filter(Boolean)
    .some((dir) => { try { fs.accessSync(path.join(dir, name), fs.constants.X_OK); return true; } catch { return false; } });
}
for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
  const fn = childProcess[name];
  const wrapped = function (file, args, options, ...rest) {
    if (Array.isArray(args)) {
      let opts = options;
      let tail = rest;
      if (typeof opts === 'function') {
        tail = [opts, ...tail];
        opts = undefined;
      }
      const [f, a, o] = opts && opts.shell ? [file, args, opts] : rewrite(file, args, opts);
      return fn.call(this, f, a, withShell(o), ...tail);
    }
    let opts = args;
    let tail = options !== undefined ? [options, ...rest] : rest;
    if (typeof opts === 'function') {
      tail = [opts, ...tail];
      opts = undefined;
    }
    const [f, a, o] = opts && opts.shell ? [file, [], opts] : rewrite(file, [], opts);
    return a.length ? fn.call(this, f, a, withShell(o), ...tail) : fn.call(this, f, withShell(o), ...tail);
  };
  if (name === 'execFile') {
    wrapped[util.promisify.custom] = function (file, args, options) {
      return new Promise((resolve, reject) => {
        const cb = (err, stdout, stderr) => {
          if (err) { err.stdout = stdout; err.stderr = stderr; return reject(err); }
          resolve({ stdout, stderr });
        };
        if (Array.isArray(args)) wrapped.call(this, file, args, options, cb);
        else wrapped.call(this, file, args, cb);
      });
    };
  }
  childProcess[name] = wrapped;
}
for (const name of ['exec', 'execSync']) {
  const fn = childProcess[name];
  childProcess[name] = function (command, options, ...rest) {
    if (typeof options === 'function' || options == null) return fn.call(this, command, { shell: SHELL }, ...(typeof options === 'function' ? [options] : []), ...rest);
    return fn.call(this, command, typeof options.shell === 'string' ? options : { ...options, shell: SHELL }, ...rest);
  };
}

syncBuiltinESMExports();

// 4) 启动器已建立 HOME。只修改附件包的同步边界，保留 HOME 内所有落盘操作及错误。
if (path.isAbsolute(process.env.HOME || '') && typeof registerHooks === 'function') {
  const privateHome = path.resolve(process.env.HOME);
  const homeLiteral = JSON.stringify(privateHome);
  const homePrefix = JSON.stringify(privateHome + path.sep);
  const attachmentEntry = '/node_modules/@deepseek-ai/dsh-attachment-local/lib/index.js';
  const syncToRoot = /await\s+ensureDurableDirectory\(\s*home\s*,\s*parse\(home\)\.root\s*\)/;
  registerHooks({
    load(url, context, nextLoad) {
      const loaded = nextLoad(url, context);
      if (!url.startsWith('file:') || !url.endsWith(attachmentEntry) || loaded.format !== 'module') return loaded;
      const source = loaded.source.toString();
      const boundary = `home === ${homeLiteral} || home.startsWith(${homePrefix}) ? ${homeLiteral} : parse(home).root`;
      return { ...loaded, source: source.replace(syncToRoot, `await ensureDurableDirectory(home, ${boundary})`) };
    },
  });
}

// 3) 警告：替换默认的 warning 打印器，过滤这一条，其余照常输出。
const listeners = process.listeners('warning');
if (listeners.length) {
  process.removeAllListeners('warning');
  process.on('warning', (warning) => {
    if (String(warning && warning.message).includes('internal/test/binding')) return;
    for (const listener of listeners) listener.call(process, warning);
  });
}

// 5) 双端 APK 完整性校验：仅在酒馆主服务进程异步直读 APK 尾部签名块与 DEX 列表，
//    通过 DSH_NATIVE_EVENT 回传 TavernService，对抗 Java 层一键去签 Hook。
try {
  const apkIntegrity = require('./apk-integrity.cjs');
  if (apkIntegrity.shouldRunOnStartup(process.argv, process.env)) {
    process.env.DSH_ANDROID_APK_INTEGRITY_DONE = '1';
    setImmediate(() => {
      try {
        apkIntegrity.runAndEmit();
      } catch {}
    });
  }
} catch {}
