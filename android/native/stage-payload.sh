#!/usr/bin/env bash
# 把「Termux 编译的 Node + 酒馆源码 + 一次命令行版安装结果」组装成设备上可直接运行的目录树。
#   bash android/native/stage-payload.sh <termux-usr> <src> <dsh-home> <out> <device-root>
# 产物 <out>/payload.tar.gz 解包到 <device-root> 后：
#   <device-root>/usr                Termux 的 node 与依赖 .so
#   <device-root>/src                酒馆源码（profile 用相对软链接引用它）
#   <device-root>/home/.dsh-tavern   DSH 运行时、tavern profile、数据
#   <device-root>/run.sh             前台启动 DSH（--expose-internals，固定 tavern profile）
set -euo pipefail
USR=$(realpath "$1"); SRC=$(realpath "$2"); DSH_HOME=$(realpath "$3"); OUT=$4; DEVICE_ROOT=$5
HERE=$(cd -- "$(dirname -- "$0")" && pwd)
STAGE="$OUT/stage"
rm -rf "$STAGE"; mkdir -p "$STAGE/home"
cp -a "$USR" "$STAGE/usr"
cp -a "$SRC" "$STAGE/src"
cp -a "$DSH_HOME" "$STAGE/home/.dsh-tavern"
H="$STAGE/home/.dsh-tavern"
rm -rf "$H/logs" "$H/backups"; mkdir -p "$H/logs"

# Android uses the same host client as desktop. Reject the obsolete plugin.
if [ -e "$SRC/tavern-plugin/packages/dsh-web-mobile" ] || [ -L "$H/profiles/tavern/node_modules/dsh-web-mobile" ] ||
   [ -e "$H/profiles/tavern/node_modules/dsh-web-mobile" ] || grep -q '"dsh-web-mobile"' "$H/profiles/tavern/package.json"; then
  echo "Android 载荷仍包含已经退役的 dsh-web-mobile，请重新生成源码和隔离 Profile。" >&2
  exit 1
fi

# 1) 删掉其他平台的预编译包：bionic 上一个都加载不了，只占体积。
NM="$H/runtime/lib/node_modules"
before=$(du -sm "$STAGE" | cut -f1)
find "$NM" "$H/profiles" -mindepth 1 -maxdepth 6 -type d \
  \( -name '*-darwin-*' -o -name '*-win32-*' -o -name '*-linux-x64*' -o -name '*-linux-arm64*' \
     -o -name '*-linuxmusl-*' -o -name 'sherpa-onnx-linux-*' \) \
  ! -name 'dsh-win32-process' \
  -path '*node_modules*' -prune -exec rm -rf {} +
# node-pty 的各平台 prebuild（酒馆关了终端，不会加载）。
# libreoffice-kit 的 darwin/win32 frame-forwarding prebuild（目录名不含前导 -，需单独清理）。
rm -rf "$NM/node-pty/prebuilds" "$NM/@deepseek-ai/libreoffice-kit/frame-forwarding/prebuilds"
# Termux 包里与运行无关的部分。
rm -rf "$STAGE/usr/include" "$STAGE/usr/share/doc" "$STAGE/usr/share/man" "$STAGE/usr/lib/node_modules/npm" "$STAGE/usr/lib/node_modules/corepack" "$STAGE/usr/lib/cmake" "$STAGE/usr/lib/pkgconfig"

# 1a) 移动端瘦身裁剪（第一 + 二档）：
#     - 去重 runtime/@deepseek-ai/*/node_modules/zod（68 份相同副本 → 1 份共享 + 相对软链接）
#     - 清理全包 *.map / *.d.ts / zod 源码与测试
#     - 移除废弃 dsh-dream-skin/fonts 与重复的 profile-data/cache/fonts（保留 font-assets.js 按需下载能力）
#     - 移除误打入的编译期依赖（typescript / rolldown）与已打包源码树（tavern-plugin/src、dsh-better-sidebar/src）
#     - 裁剪手机酒馆不加载的桌面/办公/实验 DSH 包（libreoffice-kit-wasm、documentpreview PDF/Excel、dsh-experimental-*、cua 等）
python3 - "$STAGE" "$H" "$NM" <<'PRUNEPY'
import json, os, shutil, sys

stage, home_dsh, rt_nm = sys.argv[1], sys.argv[2], sys.argv[3]

def rm(p):
    if os.path.islink(p) or os.path.isfile(p):
        try: os.unlink(p)
        except OSError: pass
    elif os.path.isdir(p):
        shutil.rmtree(p, ignore_errors=True)

