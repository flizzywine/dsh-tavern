#!/usr/bin/env bash
# 把指定版本的 DSH 运行时打包为原生 APK 可按需下载切换的独立 .tar.gz 扩展包。
# 产物跨架构通用（纯 JS + sharp-wasm32 + bionic 替身，不含原生 ELF）。
#
# 用法：
#   bash android/native/pack-runtime.sh <runtime-dir | dsh-version> <out-dir>
# 可选环境变量：
#   RUNTIME_URL       发布后的下载绝对地址（写入条目 JSON 的 url；默认仅文件名）
#   RUNTIME_CHANNEL   stable | preview（默认按版本号是否含 -rc/-alpha 判断）
#   RUNTIME_LABEL     显示名称（默认 "DSH <version>"）
#   RUNTIME_NOTES     版本说明
#   NPM_REGISTRY      拉取 npm 包的镜像（默认 https://registry.npmmirror.com）
#   PAYLOAD_PNPM_DIR  本机 pnpm 目录（可选，用于在离线包中预置 hostLinePackages 缓存）
set -euo pipefail
if [ $# -lt 2 ]; then
  echo "用法：bash android/native/pack-runtime.sh <runtime-dir | dsh-version> <out-dir>" >&2
  exit 1
fi

INPUT=$1
OUT=$(mkdir -p "$2" && realpath "$2")
HERE=$(cd -- "$(dirname -- "$0")" && pwd)
REPO=$(cd -- "$HERE/../.." && pwd)
REGISTRY=${NPM_REGISTRY:-https://registry.npmmirror.com}

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

STAGE="$WORK/stage"
mkdir -p "$STAGE/runtime"

# 1) 准备原始 DSH 运行时树（支持传入已有 runtime 目录或直接传入版本号）
if [ -d "$INPUT" ]; then
  SRC_RT=$(realpath "$INPUT")
  if [ -f "$SRC_RT/lib/node_modules/@deepseek-ai/dsh/package.json" ]; then
    cp -a "$SRC_RT/." "$STAGE/runtime/"
  elif [ -f "$SRC_RT/node_modules/@deepseek-ai/dsh/package.json" ]; then
    mkdir -p "$STAGE/runtime/lib" "$STAGE/runtime/bin"
    cp -a "$SRC_RT/node_modules" "$STAGE/runtime/lib/node_modules"
  else
    echo "目录中未找到 @deepseek-ai/dsh：$SRC_RT" >&2
    exit 1
  fi
else
  VER="$INPUT"
  mkdir -p "$STAGE/runtime/lib" "$STAGE/runtime/bin"
  cat > "$STAGE/runtime/lib/package.json" <<EOF
{
  "name": "dsh-tavern-android-runtime",
  "private": true,
  "dependencies": {
    "@deepseek-ai/dsh": "$VER"
  }
}
EOF
  ( cd "$STAGE/runtime/lib" && npm install --omit=dev --ignore-scripts --no-audit --no-fund --registry "$REGISTRY" )
fi

NM="$STAGE/runtime/lib/node_modules"
DSH_PKG="$NM/@deepseek-ai/dsh/package.json"
[ -f "$DSH_PKG" ] || { echo "缺少 $DSH_PKG" >&2; exit 1; }

DSH_VER=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1], encoding="utf-8"))["version"])' "$DSH_PKG")
DSH_BIN=$(python3 -c 'import json,sys;b=json.load(open(sys.argv[1], encoding="utf-8")).get("bin");print(b if isinstance(b,str) else (b or {}).get("dsh","lib/bin.js"))' "$DSH_PKG")
mkdir -p "$STAGE/runtime/bin"
rm -f "$STAGE/runtime/bin/dsh"
ln -s "../lib/node_modules/@deepseek-ai/dsh/${DSH_BIN#./}" "$STAGE/runtime/bin/dsh"

# 2) 裁剪非 Android 平台 prebuild（与 stage-payload.sh 保持一致）
before=$(du -sm "$STAGE/runtime" | cut -f1)
find "$NM" -mindepth 1 -maxdepth 6 -type d \
  \( -name '*-darwin-*' -o -name '*-win32-*' -o -name '*-linux-x64*' -o -name '*-linux-arm64*' -o -name '*-linux-arm-*' \
     -o -name '*-linuxmusl-*' -o -name 'sherpa-onnx-linux-*' \) \
  ! -name 'dsh-win32-process' \
  -path '*node_modules*' -prune -exec rm -rf {} +
rm -rf "$NM/node-pty/prebuilds" "$NM/node-pty/third_party/conpty" "$NM/@deepseek-ai/libreoffice-kit/frame-forwarding/prebuilds"

