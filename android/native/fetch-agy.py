#!/usr/bin/env python3
"""为原生 bionic APK 准备 Google Antigravity (`agy`) 与最小 Termux glibc 运行集。

用法：
  python3 android/native/fetch-agy.py --arch aarch64|x86_64 --cache <缓存目录> --out <jniLibs/<abi> 目录> \
    [--resolv-path /data/data/io.github.flizzywine.dshtavern.bionic/r] [--local-agy <路径>]

工作原理：
1. 从 Termux glibc-repo 拉取对应架构的 glibc .deb（校验 SHA-256），解出 7 个最小运行库。
2. 拉取官方 agy 二进制（校验 SHA-512；或使用 --local-agy），对 aarch64 应用 VA39 内存补丁。
3. 原地重命名 ELF 依赖与符号版本表（libg*.so），避免与 Android bionic 同名库冲突并满足 jniLibs 规则：
   - libc.so.6 等 6 个库 → libgc.so / libgm.so / libgdl.so / libgpthread.so / libgrt.so / libgresolv.so
   - ld-linux-*.so.* → libgld.so（保留原 SONAME，仅把内置的 libc.so.6 改为 libgc.so）
   - agy → libagy_bin.so（DT_NEEDED / DT_VERNEED 同步指向 libg*.so）
   - libc.so.6 内置的 Termux resolv.conf / hosts 路径原地改写为 --resolv-path 与 /system/etc/hosts
"""
import argparse, hashlib, io, json, lzma, os, pathlib, shutil, struct, sys, tarfile, urllib.request

GLIBC_MIRROR = os.environ.get('TERMUX_GLIBC_MIRROR', 'https://packages.termux.dev/apt/termux-glibc').rstrip('/')
AGY_MANIFEST_BASE = os.environ.get(
    'AGY_MANIFEST_BASE',
    'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests',
).rstrip('/')
AGY_MANIFEST_MAP = {
    'aarch64': 'linux_arm64.json',
    'x86_64': 'linux_x64.json',
}
LD_NAME_MAP = {
    'aarch64': 'ld-linux-aarch64.so.1',
    'x86_64': 'ld-linux-x86-64.so.2',
}
# 注意：ld-linux 不在此映射中，它的 SONAME / DT_NEEDED 必须保留原名（由 execv 直接加载进内存），
# 仅落盘文件名为 libgld.so，并原地修补其内部硬编码的 libc.so.6。
RENAME = {
    'libc.so.6': 'libgc.so',
    'libm.so.6': 'libgm.so',
    'libdl.so.2': 'libgdl.so',
    'libpthread.so.0': 'libgpthread.so',
    'librt.so.1': 'libgrt.so',
    'libresolv.so.2': 'libgresolv.so',
}

DT_NULL, DT_NEEDED, DT_STRTAB, DT_SONAME, DT_RPATH, DT_RUNPATH = 0, 1, 5, 14, 15, 29
DT_VERNEED, DT_VERNEEDNUM = 0x6ffffffe, 0x6fffffff


def fetch_bytes(url, timeout=180):
    with urllib.request.urlopen(url, timeout=timeout) as r:
        return r.read()