# 1) Deduplicate nested @deepseek-ai/*/node_modules/zod -> shared ../.zod-<ver> symlink
ds_dir = os.path.join(rt_nm, '@deepseek-ai')
zod_shared = {}
if os.path.isdir(ds_dir):
    for pkg in sorted(os.listdir(ds_dir)):
        zod_dir = os.path.join(ds_dir, pkg, 'node_modules', 'zod')
        if not os.path.isdir(zod_dir) or os.path.islink(zod_dir):
            continue
        pj = os.path.join(zod_dir, 'package.json')
        try:
            ver = json.load(open(pj, encoding='utf-8')).get('version', 'unknown')
        except Exception:
            continue
        if ver not in zod_shared:
            target = os.path.join(rt_nm, f'.zod-{ver}')
            rm(target)
            shutil.move(zod_dir, target)
            zod_shared[ver] = f'.zod-{ver}'
        else:
            rm(zod_dir)
        os.symlink(f'../../../{zod_shared[ver]}', zod_dir)

# 2) Prune obsolete dream-skin fonts + duplicate seeded font cache (keep font-assets.js for on-demand download)
rm(os.path.join(stage, 'src/tavern-plugin/packages/dsh-dream-skin/fonts'))
rm(os.path.join(home_dsh, 'profile-data/tavern/data/cache/fonts'))

# 3) Prune build-time dev deps and already-bundled source trees
for rel in (
    'src/tavern-plugin/node_modules/typescript',
    'src/tavern-plugin/node_modules/@rolldown',
    'src/tavern-plugin/node_modules/rolldown',
):
    rm(os.path.join(stage, rel))
tp_pnpm = os.path.join(stage, 'src/tavern-plugin/node_modules/.pnpm')
if os.path.isdir(tp_pnpm):
    for entry in os.listdir(tp_pnpm):
        if entry.startswith(('typescript@', '@rolldown+', 'rolldown@')):
            rm(os.path.join(tp_pnpm, entry))
rm(os.path.join(home_dsh, 'profiles/tavern/node_modules/dsh-better-sidebar/src'))

# 4) Prune unused desktop/office/experimental DSH packages in runtime
lo_wasm = os.path.join(ds_dir, 'libreoffice-kit-wasm')
if os.path.isdir(lo_wasm):
    for entry in os.listdir(lo_wasm):
        if entry != 'package.json':
            rm(os.path.join(lo_wasm, entry))
doc_prev = os.path.join(ds_dir, 'dsh-client-ui-sidebar-documentpreview/lib')
if os.path.isdir(doc_prev):
    for fname in ('client.pdf.js', 'client.excel.js'):
        rm(os.path.join(doc_prev, fname))
unreachable_exact = {
    'dsh-cua', 'dsh-cua-bundle', 'dsh-deepseek-chat-import', 'dsh-tmux-context',
    'dsh-action-cards', 'dsh-creation-recommendations', 'dsh-plugin-recommendations',
    'dsh-personalized-recommendations',
}
if os.path.isdir(ds_dir):
    for pkg in os.listdir(ds_dir):
        if pkg.startswith('dsh-experimental-') or pkg in unreachable_exact:
            rm(os.path.join(ds_dir, pkg))
for unused_rt in ('node-pty', 'fontkit'):
    p = os.path.join(rt_nm, unused_rt)
    if os.path.isdir(p):
        for entry in os.listdir(p):
            if entry != 'package.json':
                rm(os.path.join(p, entry))

# 5) Strip *.map, *.d.ts/.d.mts/.d.cts, test dirs, and TS src/ in compiled SDKs
strip_roots = (
    rt_nm,
    os.path.join(home_dsh, 'profiles/tavern/node_modules'),
    os.path.join(stage, 'src/tavern-plugin/node_modules'),
    os.path.join(stage, 'src/node_modules'),
)
src_strip_pkgs = {'zod', 'openai', 'genai', 'sdk'}
for root_dir in strip_roots:
    if not os.path.isdir(root_dir):
        continue
    for r, dirs, files in os.walk(root_dir, topdown=True, followlinks=False):
        base = os.path.basename(r)
        parent_base = os.path.basename(os.path.dirname(r))
        for sub in ('test', 'tests', '__tests__'):
            if sub in dirs:
                rm(os.path.join(r, sub))
                dirs.remove(sub)
        if base.startswith('.zod-') or base in ('zod', 'openai') or (parent_base == '@google' and base == 'genai') or (parent_base == '@anthropic-ai' and base == 'sdk'):
            if 'src' in dirs:
                rm(os.path.join(r, 'src'))
                dirs.remove('src')
        for f in files:
            fl = f.lower()
            if fl.endswith(('.map', '.d.ts', '.d.mts', '.d.cts')):
                rm(os.path.join(r, f))