# 3) 补装与 sharp 同版本的官方 @img/sharp-wasm32
if [ -f "$NM/sharp/package.json" ]; then
  SHARP_VERSION=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1], encoding="utf-8"))["version"])' "$NM/sharp/package.json")
  NPM_REGISTRY="$REGISTRY" python3 "$HERE/fetch-npm-packages.py" "$NM" "@img/sharp-wasm32@$SHARP_VERSION"
fi

# 3.5) 执行与 CLI 相同的运行时启动优化与 esbuild 压缩（放在 bionic 替身之前，避免压缩改写替身脚本）
if [ "${PACK_SKIP_RUNTIME_OPT:-0}" != 1 ] && [ -f "$REPO/bin/runtime-startup-optimization.mjs" ]; then
  ESBUILD_PATH="$REPO/node_modules/esbuild/lib/main.js"
  node --input-type=module - "$REPO/bin/runtime-startup-optimization.mjs" "$NM" "$ESBUILD_PATH" "${PACK_SKIP_MINIFY:-0}" <<'JS'
import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
const [modPath, runtimeNodeModules, esbuildModulePath, skipMinify] = process.argv.slice(2)
const opt = await import(pathToFileURL(modPath).href)
opt.deduplicateRuntimePackages({ runtimeNodeModules })
opt.patchAppBootResolutionCache({ runtimeNodeModules })
opt.patchClientModulesOnDemand({ runtimeNodeModules })
opt.patchZodLazyLocales({ runtimeNodeModules })
opt.patchToolWebLazyTurndown({ runtimeNodeModules })
opt.patchSessionProjectionCacheLazy({ runtimeNodeModules })
opt.patchToolCordisLazyCatalog({ runtimeNodeModules })
if (skipMinify !== '1' && existsSync(esbuildModulePath)) {
  const summary = await opt.minifyRuntimePackages({
    runtimeNodeModules,
    extraDirs: [],
    esbuildModulePath,
  })
  if (summary && typeof summary.savedBytes === 'number') {
    const mb = (summary.savedBytes / (1024 * 1024)).toFixed(1)
    console.log(`运行时压缩完成：minified=${summary.minified || 0}，节省 ${mb} MB`)
  }
}
JS
fi
node "$HERE/prune-payload.mjs" --runtime-only "$NM"

# 4) 替换 bionic 替身
for target in $(find "$STAGE/runtime" -type d -path '*node_modules/node-addon-require-builtin' -not -path '*/.pnpm/*/node_modules/*/node_modules/*'); do
  cp -f "$HERE/shims/node-addon-require-builtin/lib/index.js" "$target/lib/index.js"
done
for target in $(find "$STAGE/runtime" -type d -path '*node_modules/@deepseek-ai/node-addon-system'); do
  cp -f "$HERE/shims/node-addon-system/lib/flock.js" "$target/lib/flock.js"
done

# 5) 预置该 DSH 版本线对应的 hostLinePackages 离线缓存（供首次离线切换用，体积约 ~100 KB）
HOST_LINE_SPECS=$(node --input-type=module - "$REPO/bin/dsh-compatibility.mjs" "$DSH_VER" <<'JS'
import { pathToFileURL } from 'node:url'
const [mod, ver] = process.argv.slice(2)
const { hostLinePackages } = await import(pathToFileURL(mod).href)
for (const [name, pin] of Object.entries(hostLinePackages(ver))) {
  console.log(`${name}@${pin.version}`)
}
JS
)
if [ -n "$HOST_LINE_SPECS" ]; then
  PNPM_CMD=""
  if [ -n "${PAYLOAD_PNPM_DIR:-}" ] && [ -f "$PAYLOAD_PNPM_DIR/bin/pnpm.cjs" ]; then
    PNPM_CMD="node $PAYLOAD_PNPM_DIR/bin/pnpm.cjs"
  elif command -v pnpm >/dev/null 2>&1; then
    PNPM_CMD="pnpm"
  fi
  if [ -n "$PNPM_CMD" ]; then
    OFFLINE_WORK="$WORK/offline-work"
    mkdir -p "$OFFLINE_WORK" "$STAGE/offline-store" "$STAGE/offline-cache"
    python3 - "$OFFLINE_WORK/package.json" "$HOST_LINE_SPECS" <<'PY'
import json, sys
out_path, raw = sys.argv[1], sys.argv[2]
deps = {}
for line in raw.splitlines():
    line = line.strip()
    if not line: continue
    name, ver = line.rsplit('@', 1)
    deps[name] = ver
