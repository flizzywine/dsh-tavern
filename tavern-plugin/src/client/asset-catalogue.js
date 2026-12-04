// diagnostic-only view of the v2 catalogue. Editing lives in the pack workbench.
const CATALOGUE_KINDS = {backgrounds:(globalThis.__dshTavernT?.("common.b13d33a5") ?? "背景"),music:(globalThis.__dshTavernT?.("common.afb3c40c") ?? "音乐"),sfx:(globalThis.__dshTavernT?.("common.505e64c2") ?? "音效"),ambience:(globalThis.__dshTavernT?.("common.78d3511a") ?? "环境音"),looks:(globalThis.__dshTavernT?.("common.be1ce2e0") ?? "滤镜"),widgets:(globalThis.__dshTavernT?.("common.da121cbc") ?? "模组")};
function catalogueItemKey(row) { const ref = row.ref; return ref ? [ref.packId,ref.kind,ref.assetId].join('/') : ''; }
function catalogueLamp(row) {
    if (!row.sent) return {id:'off',label:({disabled:(globalThis.__dshTavernT?.("common.6c7dcbb7") ?? "已停用"),'over-cap':(globalThis.__dshTavernT?.("assetCatalogue.fbe5b399") ?? "超出上限"),unmatched:(globalThis.__dshTavernT?.("assetCatalogue.786d17cf") ?? "未命中"),'asset-unavailable':(globalThis.__dshTavernT?.("common.beff4a1c") ?? "不可用"),'widget-unauthorized':(globalThis.__dshTavernT?.("assetCatalogue.86bddceb") ?? "未授权"),'condition-unmet':(globalThis.__dshTavernT?.("assetCatalogue.c51e2ff7") ?? "条件未满足")})[row.excluded] || (globalThis.__dshTavernT?.("assetCatalogue.1701af83") ?? "未发送")};
    if (row.reasons.includes('constant')) return {id:'blue',label:(globalThis.__dshTavernT?.("common.08a4dc38") ?? "常驻")};
    // one user-facing term — a green hit by its words is 「触发词」 (as in the
    // pack editor), and a 智能判断 pick says so instead of claiming a keyword hit.
    return {id:'green',label:row.reasons.includes('carried') ? (globalThis.__dshTavernT?.("assetCatalogue.041d3dac") ?? "延续") : row.reasons.includes('opening') ? (globalThis.__dshTavernT?.("common.413be2b2") ?? "开场") : row.reasons.includes('judge') ? (globalThis.__dshTavernT?.("assetCatalogue.40d96917") ?? "判断模型") : (globalThis.__dshTavernT?.("common.99acbb9f") ?? "触发词")};
}
function CatalogueDiagnostics({state}) {
    const h = React.createElement, catalogue = state.result?.catalogueDiagnostics;
    if (!catalogue) return null;
    return h('section',{className:'fork-director-input-block','data-block':'assets'},
        h('h4',null,(globalThis.__dshTavernT?.("assetCatalogue.67814344") ?? "素材清单")),h('p',{className:'fork-catalogue-legend'},(globalThis.__dshTavernT?.("assetCatalogue.3c2caf51") ?? "蓝灯常驻 · 绿灯触发或延续 · 灰灯未发送")),
        Object.entries(CATALOGUE_KINDS).map(([kind,label]) => {
            const rows = (catalogue.rows || []).filter(row => row.ref.kind === kind);
            return h('details',{key:kind,open:true,className:'fork-catalogue-module'},
                h('summary',null,label,' · ',rows.filter(row => row.sent).length,' / ',rows.length),
                h('ul',{className:'fork-catalogue-items'},rows.map(row => {
                    const lamp = catalogueLamp(row), key = catalogueItemKey(row);
                    return h('li',{key,className:'fork-catalogue-item','data-lamp':lamp.id},
                        h('i',{className:'fork-lamp','data-lamp':lamp.id,'aria-hidden':true}),
                        h('span',{className:'fork-catalogue-name'},row.label || row.asset.name),
                        h('span',null,lamp.label),h('code',{title:key},key));
                })));
        }),
        (catalogue.diagnostics || []).map((item,index) => h('p',{key:index,role:'status'},[item.kind,item.packId,item.code].filter(Boolean).join(' · '))));
}