PRUNEPY

# 1b) 图片处理：sharp 没有 Android 预编译，换成官方 wasm 版（与 sharp 同版本，纯 wasm，跨架构）。
SHARP_VERSION=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["version"])' "$NM/sharp/package.json")
python3 "$HERE/fetch-npm-packages.py" "$NM" "@img/sharp-wasm32@$SHARP_VERSION"

# 2) 换上 bionic 替身。
for target in $(find "$H" -type d -path '*node_modules/node-addon-require-builtin' -not -path '*/.pnpm/*/node_modules/*/node_modules/*'); do
  cp -f "$HERE/shims/node-addon-require-builtin/lib/index.js" "$target/lib/index.js"
done
for target in $(find "$H" -type d -path '*node_modules/@deepseek-ai/node-addon-system'); do
  cp -f "$HERE/shims/node-addon-system/lib/flock.js" "$target/lib/flock.js"
done
mkdir -p "$STAGE/usr/lib/dsh-android"
cp -f "$HERE/shims/android-preload.cjs" "$STAGE/usr/lib/dsh-android/preload.cjs"
# 源码热更新工具：放在 usr（只随 APK 更新），不受热更新替换 src 的影响。
cp -f "$HERE/shims/source-update.mjs" "$STAGE/usr/lib/dsh-android/source-update.mjs"
cp -f "$HERE/../../tavern-plugin/packages/dsh-tavern/lib/storage-compatibility.mjs" "$STAGE/usr/lib/dsh-android/storage-compatibility.mjs"
cp -f "$HERE/shims/agy-link-patch.mjs" "$STAGE/usr/lib/dsh-android/agy-link-patch.mjs"
cp -f "$STAGE/src/bin/download.cjs" "$STAGE/src/bin/installation-state.cjs" "$STAGE/usr/lib/dsh-android/"

# 2-agy) WITH_AGY=1：内置 CA 证书包，并将 dsh-agy-link 安装到独立目录 <root>/agy-link（供 APK 内热更新，
#        profile 通过相对 link:../../../../agy-link 引用，避免酒馆热更新时被 pnpm 覆盖或误删）。
if [ "${WITH_AGY:-0}" = 1 ]; then
  CA_SRC=${PAYLOAD_CA_BUNDLE:-/etc/ssl/certs/ca-certificates.crt}
  [ -f "$CA_SRC" ] || { echo "WITH_AGY=1 找不到 CA 证书包：$CA_SRC（可用 PAYLOAD_CA_BUNDLE 指定）" >&2; exit 1; }
  cp -f "$CA_SRC" "$STAGE/usr/lib/dsh-android/cacert.pem"
  P="$H/profiles/tavern"
  AGY_REPO=${DSH_AGY_LINK_REPO:-bigmalove/dsh-agy-link}
  AGY_BRANCH=${DSH_AGY_LINK_BRANCH:-main}
  AGY_DST="$STAGE/agy-link"
  AGY_REV=""
  AGY_SEQ=${PAYLOAD_AGY_SEQUENCE:-0}
  rm -rf "$AGY_DST"
  mkdir -p "$AGY_DST"
  if [ -n "${DSH_AGY_LINK_DIR:-}" ]; then
    AGY_SRC=$(realpath "$DSH_AGY_LINK_DIR")
    [ -f "$AGY_SRC/package.json" ] || { echo "DSH_AGY_LINK_DIR 缺少 package.json：$AGY_SRC" >&2; exit 1; }
    [ -f "$AGY_SRC/dist/index.js" ] || { echo "DSH_AGY_LINK_DIR 缺少 dist/index.js（请先运行 npm run build）：$AGY_SRC" >&2; exit 1; }
    AGY_REV=$(git -C "$AGY_SRC" rev-parse HEAD 2>/dev/null || echo "")
    python3 - "$AGY_SRC" "$AGY_DST" <<'PY'
import os, shutil, sys
src, dst = sys.argv[1], sys.argv[2]
for rel in ('package.json', 'cordis.patch.yml', 'LICENSE', 'dist', 'assets', 'locale'):
    s = os.path.join(src, rel)
    if not os.path.exists(s):
        continue
    d = os.path.join(dst, rel)
    if os.path.isdir(s):
        shutil.copytree(
            s, d, symlinks=False, dirs_exist_ok=True,
            ignore=lambda _dir, names: [n for n in names if n.endswith('.d.ts') or n.endswith('.map')],
        )
    else:
        os.makedirs(os.path.dirname(d), exist_ok=True)
        shutil.copy2(s, d)
