'use strict';
// Node 独立进程 APK 直读完整性校验（防 Java 层 PMS Hook / 一键去签）：
// 1) 通过 /proc/<ppid>/maps 独立反查宿主进程真实映射的 base.apk，并与环境变量传入路径交叉比对；
// 2) 只随机读取 APK 尾部的 ZIP EOCD、Central Directory 与 APK Signing Block（v2/v3/v3.1），
//    零解压且不扫描 500MB 载荷，数毫秒内提取签名证书 SHA-256 与顶层 classes*.dex 列表；
// 3) 以单行 DSH_NATIVE_EVENT {"kind":"apk_integrity",...} 回传 TavernService 参与双端交叉判定。

const fs = require('node:fs');
const crypto = require('node:crypto');

const NATIVE_EVENT_PREFIX = 'DSH_NATIVE_EVENT ';
const PKG_PARTS = ['io', 'github', 'flizzywine', 'dshtavern', 'bionic'];

// 官方发布证书 SHA-256（32 字节与 0x5A 异或存储，与 Java 侧 ApkIntegrity.java 保持一致）。
const SIGNER_XOR_MASK = 0x5a;
const SIGNER_MASKED_BYTES = [
  0x2e, 0xcc, 0xf9, 0xf9, 0x67, 0x34, 0x01, 0x86,
  0x58, 0x48, 0x21, 0x21, 0xcd, 0x55, 0xd7, 0x25,
  0xe7, 0xa1, 0xff, 0xa4, 0xc6, 0xd2, 0x97, 0x63,
  0x7b, 0x81, 0x84, 0x22, 0xe9, 0xf9, 0x7d, 0xad,
];

const APK_SIG_BLOCK_MAGIC = Buffer.from('APK Sig Block 42', 'ascii');
const APK_SIG_V2_ID = 0x7109871a;
const APK_SIG_V3_ID = 0xf05368c0;
const APK_SIG_V31_ID = 0x1b93ad61;
const ZIP_EOCD_SIG = 0x06054b50;
const ZIP_CD_SIG = 0x02014b50;
const MAX_SIG_BLOCK_BYTES = 32 * 1024 * 1024;
const MAX_CD_BYTES = 32 * 1024 * 1024;
const TOP_DEX_RE = /^classes\d*\.dex$/;
const SYSTEM_APK_PREFIXES = ['/system/', '/system_ext/', '/vendor/', '/product/', '/apex/', '/odm/'];

function officialPackageName() {
  return PKG_PARTS.join('.');
}

function expectedOfficialSigner() {
  const bytes = Buffer.allocUnsafe(SIGNER_MASKED_BYTES.length);
  for (let i = 0; i < SIGNER_MASKED_BYTES.length; i++) {
    bytes[i] = (SIGNER_MASKED_BYTES[i] ^ SIGNER_XOR_MASK) & 0xff;
  }
  return bytes.toString('hex');
}

