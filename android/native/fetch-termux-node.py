#!/usr/bin/env python3
"""从 Termux 官方源取 nodejs-lts 及其全部运行依赖，解包成一棵可搬运的 usr 树。

用法：python3 android/native/fetch-termux-node.py --arch aarch64|x86_64 --out <目录>

- 解析 Packages 索引，按 Depends 递归展开（不含 Pre-Depends 以外的推荐/建议包）。
- 每个 .deb 都校验索引给出的 SHA-256，不符直接失败。
- 产物：<out>/usr/{bin,lib,...}，<out>/lock.json 记录包名、版本、SHA-256，供复现和锁定。
"""
import argparse, gzip, hashlib, io, json, lzma, os, pathlib, re, shutil, sys, tarfile, urllib.request

MIRROR = os.environ.get('TERMUX_MIRROR', 'https://packages.termux.dev/apt/termux-main')
PREFIX = 'data/data/com.termux/files/usr'
# 运行 node 用不到、只会把树撑大的包。
SKIP = {'ca-certificates', 'npm', 'resolv-conf'}
COMPAT_FILE = pathlib.Path(__file__).resolve().parents[2] / 'config' / 'dsh-compatibility.json'


def parse_semver(version):
    m = re.search(r'(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?', str(version or ''))
    if not m:
        return None
    prerelease = tuple(int(p) if p.isdigit() else p for p in m.group(4).split('.')) if m.group(4) else None
    return (int(m.group(1)), int(m.group(2)), int(m.group(3)), prerelease)


def compare_semver(a, b):
    va, vb = parse_semver(a), parse_semver(b)
    if va is None or vb is None:
        raise ValueError(f'无法解析版本号：{a!r} vs {b!r}')
    if va[:3] != vb[:3]:
        return -1 if va[:3] < vb[:3] else 1
    pa, pb = va[3], vb[3]
    if pa is None and pb is None:
        return 0
    if pa is None:
        return 1
    if pb is None:
        return -1
    for xa, xb in zip(pa, pb):
        if xa == xb:
            continue
        if isinstance(xa, int) and isinstance(xb, int):
            return -1 if xa < xb else 1
        if isinstance(xa, int):
            return -1
        if isinstance(xb, int):
            return 1
        return -1 if str(xa) < str(xb) else 1
    return -1 if len(pa) < len(pb) else (1 if len(pa) > len(pb) else 0)


def active_node_requirement(dsh_version, compat=None):
    if compat is None:
        compat = json.loads(COMPAT_FILE.read_text(encoding='utf-8'))
    active = {'minNodeVersion': compat.get('minNodeVersion', '24.9.0')}
    for rule in compat.get('nodeRequirements') or []:
        if compare_semver(dsh_version, rule['fromDshVersion']) >= 0:
            active = rule
    return active


def is_node_compatible(node_version, rule):
    parsed = parse_semver(node_version)
    if parsed is None:
        return False
    core = f'{parsed[0]}.{parsed[1]}.{parsed[2]}'
    ranges = rule.get('allowedRanges')
    if ranges:
        return any(
            compare_semver(core, r['min']) >= 0
            and (not r.get('below') or compare_semver(core, r['below']) < 0)
            for r in ranges
        )
    return compare_semver(core, rule['minNodeVersion']) >= 0


def format_node_requirement(rule):
    ranges = rule.get('allowedRanges')
    if ranges:
        parts = [f"{r['min']} <= 版本 < {r['below']}" if r.get('below') else f">= {r['min']}" for r in ranges]
        label = rule.get('requirementLabel')
        return ' 或 '.join(parts) + (f'（{label}）' if label else '')
    return f">= {rule['minNodeVersion']}"


def verify_node_version(node_version, dsh_version=None, compat=None):
    if compat is None:
        compat = json.loads(COMPAT_FILE.read_text(encoding='utf-8'))
    target = dsh_version or compat.get('adaptedDshVersion', '0.2.2-rc.5')
    rule = active_node_requirement(target, compat)
    if not is_node_compatible(node_version, rule):
        raise SystemExit(
            f"Termux Node.js 版本不满足 DSH {target} 要求："
            f"需要 {format_node_requirement(rule)}，当前索引版本为 {node_version}。"
        )
    # 若当前面向 0.2.2，但尚未满足 0.2.3+ 要求，打印非阻塞提示便于升级前核对。
    next_rule = active_node_requirement('0.2.3-0', compat)
    if not is_node_compatible(node_version, next_rule):
        print(
            f"提示：当前 Node.js {node_version} 满足 DSH {target}，"
            f"但未来升级至 DSH 0.2.3+/0.3.0+ 时需要 {format_node_requirement(next_rule)}。",
            file=sys.stderr,
        )


def fetch(url):
    with urllib.request.urlopen(url, timeout=120) as r:
        return r.read()