def fetch_glibc_pkg(arch, cache_dir):
    """下载并解包 Termux glibc 最小运行库集合，返回 (glibc_lib_dir, meta_dict)。"""
    raw = fetch_bytes(f'{GLIBC_MIRROR}/dists/glibc/stable/binary-{arch}/Packages', timeout=120).decode()
    meta = None
    for block in raw.split('\n\n'):
        fields = {}
        for line in block.splitlines():
            if ':' in line and not line.startswith(' '):
                k, v = line.split(':', 1)
                fields[k] = v.strip()
        if fields.get('Package') == 'glibc':
            meta = fields
            break
    if not meta:
        raise SystemExit(f'Termux glibc 索引中找不到 glibc ({arch})')

    debs_dir = cache_dir / 'debs'
    debs_dir.mkdir(parents=True, exist_ok=True)
    deb_path = debs_dir / pathlib.Path(meta['Filename']).name
    if not deb_path.exists() or hashlib.sha256(deb_path.read_bytes()).hexdigest() != meta['SHA256']:
        blob = fetch_bytes(f"{GLIBC_MIRROR}/{meta['Filename']}", timeout=180)
        if hashlib.sha256(blob).hexdigest() != meta['SHA256']:
            raise SystemExit(f'glibc deb SHA-256 校验失败：{deb_path.name}')
        deb_path.write_bytes(blob)

    out = cache_dir / f'glibc-{arch}-{meta["Version"]}'
    wanted = set(RENAME.keys()) | {LD_NAME_MAP[arch]}
    if not all((out / name).is_file() for name in wanted):
        if out.exists():
            shutil.rmtree(out)
        out.mkdir(parents=True)
        blob = deb_path.read_bytes()
        assert blob[:8] == b'!<arch>\n', f'{deb_path}: not an ar archive'
        pos = 8
        extracted = False
        while pos < len(blob):
            name = blob[pos:pos + 16].decode().strip().rstrip('/')
            size = int(blob[pos + 48:pos + 58].decode().strip())
            body = blob[pos + 60:pos + 60 + size]
            pos += 60 + size + (size & 1)
            if name.startswith('data.tar.xz'):
                with tarfile.open(fileobj=io.BytesIO(lzma.decompress(body))) as t:
                    for m in t.getmembers():
                        base = os.path.basename(m.name)
                        if '/glibc/lib/' in m.name and base in wanted and m.isfile():
                            (out / base).write_bytes(t.extractfile(m).read())
                extracted = True
                break
        if not extracted or not all((out / name).is_file() for name in wanted):
            missing = [n for n in sorted(wanted) if not (out / n).is_file()]
            raise SystemExit(f'glibc 解包缺少必要文件：{missing}')
    return out, {'version': meta['Version'], 'sha256': meta['SHA256']}


def fetch_agy_binary(arch, cache_dir, local_agy=None):
    """获取指定架构的 agy 原始二进制，返回 (bin_path, meta_dict)。"""
    if local_agy:
        p = pathlib.Path(local_agy).resolve()
        if not p.is_file():
            raise SystemExit(f'--local-agy 不存在：{p}')
        return p, {'source': str(p), 'sha256': hashlib.sha256(p.read_bytes()).hexdigest()}

    manifest_url = f'{AGY_MANIFEST_BASE}/{AGY_MANIFEST_MAP[arch]}'
    try:
        manifest = json.loads(fetch_bytes(manifest_url, timeout=60).decode())
    except Exception as e:
        # x86_64 模拟器调试时若官方清单暂不可用，允许回退本机已安装的 agy
        if arch == 'x86_64':
            host_agy = shutil.which('agy')
            if host_agy:
                p = pathlib.Path(host_agy).resolve()
                print(f'警告：读取 {manifest_url} 失败（{e}），回退使用本机 x86_64 agy：{p}', file=sys.stderr)
                return p, {'source': str(p), 'sha256': hashlib.sha256(p.read_bytes()).hexdigest()}
        raise SystemExit(f'获取 agy 清单失败（{manifest_url}）：{e}')

    version = manifest['version']
    url = manifest['url']
    sha512 = manifest.get('sha512', '')
    agy_dir = cache_dir / f'agy-{arch}-{version}'
    bin_path = agy_dir / 'antigravity'
    if not bin_path.is_file():
        tgz = cache_dir / f'agy-{arch}-{version}.tar.gz'
        if not tgz.exists() or (sha512 and hashlib.sha512(tgz.read_bytes()).hexdigest() != sha512):
            blob = fetch_bytes(url, timeout=300)
            if sha512 and hashlib.sha512(blob).hexdigest() != sha512:
                raise SystemExit(f'agy {version} ({arch}) SHA-512 校验失败')
            tgz.write_bytes(blob)
        if agy_dir.exists():
            shutil.rmtree(agy_dir)
        agy_dir.mkdir(parents=True)
        with tarfile.open(tgz, 'r:gz') as t:
            for m in t.getmembers():
                base = os.path.basename(m.name)
                if base in ('antigravity', 'agy') and m.isfile():
                    bin_path.write_bytes(t.extractfile(m).read())
                    bin_path.chmod(0o755)
                    break
        if not bin_path.is_file():
            raise SystemExit(f'{tgz} 中未找到 antigravity/agy 二进制')
    return bin_path, {'version': version, 'url': url, 'sha512': sha512}