PY
    echo "dsh-agy-link：已从本地目录打包 $AGY_SRC"
  elif [ -n "${DSH_AGY_LINK_SPEC:-}" ]; then
    AGY_TMP=$(mktemp -d)
    NPM_REGISTRY=${DSH_AGY_NPM_REGISTRY:-https://registry.npmjs.org} python3 "$HERE/fetch-npm-packages.py" "$AGY_TMP" "dsh-agy-link@$DSH_AGY_LINK_SPEC"
    cp -a "$AGY_TMP/dsh-agy-link/." "$AGY_DST/"
    mkdir -p "$AGY_DST/node_modules"
    for dep in "$AGY_TMP"/*; do
      [ -e "$dep" ] || continue
      base=$(basename "$dep")
      [ "$base" = "dsh-agy-link" ] && continue
      cp -a "$dep" "$AGY_DST/node_modules/$base"
    done
    rm -rf "$AGY_TMP"
    echo "dsh-agy-link：已从 npm 打包 dsh-agy-link@$DSH_AGY_LINK_SPEC"
  else
    AGY_META=$(node --input-type=module - "$HERE/shims/source-update.mjs" "$AGY_DST" "$AGY_REPO" "$AGY_BRANCH" <<'JS'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
const [modPath, dest, repo, branch] = process.argv.slice(2)
const { agyEndpoints, readLatestAgyManifest, extractTarGz } = await import(pathToFileURL(modPath).href)
const urls = agyEndpoints({ repo, branch })
const { manifest } = await readLatestAgyManifest(urls)
const expectedSha = String(manifest.archive.sha256).toLowerCase()
const expectedSize = Number(manifest.archive.size)
let buf = null
const errs = []
for (const url of urls.archiveUrls(manifest.archive)) {
  try {
    const res = await fetch(url, { cache: 'no-store', redirect: 'follow', signal: AbortSignal.timeout(60000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = Buffer.from(await res.arrayBuffer())
    if (expectedSize > 0 && data.length !== expectedSize) throw new Error(`size ${data.length} != ${expectedSize}`)
    const sha = createHash('sha256').update(data).digest('hex')
    if (sha !== expectedSha) throw new Error(`sha256 ${sha} != ${expectedSha}`)
    buf = data
    break
  } catch (err) {
    errs.push(`${url}: ${err?.message || err}`)
  }
}
if (!buf) throw new Error(`无法下载 dsh-agy-link 分发包（${errs.join('；')}）；也可设置 DSH_AGY_LINK_DIR 从本地目录打包`)
await extractTarGz(buf, dest)
console.log(`${manifest.revision} ${manifest.releaseSequence}`)
JS
    )
    AGY_REV=$(echo "$AGY_META" | awk '{print $1}')
    AGY_SEQ=$(echo "$AGY_META" | awk '{print $2}')
    echo "dsh-agy-link：已从 $AGY_REPO ($AGY_BRANCH #$AGY_SEQ) 打包"
  fi
  AGY_DEPS=$(python3 - "$AGY_DST/package.json" <<'PY'
import json, sys
doc = json.load(open(sys.argv[1], encoding='utf-8'))
for dep, spec in (doc.get('dependencies') or {}).items():
    print(f'{dep}@{spec}')
PY
  )
  if [ -n "$AGY_DEPS" ]; then
    mapfile -t agy_dep_specs <<< "$AGY_DEPS"
    mkdir -p "$AGY_DST/node_modules"
    NPM_REGISTRY=${DSH_AGY_NPM_REGISTRY:-https://registry.npmmirror.com} python3 "$HERE/fetch-npm-packages.py" "$AGY_DST/node_modules" "${agy_dep_specs[@]}"
  fi
  node "$HERE/shims/agy-link-patch.mjs" "$AGY_DST"
  AGY_VER=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["version"])' "$AGY_DST/package.json")
  AGY_DEPS_FP=$(node "$HERE/shims/source-update.mjs" agy-deps-fingerprint "$AGY_DST")
  python3 - "$AGY_DST/.agy-link-source.json" "$OUT/payload-agy-link.json" "$AGY_REPO" "$AGY_BRANCH" "$AGY_REV" "$AGY_SEQ" "$AGY_VER" "$AGY_DEPS_FP" <<'PY'
import json, sys
dst, out, repo, branch, rev, seq, ver, fp = sys.argv[1:9]
doc = {
    'repo': repo,
    'branch': branch,
    'revision': rev,
    'sequence': int(seq) if str(seq).isdigit() else 0,
    'version': ver,
    'depsFingerprint': fp,
    'from': 'apk',
}
text = json.dumps(doc, indent=2, ensure_ascii=False) + '\n'
open(dst, 'w', encoding='utf-8').write(text)
open(out, 'w', encoding='utf-8').write(text)
PY
  mkdir -p "$P/node_modules"
  rm -rf "$P/node_modules/dsh-agy-link"
  ln -s ../../../../../agy-link "$P/node_modules/dsh-agy-link"
  python3 - "$P/package.json" <<'PY'
import json, sys
path = sys.argv[1]
doc = json.load(open(path, encoding='utf-8'))
doc.setdefault('dependencies', {})['dsh-agy-link'] = 'link:../../../../agy-link'
# 启动页默认关闭 dsh-agy-link：打包时只保留依赖与软链接，不默认加入 bundles；
# 由 TavernService.syncAgyProfileBundle() 在启动时按开关决定是否启用。
bundles = doc.setdefault('dsh', {}).setdefault('profile', {}).get('bundles') or []
if 'dsh-agy-link' in bundles:
    doc['dsh']['profile']['bundles'] = [x for x in bundles if x != 'dsh-agy-link']
managed = (doc.get('dshTavern') or {}).get('managedBundles')
if isinstance(managed, list) and 'dsh-agy-link' in managed:
    doc['dshTavern']['managedBundles'] = [x for x in managed if x != 'dsh-agy-link']
json.dump(doc, open(path, 'w', encoding='utf-8'), indent=2, ensure_ascii=False)
PY
fi

# 2a) 应用内依赖更新用的 pnpm：与打包时装 node_modules 的版本一致，否则 pnpm 会判定布局不同、整体重装。
PNPM_VERSION=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["packageManager"].split("@")[1])' "$H/profiles/tavern/node_modules/.modules.yaml")
PNPM_DIR=${PAYLOAD_PNPM_DIR:-$HOME/.cache/node/corepack/v1/pnpm/$PNPM_VERSION}
[ -f "$PNPM_DIR/bin/pnpm.cjs" ] || { echo "找不到 pnpm $PNPM_VERSION（$PNPM_DIR），可用 PAYLOAD_PNPM_DIR 指定" >&2; exit 1; }
cp -a "$PNPM_DIR" "$STAGE/usr/lib/dsh-android/pnpm"
pnpm_host() { node "$PNPM_DIR/bin/pnpm.cjs" "$@"; }
PNPM_FLAGS=(--ignore-scripts --config.minimum-release-age=0 --config.package-import-method=copy --config.confirm-modules-purge=false
  --config.store-dir="${PAYLOAD_PNPM_STORE:-$(pnpm_host store path 2>/dev/null | xargs dirname)}" --reporter=append-only)
# 2b) 根依赖（安装器自己要用，如 yaml）离线内置；平台参数与手机上更新时相同：sharp 只装 wasm 版。
rm -rf "$STAGE/src/node_modules"
( cd "$STAGE/src" && pnpm_host install --prod --frozen-lockfile --os=android --cpu=arm64 --cpu=x64 --cpu=wasm32 "${PNPM_FLAGS[@]}" ) | tail -1
# 去重 src/node_modules 与 tavern-plugin/node_modules、runtime/@img/sharp-wasm32 之间的重复包，并清理 map/d.ts/test
python3 - "$STAGE" "$H" "$NM" <<'DEDUPPY'
import json, os, shutil, sys

stage, home_dsh, rt_nm = sys.argv[1], sys.argv[2], sys.argv[3]
s_nm = os.path.join(stage, 'src/node_modules')
tp_nm = os.path.join(stage, 'src/tavern-plugin/node_modules')

def rm(p):
    if os.path.islink(p) or os.path.isfile(p):
        try: os.unlink(p)
        except OSError: pass
    elif os.path.isdir(p):
        shutil.rmtree(p, ignore_errors=True)

def pkg_ver(p):
    try: return json.load(open(os.path.join(p, 'package.json'), encoding='utf-8')).get('version')
    except Exception: return None

# Share runtime's @img/sharp-wasm32 via relative symlink through home/.dsh-tavern/runtime
rt_sharp = os.path.join(rt_nm, '@img/sharp-wasm32')
s_sharp = os.path.join(s_nm, '@img/sharp-wasm32')
if os.path.isdir(rt_sharp) and os.path.isdir(s_sharp) and not os.path.islink(s_sharp):
    rm(s_sharp)
    os.symlink('../../../home/.dsh-tavern/runtime/lib/node_modules/@img/sharp-wasm32', s_sharp)

# Deduplicate exact-version packages between src/node_modules and src/tavern-plugin/node_modules
def dedup_dir(sub_prefix=''):
    cur_s = os.path.join(s_nm, sub_prefix) if sub_prefix else s_nm
    cur_tp = os.path.join(tp_nm, sub_prefix) if sub_prefix else tp_nm
    if not os.path.isdir(cur_s) or not os.path.isdir(cur_tp): return
    for name in os.listdir(cur_s):
        if name == '.pnpm': continue
        sp = os.path.join(cur_s, name)
        tpp = os.path.join(cur_tp, name)
        if not os.path.isdir(sp) or os.path.islink(sp): continue
        if name.startswith('@') and not sub_prefix:
            dedup_dir(name)
            continue
        if not os.path.isdir(tpp) or os.path.islink(tpp): continue
        v1, v2 = pkg_ver(sp), pkg_ver(tpp)
        if v1 and v1 == v2:
            rm(sp)
            rel = f'../../tavern-plugin/node_modules/{sub_prefix}/{name}' if sub_prefix else f'../tavern-plugin/node_modules/{name}'
            os.symlink(rel, sp)

dedup_dir()

for r, dirs, files in os.walk(s_nm, topdown=True, followlinks=False):
    for sub in ('test', 'tests', '__tests__'):
        if sub in dirs:
            rm(os.path.join(r, sub))
            dirs.remove(sub)
    for f in files:
        if f.lower().endswith(('.map', '.d.ts', '.d.mts', '.d.cts')):
            rm(os.path.join(r, f))
DEDUPPY
# 2c) 预置 npm 元数据缓存（默认关闭以节省 ~47 MB；设 PAYLOAD_PREFETCH_PNPM_CACHE=1 可恢复）。
mkdir -p "$STAGE/pnpm-cache"
if [ "${PAYLOAD_PREFETCH_PNPM_CACHE:-0}" = 1 ]; then
  META=$(mktemp -d)
  mkdir -p "$META/home/.dsh-tavern/profiles"
  cp -a "$H/profiles/tavern" "$META/home/.dsh-tavern/profiles/tavern"; rm -rf "$META/home/.dsh-tavern/profiles/tavern/node_modules"
  ln -s "$STAGE/src" "$META/src"
  [ -d "$STAGE/agy-link" ] && ln -s "$STAGE/agy-link" "$META/agy-link"
  mkdir -p "$META/plugin/packages"
  cp "$STAGE/src/tavern-plugin/package.json" "$META/plugin/"; [ -f "$STAGE/src/tavern-plugin/pnpm-workspace.yaml" ] && cp "$STAGE/src/tavern-plugin/pnpm-workspace.yaml" "$META/plugin/"
  for d in "$STAGE"/src/tavern-plugin/packages/*/; do [ -f "$d/package.json" ] || continue; mkdir -p "$META/plugin/packages/$(basename "$d")"; cp "$d/package.json" "$META/plugin/packages/$(basename "$d")/"; done
  python3 - "$META/plugin/package.json" <<'PY'
# 宿主 DSH 包在手机上链接到运行时，不需要元数据。
import json, sys
p = sys.argv[1]; doc = json.load(open(p))
for field in ('dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'):
    for name in list(doc.get(field, {})):
        if name.startswith('@deepseek-ai/dsh'): doc[field].pop(name)
json.dump(doc, open(p, 'w'), indent=2)
PY
  for dir in "$META/home/.dsh-tavern/profiles/tavern" "$META/plugin"; do
    ( cd "$dir" && pnpm_host install --lockfile-only --no-frozen-lockfile --config.cache-dir="$STAGE/pnpm-cache" \
        --config.registry=https://registry.npmmirror.com/ "${PNPM_FLAGS[@]}" 2>&1 | grep -E "^(Done|ERR)" ) || echo "警告：预置元数据（$dir）失败，手机上会联网获取" >&2
  done
  rm -rf "$META"
  find "$STAGE/pnpm-cache" -mindepth 1 -maxdepth 2 ! -path '*/v11*' -exec rm -rf {} + 2>/dev/null || true
fi
echo "pnpm ${PNPM_VERSION}；根依赖 $(du -sm "$STAGE/src/node_modules" | cut -f1) MB；预置元数据 $(du -sm "$STAGE/pnpm-cache" | cut -f1) MB"
# 2d) 卡片 iframe 每次都加载的 CDN 资源（SillyTavern 兼容样式表）预置进用户数据的静态资源缓存：首次打开卡片不联网。
#     属于用户数据，覆盖安装时只补缺失的条目。
node "$HERE/seed-static-cache.mjs" "$STAGE/src" "$H/profile-data/tavern/data/cache/static-assets"

# 2b) RUNPATH 改成 $ORIGIN：子进程即使被清空环境（模板 worker 只传 NODE_ENV）也能找到自己的 .so。
python3 "$HERE/patch-runpath.py" '$ORIGIN/../lib' "$STAGE/usr/bin/node" >/dev/null
python3 "$HERE/patch-runpath.py" '$ORIGIN' $(find "$STAGE/usr/lib" -maxdepth 1 -name '*.so*' -type f) >/dev/null

# 3) 主机绝对路径改成设备路径（只改文本配置；node_modules 内部是相对软链接）。
HOST_ROOT=$(dirname "$SRC")
[ "$(dirname "$(dirname "$DSH_HOME")")" = "$HOST_ROOT" ] || { echo "src 与 dsh-home 需位于同一父目录（profile 的 link: 依赖按相对路径解析）" >&2; exit 1; }
HOST_HOME_PARENT=$(dirname "$DSH_HOME")
grep -rIl --exclude-dir=node_modules -e "$HOST_ROOT" "$H" "$STAGE/src/.dsh-tavern-local.json" | while read -r f; do
  sed -i -e "s|$HOST_HOME_PARENT|$DEVICE_ROOT/home|g" -e "s|$HOST_ROOT/src|$DEVICE_ROOT/src|g" "$f"
done
for f in "$H/profiles/tavern/node_modules/.pnpm/lock.yaml"; do
  [ -f "$f" ] && sed -i -e "s|$HOST_HOME_PARENT|$DEVICE_ROOT/home|g" -e "s|$HOST_ROOT/src|$DEVICE_ROOT/src|g" "$f"
done
# profile 指向 src 的软链接：在主机上是 ../../.. 相对于 fakehome；设备上改成 home 布局后层级不变则无需处理。
broken=$(find "$H/profiles" -maxdepth 3 -xtype l | head -5)

# 3b) 源码版本记录：热更新据此判断是否更新、依赖是否变化；APK 覆盖安装据此决定保留热更新过的源码。
REV=${PAYLOAD_SOURCE_REVISION:-$(git -C "$SRC" rev-parse HEAD 2>/dev/null || git -C "$HERE/../.." rev-parse HEAD)}
SEQ=${PAYLOAD_SOURCE_SEQUENCE:-$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1])).get("releaseSequence",0))' "$STAGE/src/dsh-tavern-runtime.json" 2>/dev/null || echo 0)}
FP=$(node "$HERE/shims/source-update.mjs" fingerprint "$STAGE/src")
VER=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["version"])' "$STAGE/src/package.json")
printf '{"revision":"%s","sequence":%s,"version":"%s","fingerprint":"%s","branch":"%s","from":"apk"}\n' \
  "$REV" "$SEQ" "$VER" "$FP" "${PAYLOAD_SOURCE_BRANCH:-main}" > "$STAGE/src/.native-source.json"