def packages(arch):
    raw = fetch(f'{MIRROR}/dists/stable/main/binary-{arch}/Packages')
    index = {}
    for block in raw.decode().split('\n\n'):
        fields = {}
        for line in block.splitlines():
            if ':' in line and not line.startswith(' '):
                k, v = line.split(':', 1)
                fields[k] = v.strip()
        if 'Package' in fields:
            index[fields['Package']] = fields
    return index


def deps(field):
    out = []
    for part in (field or '').split(','):
        name = re.split(r'[\s(|]', part.strip(), 1)[0]
        if name:
            out.append(name)
    return out


def resolve(index, root):
    seen, order, todo = set(), [], [root]
    while todo:
        name = todo.pop()
        if name in seen or name in SKIP:
            continue
        if name not in index:
            raise SystemExit(f'索引里找不到依赖：{name}')
        seen.add(name)
        order.append(name)
        todo.extend(deps(index[name].get('Depends')) + deps(index[name].get('Pre-Depends')))
    return order


def extract_deb(blob, dest):
    # ar 格式：找 data.tar.*
    assert blob[:8] == b'!<arch>\n', 'not an ar archive'
    pos = 8
    while pos < len(blob):
        name = blob[pos:pos + 16].decode().strip().rstrip('/')
        size = int(blob[pos + 48:pos + 58].decode().strip())
        body = blob[pos + 60:pos + 60 + size]
        pos += 60 + size + (size & 1)
        if name.startswith('data.tar'):
            if name.endswith('.xz'):
                body = lzma.decompress(body)
            elif name.endswith('.gz'):
                body = gzip.decompress(body)
            with tarfile.open(fileobj=io.BytesIO(body)) as t:
                for m in t.getmembers():
                    rel = m.name.lstrip('./')
                    if not rel.startswith(PREFIX + '/'):
                        continue
                    m.name = rel[len(PREFIX) + 1:]
                    if m.issym() or m.isfile() or m.isdir():
                        t.extract(m, dest, filter='tar' if hasattr(tarfile, 'data_filter') else None)
            return
    raise SystemExit('deb 里没有 data.tar')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--arch', default='aarch64', choices=['aarch64', 'x86_64', 'arm', 'i686'])
    ap.add_argument('--out', default=None)
    ap.add_argument('--package', default='nodejs-lts')
    ap.add_argument('--dsh-version', default=None, help='校验 Node 版本所针对的 DSH 版本（默认读取 config/dsh-compatibility.json 的 adaptedDshVersion）')
    ap.add_argument('--verify-dir', default=None, help='校验已下载的 Termux Node 目录（含 usr/bin/node 与 lock.json）是否满足当前 DSH 版本要求')
    args = ap.parse_args()
    if args.verify_dir:
        d = pathlib.Path(args.verify_dir)
        node_bin = d / 'usr' / 'bin' / 'node'
        lock_file = d / 'lock.json'
        if not (node_bin.is_file() and os.access(node_bin, os.X_OK) and lock_file.is_file()):
            raise SystemExit(f'缓存目录不完整：{d}')
        lock_data = json.loads(lock_file.read_text(encoding='utf-8'))
        pkgs = {item.get('package'): item.get('version') for item in (lock_data.get('packages') or []) if isinstance(item, dict)}
        ver = pkgs.get(args.package)
        if not ver:
            raise SystemExit(f'lock.json 中缺少 {args.package}：{lock_file}')
        verify_node_version(ver, dsh_version=args.dsh_version)
        print(f'缓存 Termux {args.package} {ver} 满足要求：{d}')
        return
    if not args.out:
        ap.error('需要指定 --out 或 --verify-dir')
    out = pathlib.Path(args.out)
    usr = out / 'usr'
    if usr.exists():
        shutil.rmtree(usr)
    usr.mkdir(parents=True)
    cache = out / 'debs'
    cache.mkdir(exist_ok=True)
    index = packages(args.arch)
    names = resolve(index, args.package)
    verify_node_version(index[args.package]['Version'], dsh_version=args.dsh_version)
    lock = []
    for name in sorted(names):
        meta = index[name]
        file = cache / pathlib.Path(meta['Filename']).name
        if not file.exists() or hashlib.sha256(file.read_bytes()).hexdigest() != meta['SHA256']:
            blob = fetch(f"{MIRROR}/{meta['Filename']}")
            if hashlib.sha256(blob).hexdigest() != meta['SHA256']:
                raise SystemExit(f'SHA-256 不符：{name}')
            file.write_bytes(blob)
        extract_deb(file.read_bytes(), usr)
        lock.append({'package': name, 'version': meta['Version'], 'sha256': meta['SHA256']})
        print(f"{name} {meta['Version']}")
    (out / 'lock.json').write_text(json.dumps({'arch': args.arch, 'mirror': MIRROR, 'packages': lock}, indent=2) + '\n')
    print(f'完成：{len(lock)} 个包 → {usr}')


if __name__ == '__main__':
    main()