function normalizeHex(raw) {
  return String(raw || '').replace(/:/g, '').trim().toLowerCase();
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function readExact(fd, length, position) {
  const buf = Buffer.allocUnsafe(length);
  let offset = 0;
  while (offset < length) {
    const n = fs.readSync(fd, buf, offset, length - offset, position + offset);
    if (n <= 0) throw new Error('unexpected eof');
    offset += n;
  }
  return buf;
}

function readUInt64LEAsSafeNumber(buf, offset) {
  const val = buf.readBigUInt64LE(offset);
  if (val > BigInt(Number.MAX_SAFE_INTEGER)) return -1;
  return Number(val);
}

function findCentralDirectory(fd, fileSize) {
  const maxScan = Math.min(fileSize, 22 + 65535);
  const tailStart = fileSize - maxScan;
  const tail = readExact(fd, maxScan, tailStart);
  for (let pos = maxScan - 22; pos >= 0; pos--) {
    if (tail.readUInt32LE(pos) === ZIP_EOCD_SIG) {
      const commentLen = tail.readUInt16LE(pos + 20);
      if (pos + 22 + commentLen === maxScan) {
        let cdSize = tail.readUInt32LE(pos + 12);
        let cdOffset = tail.readUInt32LE(pos + 16);
        if ((cdOffset === 0xffffffff || cdSize === 0xffffffff) && pos >= 20) {
          const locPos = pos - 20;
          if (tail.readUInt32LE(locPos) === 0x07064b50) {
            const zip64EocdOffset = readUInt64LEAsSafeNumber(tail, locPos + 8);
            if (zip64EocdOffset >= 0 && zip64EocdOffset + 56 <= fileSize) {
              const z64 = readExact(fd, 56, zip64EocdOffset);
              if (z64.readUInt32LE(0) === 0x06064b50) {
                cdSize = readUInt64LEAsSafeNumber(z64, 40);
                cdOffset = readUInt64LEAsSafeNumber(z64, 48);
              }
            }
          }
        }
        return { cdOffset, cdSize };
      }
    }
  }
  return null;
}

function parseCentralDirectory(cdBuf) {
  const dexEntries = [];
  const extraDex = [];
  let pos = 0;
  const len = cdBuf.length;
  while (pos + 46 <= len) {
    if (cdBuf.readUInt32LE(pos) !== ZIP_CD_SIG) break;
    const nameLen = cdBuf.readUInt16LE(pos + 28);
    const extraLen = cdBuf.readUInt16LE(pos + 30);
    const commentLen = cdBuf.readUInt16LE(pos + 32);
    const next = pos + 46 + nameLen + extraLen + commentLen;
    if (next > len) break;
    const name = cdBuf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    if (TOP_DEX_RE.test(name)) {
      dexEntries.push(name);
      if (name !== 'classes.dex') extraDex.push(name);
    }
    pos = next;
  }
  return { dexEntries, extraDex };
}

function readLengthPrefixed(buf, state) {
  if (state.offset + 4 > buf.length) return null;
  const len = buf.readUInt32LE(state.offset);
  state.offset += 4;
  if (len > buf.length - state.offset) return null;
  const slice = buf.subarray(state.offset, state.offset + len);
  state.offset += len;
  return slice;
}

function extractSchemeSigners(valueBuf, outSet) {
  const topState = { offset: 0 };
  const signersSeq = readLengthPrefixed(valueBuf, topState);
  if (!signersSeq) return;
  const seqState = { offset: 0 };
  while (seqState.offset < signersSeq.length) {
    const signer = readLengthPrefixed(signersSeq, seqState);
    if (!signer) break;
    const signerState = { offset: 0 };
    const signedData = readLengthPrefixed(signer, signerState);
    if (!signedData) continue;
    const sdState = { offset: 0 };
    // 跳过 digests
    if (!readLengthPrefixed(signedData, sdState)) continue;
    // 读取 certificates，取第一张为主签名证书
    const certs = readLengthPrefixed(signedData, sdState);
    if (!certs) continue;
    const certState = { offset: 0 };
    const primaryCert = readLengthPrefixed(certs, certState);
    if (primaryCert && primaryCert.length > 0) {
      outSet.add(sha256Hex(primaryCert));
    }
  }
}

function readApkSigningBlockSigners(fd, cdOffset) {
  if (cdOffset < 32) return { hasSigningBlock: false, signers: [] };
  const footer = readExact(fd, 24, cdOffset - 24);
  if (!footer.subarray(8, 24).equals(APK_SIG_BLOCK_MAGIC)) {
    return { hasSigningBlock: false, signers: [] };
  }
  const sizeOfBlock = readUInt64LEAsSafeNumber(footer, 0);
  if (sizeOfBlock < 24 || sizeOfBlock > MAX_SIG_BLOCK_BYTES) {
    return { hasSigningBlock: false, signers: [] };
  }
  const totalSize = sizeOfBlock + 8;
  const blockStart = cdOffset - totalSize;
  if (blockStart < 0) return { hasSigningBlock: false, signers: [] };
  const block = readExact(fd, totalSize, blockStart);
  const headSize = readUInt64LEAsSafeNumber(block, 0);
  if (headSize !== sizeOfBlock) return { hasSigningBlock: false, signers: [] };

  const outSet = new Set();
  let pos = 8;
  const pairsEnd = block.length - 24;
  while (pos + 12 <= pairsEnd) {
    const pairLen = readUInt64LEAsSafeNumber(block, pos);
    pos += 8;
    if (pairLen < 4 || pairLen > pairsEnd - pos) break;
    const id = block.readUInt32LE(pos);
    const valBuf = block.subarray(pos + 4, pos + pairLen);
    pos += pairLen;
    if (id === APK_SIG_V2_ID || id === APK_SIG_V3_ID || id === APK_SIG_V31_ID) {
      extractSchemeSigners(valBuf, outSet);
    }
  }
  return { hasSigningBlock: true, signers: [...outSet] };
}

function inspectApkFile(apkPath) {
  if (!apkPath || typeof apkPath !== 'string') {
    return { readable: false, error: 'missing apk path', hasSigningBlock: false, signers: [], dexEntries: [], extraDex: [] };
  }
  let fd;
  try {
    fd = fs.openSync(apkPath, 'r');
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size < 22) {
      return { readable: false, error: 'apk file invalid', hasSigningBlock: false, signers: [], dexEntries: [], extraDex: [] };
    }
    const cd = findCentralDirectory(fd, stat.size);
    if (!cd || cd.cdOffset < 0 || cd.cdSize < 0 || cd.cdSize > MAX_CD_BYTES || cd.cdOffset + cd.cdSize > stat.size) {
      return { readable: false, error: 'invalid zip central directory', hasSigningBlock: false, signers: [], dexEntries: [], extraDex: [] };
    }
    const cdBuf = readExact(fd, cd.cdSize, cd.cdOffset);
    const { dexEntries, extraDex } = parseCentralDirectory(cdBuf);
    const { hasSigningBlock, signers } = readApkSigningBlockSigners(fd, cd.cdOffset);
    return { readable: true, error: null, hasSigningBlock, signers, dexEntries, extraDex };
  } catch (err) {
    return {
      readable: false,
      error: String((err && err.message) || err),
      hasSigningBlock: false,
      signers: [],
      dexEntries: [],
      extraDex: [],
    };
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

function parseApkPathFromMapsText(mapsText, expectedPkg = officialPackageName()) {
  if (!mapsText || typeof mapsText !== 'string') return '';
  const candidates = new Set();
  for (const rawLine of mapsText.split('\n')) {
    const idx = rawLine.indexOf('/');
    if (idx < 0) continue;
    const p = rawLine.slice(idx).trim().replace(/\s+\(deleted\)$/, '');
    if (!p.endsWith('.apk')) continue;
    if (SYSTEM_APK_PREFIXES.some((prefix) => p.startsWith(prefix))) continue;
    candidates.add(p);
  }
  const list = [...candidates];
  if (!list.length) return '';
  // 优先匹配包含官方包名且为 base.apk 的映射
  const exact = list.find((p) => p.includes(expectedPkg) && p.endsWith('/base.apk'));
  if (exact) return exact;
  const byPkg = list.find((p) => p.includes(expectedPkg));
  if (byPkg) return byPkg;
  const dataBase = list.find((p) => p.startsWith('/data/app/') && p.endsWith('/base.apk'));
  if (dataBase) return dataBase;
  return list[0];
}

function discoverApkPathFromProcMaps(ppid = process.ppid, expectedPkg = officialPackageName()) {
  if (!ppid || ppid <= 1) return '';
  try {
    const text = fs.readFileSync(`/proc/${ppid}/maps`, 'utf8');
    return parseApkPathFromMapsText(text, expectedPkg);
  } catch {
    return '';
  }
}

function canonicalPath(p) {
  if (!p) return '';
  try {
    return fs.realpathSync(p);
  } catch {
    return String(p).trim();
  }
}

function verifyAndroidApk({
  envApkPath = process.env.DSH_ANDROID_APK_PATH || '',
  mapsApkPath = discoverApkPathFromProcMaps(),
  expectedSigner = expectedOfficialSigner(),
} = {}) {
  const want = normalizeHex(expectedSigner);
  const envPath = String(envApkPath || '').trim();
  const procPath = String(mapsApkPath || '').trim();
  const pathMismatch = Boolean(envPath && procPath && canonicalPath(envPath) !== canonicalPath(procPath));
  // 若 /proc/<ppid>/maps 独立反查到了真实映射 APK，则以它为优先核验对象，防止 Java 层传入伪造路径。
  const targetPath = procPath || envPath;
  const inspection = inspectApkFile(targetPath);

  const reasons = [];
  if (pathMismatch) reasons.push('NODE_APK_PATH_MISMATCH');
  if (!inspection.readable) {
    reasons.push('NODE_APK_UNREADABLE');
  } else {
    if (!inspection.signers.length) {
      reasons.push('NODE_SIGNER_MISSING');
    } else if (inspection.signers.some((s) => normalizeHex(s) !== want)) {
      reasons.push('NODE_SIGNER_MISMATCH');
    }
    if (inspection.extraDex.length) {
      reasons.push('NODE_EXTRA_DEX');
    }
  }

  return {
    kind: 'apk_integrity',
    ok: reasons.length === 0,
    apkPath: targetPath,
    envApkPath: envPath,
    mapsApkPath: procPath,
    pathMismatch,
    hasSigningBlock: inspection.hasSigningBlock,
    signers: inspection.signers,
    extraDex: inspection.extraDex,
    reasons,
    ...(inspection.error ? { error: inspection.error } : {}),
  };
}

function shouldRunOnStartup(argv = process.argv, env = process.env) {
  if (!env || env.DSH_TAVERN_ANDROID_EVENTS !== '1') return false;
  if (!env.DSH_ANDROID_APK_PATH) return false;
  if (env.DSH_ANDROID_APK_INTEGRITY_DONE === '1') return false;
  return Array.isArray(argv) && argv.some((arg) => /[\\/]@deepseek-ai[\\/]dsh[\\/]lib[\\/]bin\.js$/.test(String(arg)));
}

function runAndEmit({
  env = process.env,
  writeLine = (line) => process.stdout.write(`${line}\n`),
  mapsApkPath,
} = {}) {
  const result = verifyAndroidApk({
    envApkPath: env && env.DSH_ANDROID_APK_PATH,
    ...(mapsApkPath !== undefined ? { mapsApkPath } : {}),
  });
  try {
    globalThis.__dshAndroidApkIntegrity = result;
  } catch {}
  try {
    writeLine(`${NATIVE_EVENT_PREFIX}${JSON.stringify(result)}`);
  } catch {}
  return result;
}

module.exports = {
  officialPackageName,
  expectedOfficialSigner,
  inspectApkFile,
  parseApkPathFromMapsText,
  discoverApkPathFromProcMaps,
  verifyAndroidApk,
  shouldRunOnStartup,
  runAndEmit,
};