def apply_va39_patch(data: bytearray):
    """对 ARM64 agy 应用 TCMalloc VA39 与 faccessat2 兼容补丁（来源：wallentx/antigravity-cli-termux）。"""
    def get(off):
        return struct.unpack_from('<I', data, off)[0]

    def put(off, word):
        struct.pack_into('<I', data, off, word)

    lo, hi = 0, len(data)
    ubfx_count = lsl_count = mask_count = mmap_count = word_count = faccessat2_count = 0
    for off in range(lo, hi, 4):
        w = get(off)
        if (w & 0x7F800000) == 0x53000000:
            immr, imms = (w >> 16) & 0x3F, (w >> 10) & 0x3F
            if immr == 42 and imms == 44:
                put(off, (w & ~((0x3F << 16) | (0x3F << 10))) | (35 << 16) | (37 << 10))
                ubfx_count += 1
            elif immr == 22 and imms == 21:
                put(off, (w & ~((0x3F << 16) | (0x3F << 10))) | (29 << 16) | (28 << 10))
                lsl_count += 1
    for off in range(lo, hi - 4, 4):
        if get(off) == 0x92D3800A and get(off + 4) == 0xF2E0000A:
            put(off, 0x9280000A)
            put(off + 4, 0xD35DFD4A)
            mask_count += 1
    for off in range(lo, hi, 4):
        if get(off) == 0xF2E00029:
            put(off, 0xD3596129)
            mmap_count += 1
    word_rewrites = {
        0xD2C20009: 0xD2C00409, 0xD2C2000A: 0xD2C0040A, 0xF2C20008: 0xF2DFF408,
        0xF2C20009: 0xF2DFF409, 0xD2C10009: 0xD2C00209, 0xD2C1000A: 0xD2C0020A,
        0xF2C38008: 0xF2DFF708, 0xF2C38009: 0xF2DFF709, 0x92560A6C: 0x925D0A6C,
        0x92560A6A: 0x925D0A6A, 0xD2C3000D: 0xD2C0060D, 0xD2C3000C: 0xD2C0060C,
        0xD2C08008: 0xD2C00108,
    }
    for off in range(lo, hi, 4):
        w = get(off)
        if w in word_rewrites:
            put(off, word_rewrites[w])
            word_count += 1
    for off in range(0, len(data) - 12, 4):
        if (
            get(off) == 0xAA1F03E5
            and get(off + 4) == 0xAA1F03E6
            and get(off + 8) == 0xD28036E0
            and (get(off + 12) & 0xFC000000) == 0x94000000
        ):
            put(off + 8, 0xD2800600)
            faccessat2_count += 1
    stats = {
        'ubfx': ubfx_count, 'lsl': lsl_count, 'mask': mask_count,
        'mmap': mmap_count, 'words': word_count, 'faccessat2': faccessat2_count,
    }
    if ubfx_count == 0 or lsl_count == 0:
        raise SystemExit(f'VA39 补丁未命中关键指令（可能上游 agy 结构已变）：{stats}')
    return stats