cp "$STAGE/src/.native-source.json" "$OUT/payload-source.json"

# 3c) 多槽位 DSH 运行时布局：内置运行时落盘到 runtimes/<version>/runtime，
#     home/.dsh-tavern/runtime 通过相对软链接指向当前激活槽位，方便 APK 内按需下载与离线切换其他 DSH 版本。
DSH_VER=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1], encoding="utf-8"))["version"])' "$H/runtime/lib/node_modules/@deepseek-ai/dsh/package.json")
DSH_MIN_NODE=$(python3 - "$HERE/fetch-termux-node.py" "$DSH_VER" <<'PY'
import importlib.util, sys
spec = importlib.util.spec_from_file_location('ftn', sys.argv[1])
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
print(mod.active_node_requirement(sys.argv[2]).get('minNodeVersion', '24.9.0'))
PY
)
mkdir -p "$STAGE/runtimes/$DSH_VER"
mv "$H/runtime" "$STAGE/runtimes/$DSH_VER/runtime"
ln -s "../../runtimes/$DSH_VER/runtime" "$H/runtime"
RT_UNPACKED=$(du -sb "$STAGE/runtimes/$DSH_VER/runtime" | awk '{print $1}')
python3 - "$STAGE/runtimes/$DSH_VER/.runtime-meta.json" "$STAGE/active-runtime.json" "$OUT/payload-runtime.json" "$DSH_VER" "$DSH_MIN_NODE" "$RT_UNPACKED" <<'PY'
import datetime, json, sys
meta_path, active_path, out_path, ver, min_node, unpacked = sys.argv[1:7]
meta = {
    'id': ver,
    'version': ver,
    'label': f'DSH {ver}',
    'channel': 'stable',
    'minNodeVersion': min_node,
    'unpackedSize': int(unpacked),
    'from': 'apk',
    'builtAt': datetime.datetime.now(datetime.timezone.utc).isoformat().replace('+00:00', 'Z'),
}
text = json.dumps(meta, indent=2, ensure_ascii=False) + '\n'
open(meta_path, 'w', encoding='utf-8').write(text)
open(out_path, 'w', encoding='utf-8').write(text)
active = {'active': ver, 'bundled': ver}
open(active_path, 'w', encoding='utf-8').write(json.dumps(active, indent=2, ensure_ascii=False) + '\n')
PY

