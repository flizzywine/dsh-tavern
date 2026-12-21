// One request per loaded client, including failure. No timers or retries.
function createHostCompatibilityNotice(load, storage) {
    let request;
    return {
        load: function () { return request || (request = Promise.resolve().then(load).then(result => result.compatibility).catch(() => null)); },
        dismissed: function (info) { try { return storage.getItem('dsh-tavern-host-dismissed') === (info.version || 'unknown'); } catch (_) { return false; } },
        dismiss: function (info) { try { storage.setItem('dsh-tavern-host-dismissed', info.version || 'unknown'); } catch (_) {} }
    };
}
const hostCompatibilityNotice = createHostCompatibilityNotice(function () { return rpc('getHostCompatibility'); }, {
    getItem: function (key) { return window.localStorage.getItem(key); },
    setItem: function (key, value) { window.localStorage.setItem(key, value); }
});
function useTavernHostCompatibility() {
    const [info, setInfo] = React.useState(null);
    React.useEffect(function () {
        let active = true;
        hostCompatibilityNotice.load().then(function (value) {
            if (!active || !value) return;
            setInfo(value);
        });
        return function () { active = false; };
    }, []);
    return info;
}
function TavernHostCompatibility({info}) {
    const [dismissedVersion, setDismissedVersion] = React.useState(null);
    if (!info) return null;
    const version = info.version || 'unknown';
    const dismissed = dismissedVersion === version || hostCompatibilityNotice.dismissed(info);
    // The version row is sufficient for a compatible host.
    if (info.status === 'allowed' && !(info.message && !dismissed)) return null;
    return React.createElement('div', { className: 'pb-host-compatibility', role: info.status === 'blocked' ? 'alert' : undefined },
        React.createElement('div', null, (globalThis.__dshTavernT?.("hostCompatibility.5a428356") ?? "DSH 核心 ") + (info.version || (globalThis.__dshTavernT?.("common.63f7b91a") ?? "版本未知")) + ' · ' + (info.status === 'allowed' ? (globalThis.__dshTavernT?.("hostCompatibility.4894fa54") ?? "在支持范围内") : (globalThis.__dshTavernT?.("common.beff4a1c") ?? "不可用")) + (globalThis.__dshTavernT?.("hostCompatibility.395f34fd") ?? " · 支持版本 ") + (info.allowedRange || '')),
        info.message && !dismissed ? React.createElement('div', { role: 'status' }, info.message,
            React.createElement('button', { type: 'button', className: 'dsh-tavern-btn', onClick: function () { hostCompatibilityNotice.dismiss(info); setDismissedVersion(version); } }, (globalThis.__dshTavernT?.("hostCompatibility.5c957afe") ?? "此版本不再提示"))) : null);
}

function TavernLauncherHostCompatibility() {
    const info = useTavernHostCompatibility();
    return React.createElement(React.Fragment, null,
        React.createElement('dt', null, 'DSH'),
        React.createElement('dd', null, info?.version || '—', React.createElement(TavernHostCompatibility, { info })));
}