class Elf:
    def __init__(self, data: bytearray, label: str):
        self.label = label
        self.data = data
        d = self.data
        assert d[:4] == b'\x7fELF' and d[4] == 2 and d[5] == 1, f'{label}: not ELF64 LE'
        phoff, = struct.unpack_from('<Q', d, 0x20)
        phentsize, phnum = struct.unpack_from('<HH', d, 0x36)
        self.loads, dyn = [], None
        for i in range(phnum):
            p_type, _, off, vaddr, _, filesz, _, align = struct.unpack_from('<IIQQQQQQ', d, phoff + i * phentsize)
            if p_type == 1:
                self.loads.append((vaddr, off, filesz, align))
            if p_type == 2:
                dyn = (off, filesz)
        self.entries = []
        for o in range(dyn[0], dyn[0] + dyn[1], 16):
            tag, val = struct.unpack_from('<qQ', d, o)
            if tag == DT_NULL:
                break
            self.entries.append((tag, val))
        tags = dict(self.entries)
        self.strtab = self.off(tags[DT_STRTAB])
        self.verneed = (self.off(tags[DT_VERNEED]), tags[DT_VERNEEDNUM]) if DT_VERNEED in tags else None

    def off(self, vaddr):
        for v, o, size, _ in self.loads:
            if v <= vaddr < v + size:
                return o + vaddr - v
        raise ValueError(f'{self.label}: vaddr {hex(vaddr)} not mapped')

    def string(self, index):
        start = self.strtab + index
        return self.data[start:self.data.index(0, start)].decode()

    def refs(self):
        out = [
            (('needed' if t == DT_NEEDED else 'soname' if t == DT_SONAME else 'runpath'), v)
            for t, v in self.entries if t in (DT_NEEDED, DT_SONAME, DT_RPATH, DT_RUNPATH)
        ]
        if self.verneed:
            pos, count = self.verneed
            for _ in range(count):
                _, _, vn_file, _, vn_next = struct.unpack_from('<HHIII', self.data, pos)
                out.append(('verneed', vn_file))
                if not vn_next:
                    break
                pos += vn_next
        return out

    def rewrite_str(self, index, new):
        start = self.strtab + index
        end = self.data.index(0, start)
        old = self.string(index)
        if index and self.data[start - 1] != 0:
            raise SystemExit(f'{self.label}: "{old}" 与其他字符串共享后缀，不能原地改写')
        enc = new.encode()
        if len(enc) > end - start:
            raise SystemExit(f'{self.label}: 新名 "{new}" 长于 "{old}"')
        self.data[start:end] = enc + b'\0' * (end - start - len(enc))

    def patch_cstr(self, old_s, new_s):
        old_b, new_b = old_s.encode() + b'\0', new_s.encode() + b'\0'
        if len(new_b) > len(old_b):
            raise SystemExit(f'{self.label}: "{new_s}" ({len(new_b)}B) 长于 "{old_s}" ({len(old_b)}B)')
        padded = new_b + b'\0' * (len(old_b) - len(new_b))
        count, pos = 0, 0
        while True:
            idx = self.data.find(old_b, pos)
            if idx < 0:
                break
            self.data[idx:idx + len(old_b)] = padded
            count += 1
            pos = idx + len(old_b)
        return count


def apply_x86_64_faccessat2_patch(data: bytearray):
    """将 x86_64 agy 中 Go unix.Faccessat 的 faccessat2(439) 改为 faccessat(269)，绕过 Android App seccomp SIGSYS。"""
    # 特征：xor r8d,r8d (45 31 c0) ; mov r9d,r8d (45 89 c1) ; mov eax,439 (b8 b7 01 00 00) ; call rel32 (e8)
    pat = b'\x45\x31\xc0\x45\x89\xc1\xb8\xb7\x01\x00\x00\xe8'
    rep = b'\x45\x31\xc0\x45\x89\xc1\xb8\x0d\x01\x00\x00\xe8'
    count, pos = 0, 0
    while True:
        idx = data.find(pat, pos)
        if idx < 0:
            break
        data[idx:idx + len(pat)] = rep
        count += 1
        pos = idx + len(pat)
    return count