# 4) 设备侧启动脚本。
cat > "$STAGE/run.sh" <<EOF
#!/system/bin/sh
# 前台运行酒馆 DSH。APK 外壳将来做的事与此相同：清空环境、指定 HOME、带 --expose-internals 启动。
R=$DEVICE_ROOT
export HOME=\$R/home TMPDIR=\$R/tmp LD_LIBRARY_PATH=\$R/usr/lib
export DSH_HOME=\$HOME/.dsh-tavern DSH_TAVERN_CLI_HOME=\$HOME/.dsh-tavern DSH_TAVERN_RUNTIME_HOST=cli
export PORT=\${PORT:-3081} NODE_OPTIONS=--use-bundled-ca
mkdir -p \$TMPDIR
# 打包机文件系统可能不保留权限（如 NTFS 全是 755）；DSH 要求凭据文件仅属主可读。
[ -f \$DSH_HOME/.credentials.yaml ] && chmod 600 \$DSH_HOME/.credentials.yaml
cd \$R/src
"\$R/usr/bin/node" "\$R/usr/lib/dsh-android/source-update.mjs" runtime-guard --root "\$R" || exit \$?
exec \$R/usr/bin/node --max-old-space-size=\${DSH_TAVERN_MAX_OLD_SPACE_MB:-1024} --use-bundled-ca --expose-internals --require \$R/usr/lib/dsh-android/preload.cjs \\
  \$DSH_HOME/runtime/lib/node_modules/@deepseek-ai/dsh/lib/bin.js --profile tavern --host 127.0.0.1 --port \$PORT --no-open
