#!/usr/bin/env bash
# 不用 Gradle 打出原生原型 APK：javac + d8 + aapt2 + zipalign + apksigner。
#   bash android/native/build-apk.sh <src> <dsh-home>
# <src> 与 <dsh-home> 的准备方式见 README（git archive + 隔离的命令行版安装）。
# 产物：output/native-proto/apk/dsh-tavern-bionic-debug.apk（含 arm64-v8a 与 x86_64）。
# 正式版：RELEASE=1 RELEASE_KEYSTORE=<jks> RELEASE_KEY_ALIAS=<alias> RELEASE_KEY_PASS_FILE=<口令文件>
#   APK_URL=<发布后的下载地址> → 关闭 debuggable、用发布密钥签名，产物 dsh-tavern-beta-<versionName>.apk。
set -euo pipefail
HERE=$(cd -- "$(dirname -- "$0")" && pwd)
REPO=$(cd -- "$HERE/../.." && pwd)
SRC=$1; DSH_HOME=$2
OUT=${OUT:-$REPO/output/native-proto/apk}
SDK=${ANDROID_HOME:-$HOME/Android/Sdk}
BT=${BUILD_TOOLS:-$SDK/build-tools/36.0.0}
JAR=${ANDROID_JAR:-$SDK/platforms/android-36/android.jar}
JDK=${JAVA_HOME:-$HOME/devtools/jdk-17.0.20.1+1}
PKG=io.github.flizzywine.dshtavern.bionic
DEVICE_ROOT=/data/user/0/$PKG/files/t
VERSION_CODE=${VERSION_CODE:-5}
VERSION_NAME=${VERSION_NAME:-0.5.0-proto+$(git -C "$REPO" rev-parse --short HEAD)}
WITH_AGY=${WITH_AGY:-0}
if [ -z "${APK_ABIS:-}" ]; then
  if [ "$WITH_AGY" = 1 ]; then APK_ABIS="aarch64:arm64-v8a"; else APK_ABIS="aarch64:arm64-v8a x86_64:x86_64"; fi
fi
TERMUX=$REPO/output/native-proto
mkdir -p "$OUT"