def pack_to_jnilibs(arch, glibc_dir, agy_bin, out_dir, resolv_path):
    out_dir.mkdir(parents=True, exist_ok=True)
    # 1) 打包 6 个 glibc 库 → libg*.so
    for orig, renamed in RENAME.items():
        data = bytearray((glibc_dir / orig).read_bytes())
        elf = Elf(data, orig)
        for kind, idx in elf.refs():
            if kind in ('needed', 'soname', 'verneed'):
                old = elf.string(idx)
                if old in RENAME:
                    elf.rewrite_str(idx, RENAME[old])
        if orig == 'libc.so.6':
            c1 = elf.patch_cstr('/data/data/com.termux/files/usr/glibc/etc/resolv.conf', resolv_path)
            c2 = elf.patch_cstr('/data/data/com.termux/files/usr/glibc/etc/hosts', '/system/etc/hosts')
            if c1 < 1:
                raise SystemExit('libc.so.6 中未找到 Termux resolv.conf 路径')
            print(f'  [{arch}] libc.so.6 → {renamed} (resolv.conf={c1} → {resolv_path}, hosts={c2})')
        target = out_dir / renamed
        target.write_bytes(elf.data)
        target.chmod(0o755)

    # 2) 打包 ld-linux → libgld.so（保留原 SONAME，修补内置 libc.so.6 → libgc.so）
    ld_name = LD_NAME_MAP[arch]
    ld_data = bytearray((glibc_dir / ld_name).read_bytes())
    ld_elf = Elf(ld_data, ld_name)
    c_ld = ld_elf.patch_cstr('libc.so.6', 'libgc.so')
    if c_ld < 1:
        raise SystemExit(f'{ld_name} 中未找到内置 libc.so.6 引用')
    ld_target = out_dir / 'libgld.so'
    ld_target.write_bytes(ld_elf.data)
    ld_target.chmod(0o755)
    print(f'  [{arch}] {ld_name} → libgld.so (libc.so.6={c_ld})')

    # 3) 打包 agy → libagy_bin.so（aarch64 应用 VA39 + faccessat2 补丁；x86_64 应用 faccessat2 补丁）
    agy_data = bytearray(agy_bin.read_bytes())
    va39_stats = None
    if arch == 'aarch64':
        va39_stats = apply_va39_patch(agy_data)
        print(f'  [{arch}] VA39 补丁已应用：{va39_stats}')
    elif arch == 'x86_64':
        c_fac = apply_x86_64_faccessat2_patch(agy_data)
        print(f'  [{arch}] faccessat2 → faccessat 补丁已应用：{c_fac} 处')
    agy_elf = Elf(agy_data, agy_bin.name)
    if arch == 'aarch64':
        bad_align = [hex(a) for _, _, _, a in agy_elf.loads if a < 0x4000]
        if bad_align:
            raise SystemExit(f'arm64 agy 存在小于 16 KB 的 PT_LOAD 对齐：{bad_align}')
    for kind, idx in agy_elf.refs():
        if kind in ('needed', 'soname', 'verneed'):
            old = agy_elf.string(idx)
            if old in RENAME:
                agy_elf.rewrite_str(idx, RENAME[old])
    agy_target = out_dir / 'libagy_bin.so'
    agy_target.write_bytes(agy_elf.data)
    agy_target.chmod(0o755)
    print(f'  [{arch}] {agy_bin.name} → libagy_bin.so ({agy_target.stat().st_size / 1024 / 1024:.1f} MB)')
    return va39_stats


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--arch', required=True, choices=['aarch64', 'x86_64'])
    ap.add_argument('--cache', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--resolv-path', default='/data/data/io.github.flizzywine.dshtavern.bionic/r')
    ap.add_argument('--local-agy', default=None)
    args = ap.parse_args()

    cache_dir = pathlib.Path(args.cache)
    cache_dir.mkdir(parents=True, exist_ok=True)
    glibc_dir, glibc_meta = fetch_glibc_pkg(args.arch, cache_dir)
    agy_bin, agy_meta = fetch_agy_binary(args.arch, cache_dir, args.local_agy or None)
    va39_stats = pack_to_jnilibs(args.arch, glibc_dir, agy_bin, pathlib.Path(args.out), args.resolv_path)

    lock = {'arch': args.arch, 'glibc': glibc_meta, 'agy': agy_meta, 'va39': va39_stats, 'resolv_path': args.resolv_path}
    (cache_dir / f'lock-{args.arch}.json').write_text(json.dumps(lock, indent=2) + '\n')


if __name__ == '__main__':
    main()
