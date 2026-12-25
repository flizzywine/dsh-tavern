function createCharacterWorldInfo(win, getContext, identity) {
	const cache = new Map();
	const names = [];
	const info = { charLore: [] };
	let reading = null;
	let projection = null;
	let version;
	let scope;

	async function post(path, body) {
		const response = await win.fetch(path, {
			method: "POST", headers: getContext().getRequestHeaders(), body: JSON.stringify(body)
		});
		const result = await response.json();
		if (!response.ok) throw new Error(result.error || "World Info HTTP " + response.status);
		return result;
	}

	function binding() {
		return scope === identity() && projection
			? { primary: projection.primary, additional: [...projection.additional] } : null;
	}

	async function refresh() {
		const target = identity();
		if (reading?.target === target) return reading.task;
		if (scope !== target) {
			cache.clear();
			names.length = 0;
			info.charLore = [];
			projection = null;
			version = undefined;
			scope = target;
		}
		const task = post("/api/settings/get", {}).then(result => {
			if (identity() !== target) return;
			const settings = JSON.parse(result.settings);
			names.splice(0, names.length, ...result.world_names);
			Object.assign(info, settings.world_info_settings.world_info);
			projection = settings._dshCharacterWorldbooks;
			version = settings._dshReadVersion;
		});
		reading = { target, task };
		try { return await task; } finally {
			if (reading?.task === task) reading = null;
		}
	}

	async function setAdditional(key, additional) {
		const target = identity();
		if (!version || scope !== target || key !== projection?.key) throw new Error("当前人物卡已变化，请重新读取世界书绑定");
		await post("/api/settings/save", {
			_dshReadVersion: version, _dshBindCharacterWorldbooks: { key, additional }
		});
		cache.clear();
		await refresh();
		if (identity() === target) await getContext().eventSource.emit("settings_updated");
	}

	return { cache, info, names, binding, refresh, setAdditional };
}