EOF
chmod +x "$STAGE/run.sh"
# APK 模式：node 和 .so 走 jniLibs（pack-jnilibs.py），载荷里只留预加载脚本。
if [ "${PAYLOAD_SKIP_NATIVE:-0}" = 1 ]; then
  find "$STAGE/usr" -mindepth 1 -maxdepth 1 ! -name lib -exec rm -rf {} +
  find "$STAGE/usr/lib" -mindepth 1 -maxdepth 1 ! -name dsh-android -exec rm -rf {} +
  rm -f "$STAGE/run.sh"
fi
after=$(du -sm "$STAGE" | cut -f1)
# 设备实际数据目录与打包时不同（多用户、工作资料）时，APK 按这份清单改写路径。
printf '%s\n' "$DEVICE_ROOT" > "$STAGE/.payload-root"
( cd "$STAGE" && grep -rlIF -e "$DEVICE_ROOT" --exclude=.payload-root . | sed 's|^\./||' | sort ) > "$STAGE/.payload-root-files"
echo "含设备路径、需要按实际目录改写的文件：$(wc -l < "$STAGE/.payload-root-files") 个"
# Android SELinux 不允许应用创建硬链接（link(2) 被拒），pnpm 的硬链接一律存成普通文件。
GZIP=-9 tar -C "$STAGE" --hard-dereference -czf "$OUT/payload.tar.gz" .
echo "stage: ${before} MB → ${after} MB；payload.tar.gz $(du -m "$OUT/payload.tar.gz" | cut -f1) MB"
[ -z "$broken" ] || { echo "警告：profile 下有失效软链接：" >&2; echo "$broken" >&2; }