json.dump({'name': 'dsh-offline-host-line', 'private': True, 'dependencies': deps}, open(out_path, 'w'), indent=2)
PY
    ( cd "$OFFLINE_WORK" && $PNPM_CMD install --ignore-scripts --config.minimum-release-age=0 \
      --config.package-import-method=copy --config.store-dir="$STAGE/offline-store" \
      --config.cache-dir="$STAGE/offline-cache" --config.registry="$REGISTRY" \
      --reporter=append-only ) >/dev/null 2>&1 || echo "警告：预置 hostLinePackages 离线缓存失败，首次切换时将联网拉取" >&2
    find "$STAGE/offline-cache" -mindepth 1 -maxdepth 2 ! -path '*/v11*' -exec rm -rf {} + 2>/dev/null || true
  fi
fi

# 6) 写入运行时元信息（含最低 Node 版本与版本线依赖列表）
MIN_NODE=$(python3 - "$HERE/fetch-termux-node.py" "$DSH_VER" <<'PY'
import importlib.util, sys
spec = importlib.util.spec_from_file_location('ftn', sys.argv[1])
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
rule = mod.active_node_requirement(sys.argv[2])
print(rule.get('minNodeVersion', '24.9.0'))
PY
)
NODE_LABEL=$(python3 - "$HERE/fetch-termux-node.py" "$DSH_VER" <<'PY'
import importlib.util, sys
spec = importlib.util.spec_from_file_location('ftn', sys.argv[1])
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
rule = mod.active_node_requirement(sys.argv[2])
print(rule.get('requirementLabel', '') or f">={rule.get('minNodeVersion', '24.9.0')}")
PY
)
UNPACKED_BYTES=$(du -sb "$STAGE" | awk '{print $1}')
CHANNEL=${RUNTIME_CHANNEL:-$( [[ "$DSH_VER" == *-* ]] && echo "preview" || echo "stable" )}
LABEL=${RUNTIME_LABEL:-"DSH $DSH_VER"}
NOTES=${RUNTIME_NOTES:-""}

python3 - "$STAGE/.runtime-meta.json" "$DSH_VER" "$MIN_NODE" "$NODE_LABEL" "$CHANNEL" "$LABEL" "$UNPACKED_BYTES" <<'PY'
import datetime, json, sys
out, ver, min_node, node_label, channel, label, unpacked = sys.argv[1:8]
doc = {
    'id': ver,
    'version': ver,
    'label': label,
    'channel': channel,
    'minNodeVersion': min_node,
    'nodeRequirementLabel': node_label,
    'unpackedSize': int(unpacked),
    'from': 'download',
    'builtAt': datetime.datetime.now(datetime.timezone.utc).isoformat().replace('+00:00', 'Z'),
}
open(out, 'w', encoding='utf-8').write(json.dumps(doc, indent=2, ensure_ascii=False) + '\n')
PY

# 7) 打包为 .tar.gz（Android 禁止硬链接，一律展开）并生成清单条目
ARCHIVE="$OUT/dsh-runtime-$DSH_VER.tar.gz"
tar -C "$STAGE" --hard-dereference -czf "$ARCHIVE" .
SHA=$(sha256sum "$ARCHIVE" | awk '{print $1}')
SIZE=$(stat -c '%s' "$ARCHIVE")
printf '%s  %s\n' "$SHA" "$(basename "$ARCHIVE")" > "$ARCHIVE.sha256"

URL=${RUNTIME_URL:-$(basename "$ARCHIVE")}
python3 - "$OUT/dsh-runtime-$DSH_VER.json" "$DSH_VER" "$LABEL" "$CHANNEL" "$MIN_NODE" "$NODE_LABEL" "$URL" "$SHA" "$SIZE" "$UNPACKED_BYTES" "$NOTES" <<'PY'
import json, sys
out, ver, label, channel, min_node, node_label, url, sha, size, unpacked, notes = sys.argv[1:12]
entry = {
    'id': ver,
    'version': ver,
    'label': label,
    'channel': channel,
    'minNodeVersion': min_node,
    'nodeRequirementLabel': node_label,
    'url': url,
    'sha256': sha,
    'size': int(size),
    'unpackedSize': int(unpacked),
    'notes': notes,
}
open(out, 'w', encoding='utf-8').write(json.dumps(entry, indent=2, ensure_ascii=False) + '\n')
PY

after=$(du -sm "$STAGE/runtime" | cut -f1)
echo "DSH $DSH_VER 运行时打包完成：${before} MB → ${after} MB；压缩包 $(du -h "$ARCHIVE" | cut -f1)（SHA-256: ${SHA:0:12}…）"
echo "清单条目：$OUT/dsh-runtime-$DSH_VER.json"