# 1) Termux 的 node（每个 ABI 一份），改名进 jniLibs；WITH_AGY=1 时同步打入 glibc + agy
rm -rf "$OUT/jniLibs"
for pair in $APK_ABIS; do
  arch=${pair%%:*}; abi=${pair#*:}
  if [ "${REFRESH_TERMUX_NODE:-0}" = 1 ] || ! python3 "$HERE/fetch-termux-node.py" --verify-dir "$TERMUX/termux-$arch" >/dev/null 2>&1; then
    python3 "$HERE/fetch-termux-node.py" --arch "$arch" --out "$TERMUX/termux-$arch"
  fi
  python3 "$HERE/pack-jnilibs.py" "$TERMUX/termux-$arch/usr" "$OUT/jniLibs/$abi" >/dev/null
  if [ "$WITH_AGY" = 1 ]; then
    LOCAL_AGY_ARG=()
    if [ "$arch" = "x86_64" ] && [ -n "${LOCAL_AGY_X86_64:-}" ]; then
      LOCAL_AGY_ARG=(--local-agy "$LOCAL_AGY_X86_64")
    elif [ "$arch" = "aarch64" ] && [ -n "${LOCAL_AGY_AARCH64:-}" ]; then
      LOCAL_AGY_ARG=(--local-agy "$LOCAL_AGY_AARCH64")
    fi
    python3 "$HERE/fetch-agy.py" --arch "$arch" --cache "$TERMUX/agy-cache" --out "$OUT/jniLibs/$abi" \
      --resolv-path "/data/data/$PKG/r" "${LOCAL_AGY_ARG[@]}"
  fi
done

# 2) 载荷：DSH 运行时 + profile + 源码，路径改写到应用数据目录
# REUSE_PAYLOAD=1：只改了 Java/清单时跳过最慢的这一步。
if [ "${REUSE_PAYLOAD:-0}" = 1 ] && [ -f "$OUT/payload/payload.tar.gz" ]; then echo "复用已有载荷"; else
FIRST_PAIR=${APK_ABIS%% *}
FIRST_ARCH=${FIRST_PAIR%%:*}
MOBILE_FALLBACK=${PAYLOAD_MOBILE_LAYOUT:-}
if [ -z "$MOBILE_FALLBACK" ] && ! grep -q "dsh-web-mobile" "$DSH_HOME/profiles/tavern/pnpm-lock.yaml" 2>/dev/null; then
  MOBILE_FALLBACK="$REPO/tavern-plugin/packages/dsh-web-mobile"
fi
WITH_AGY="$WITH_AGY" PAYLOAD_SKIP_NATIVE=1 PAYLOAD_MOBILE_LAYOUT="$MOBILE_FALLBACK" \
  bash "$HERE/stage-payload.sh" "$TERMUX/termux-$FIRST_ARCH/usr" "$SRC" "$DSH_HOME" "$OUT/payload" "$DEVICE_ROOT"
fi

# 3) Java → dex
rm -rf "$OUT/classes" "$OUT/dex"; mkdir -p "$OUT/classes" "$OUT/dex"
"$JDK/bin/javac" -nowarn -encoding UTF-8 -source 11 -target 11 -classpath "$JAR" -d "$OUT/classes" \
  $(find "$HERE/app/src" -name '*.java') 2>&1 | grep -v -E 'bootstrap class path|^1 warning$|source value 11|target value 11|To suppress warnings' || true
"$BT/d8" --min-api 30 --lib "$JAR" --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')

# 3b) 资源：项目图标 → 启动器图标（自适应）+ 启动页品牌图；主题。
rm -rf "$OUT/res" "$OUT/res.zip"
python3 "$HERE/make-icons.py" "$REPO/docs/assets/brand/dsh-tavern-app-icon-512.png" "$OUT/res" >/dev/null
"$BT/aapt2" compile --dir "$OUT/res" -o "$OUT/res.zip"
MANIFEST="$HERE/app/AndroidManifest.xml"
if [ "${RELEASE:-0}" = 1 ]; then
  MANIFEST="$OUT/AndroidManifest.release.xml"
  sed 's/android:debuggable="true"/android:debuggable="false"/' "$HERE/app/AndroidManifest.xml" > "$MANIFEST"
  grep -q 'android:debuggable="false"' "$MANIFEST" || { echo "正式版清单没能关闭 debuggable" >&2; exit 1; }
fi

# 4) 清单 → 基础包；再用 zip 加 dex、jniLibs、载荷（载荷不压缩：已是 gzip，且 openFd 要求 STORED）
"$BT/aapt2" link -o "$OUT/base.apk" -I "$JAR" --manifest "$MANIFEST" -R "$OUT/res.zip" --auto-add-overlay \
  --min-sdk-version 30 --target-sdk-version 35 --version-code "$VERSION_CODE" --version-name "$VERSION_NAME"
rm -rf "$OUT/assets"; mkdir -p "$OUT/assets"
if [ -d "$HERE/app/assets" ]; then cp -f "$HERE/app/assets/"* "$OUT/assets/"; fi
python3 - "$OUT" <<'PY'
import os, shutil, sys, zipfile
out = sys.argv[1]
shutil.copyfile(f'{out}/base.apk', f'{out}/unsigned.apk')
with zipfile.ZipFile(f'{out}/unsigned.apk', 'a') as z:
    z.write(f'{out}/dex/classes.dex', 'classes.dex', zipfile.ZIP_DEFLATED)
    for abi in sorted(os.listdir(f'{out}/jniLibs')):
        for name in sorted(os.listdir(f'{out}/jniLibs/{abi}')):
            z.write(f'{out}/jniLibs/{abi}/{name}', f'lib/{abi}/{name}', zipfile.ZIP_DEFLATED)
    z.write(f'{out}/payload/payload.tar.gz', 'assets/payload.bin', zipfile.ZIP_STORED)
    z.write(f'{out}/payload/payload-source.json', 'assets/payload-source.json', zipfile.ZIP_DEFLATED)
    if os.path.isfile(f'{out}/payload/payload-runtime.json'):
        z.write(f'{out}/payload/payload-runtime.json', 'assets/payload-runtime.json', zipfile.ZIP_DEFLATED)
    if os.path.isfile(f'{out}/payload/payload-agy-link.json'):
        z.write(f'{out}/payload/payload-agy-link.json', 'assets/payload-agy-link.json', zipfile.ZIP_DEFLATED)
    assets = f'{out}/assets'
    if os.path.isdir(assets):
        for name in sorted(os.listdir(assets)):
            z.write(f'{assets}/{name}', f'assets/{name}', zipfile.ZIP_DEFLATED)
PY

# 5) 对齐 + 签名（默认调试签名；RELEASE=1 用发布密钥）
"$BT/zipalign" -p -f 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
if [ "${RELEASE:-0}" = 1 ]; then
  : "${RELEASE_KEYSTORE:?缺少 RELEASE_KEYSTORE}" "${RELEASE_KEY_ALIAS:?缺少 RELEASE_KEY_ALIAS}" "${RELEASE_KEY_PASS_FILE:?缺少 RELEASE_KEY_PASS_FILE}"
  APK="$OUT/dsh-tavern-beta-$VERSION_NAME.apk"
  # 密钥口令默认与密钥库口令相同（同一个文件给两次，apksigner 会按两行去读）。
  "$BT/apksigner" sign --ks "$RELEASE_KEYSTORE" --ks-pass "file:$RELEASE_KEY_PASS_FILE" \
    --ks-key-alias "$RELEASE_KEY_ALIAS" --v4-signing-enabled false --out "$APK" "$OUT/aligned.apk"
  "$BT/apksigner" verify --print-certs "$APK" | grep -E "Signer #1 certificate (DN|SHA-256)"
else
  KS=${DEBUG_KEYSTORE:-$HOME/.android/debug.keystore}
  APK="$OUT/dsh-tavern-bionic-debug.apk"
  "$BT/apksigner" sign --ks "$KS" --ks-pass pass:android --key-pass pass:android --ks-key-alias androiddebugkey --out "$APK" "$OUT/aligned.apk"
fi
rm -f "$OUT/unsigned.apk" "$OUT/aligned.apk" "$OUT/base.apk" "$APK.idsig" "$OUT/res.zip"
sha256sum "$APK" | tee "$APK.sha256"
# 发布信息：随 APK 一起上传到 GitHub Release（资产名 dsh-tavern-native.json），启动页据此发现新版安装包。
# url 默认是相对地址（与 json 放在同一处）；GitHub 资产会重定向到别的域名，正式发布时用 APK_URL 给绝对地址。
# 同一份内容也写进 android/native/latest.json 提交到 main：启动页先读它（raw → jsDelivr），读不到再读 Release 里的这份。
# 可选：MIN_VERSION_CODE（低于它强制提示）、RELEASE_NOTES（弹窗里的更新内容）、RELEASE_PAGE（「浏览器下载」打开的页面）。
SIGNER=$("$BT/apksigner" verify --print-certs "$APK" | sed -n 's/^Signer #1 certificate SHA-256 digest: //p' | head -1)
python3 - "$APK" "$VERSION_CODE" "$VERSION_NAME" "${APK_URL:-}" "$SIGNER" "${MIN_VERSION_CODE:-0}" "${RELEASE_NOTES:-}" "${RELEASE_PAGE:-}" > "$OUT/dsh-tavern-native.json" <<'PY'
import hashlib, json, os, sys
apk, code, name, url, signer, min_code, notes, page = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4], sys.argv[5], int(sys.argv[6]), sys.argv[7], sys.argv[8]
h = hashlib.sha256()
with open(apk, 'rb') as f:
    for chunk in iter(lambda: f.read(1 << 20), b''): h.update(chunk)
info = {'versionCode': code, 'versionName': name, 'url': url or os.path.basename(apk), 'sha256': h.hexdigest(), 'size': os.path.getsize(apk),
        'minVersionCode': min_code, 'signer': signer.lower(), 'notes': notes, 'page': page}
print(json.dumps(info, indent=2, ensure_ascii=False))
PY
du -h "$APK"
