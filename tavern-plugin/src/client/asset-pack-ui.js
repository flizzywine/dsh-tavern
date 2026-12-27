// P5 workbench mounted through the authenticated v2 browser port.
// This file lives in the outer client factory; it never reaches into another feature closure.
// @include-shared figure-auto-color.cjs
// @include-shared asset-image-publication.cjs
// @include-shared figure-outfit-removal.cjs
// @include-domain pack-avatar.cjs
// @include-protocol director-commands.cjs
// @include-protocol asset-tags.cjs
// @include-protocol audio-categories.cjs
// @include widget-contracts.cjs
// @include audio-loudness.js
// one kind order — built-in kinds as listed, then mod-brought kinds grouped by mod id
// (stable: mods sorted by id, a mod's kinds in the order it lists them). modKinds rows are [kind, modId, label].
function kindOrder(builtin, modKinds) {
  const mods=[...new Set(modKinds.map(row=>row[1]))].sort();
  return [...builtin, ...mods.flatMap(mod=>modKinds.filter(row=>row[1]===mod&&!builtin.includes(row[0])).map(row=>row[0]))];
}
// The manifest's entry order applies to every kind. Unassigned entries retain their original relative order at the end.
function orderedPackItems(pack,kind) {
  const {manifest}=pack;
  const items=kind==='figures'?(manifest.figures||[]).map(id=>pack.figures?.[id]).filter(Boolean):manifest.assets.filter(a=>a.kind===kind);
  const order=manifest.extensions?.['dsh.entry-order'];
  if(!order)return items;
  const groups=new Map(order.groups.map((id,index)=>[id,index]));
  const rank=item=>order.entries[kind+'/'+item.id];
  return items.sort((a,b)=>{
    const x=rank(a),y=rank(b);
    if(!x||!y)return Number(!x)-Number(!y);
    return groups.get(x[0])-groups.get(y[0])||x[1]-y[1];
  });
}
// the one error → player sentence. Every panel, the
// 舞台设置 alert, the catalogue, 生图 cells and the sidebar 最新错误 say errors through this. A known code gets its sentence
// (the caller's table first, then the shared one); a host message that is already plain Chinese keeps its reason, minus
// the 「（HTTP 401）：provider text」 tail; anything else (English, a bare code, a uuid) is the caller's fallback.
// An error carrying `reason` (the sentence the failed check wrote for the player: what failed, how to fix it) says that.
// Diagnostic text stays out of this sentence; the error center shows it in the report.
const PLAYER_ERRORS={REVISION_CONFLICT:(globalThis.__dshTavernT?.("common.7964b0ff") ?? "内容已被修改，请重新载入"),
  DISK_FULL:(globalThis.__dshTavernT?.("assetPackUi.b3323e09") ?? "磁盘空间不够，没有完成，也没有留下半个文件；腾出素材库所在磁盘的空间后再试一次"),
  LIMIT_EXCEEDED:(globalThis.__dshTavernT?.("assetPackUi.45c0af50") ?? "素材数据超过大小或数量限制，未能保存；请减少本次提交的内容后重试"),
  MISSING_DEPENDENCY:(globalThis.__dshTavernT?.("assetPackUi.bb95c3b3") ?? "素材引用不完整，请补齐所引用的图片、差分或资源后重试；无需安装额外程序"),
  INVALID_ASSET_PACK:(globalThis.__dshTavernT?.("assetPackUi.8f775163") ?? "素材内容没有通过检查，请检查条目和它引用的素材"),
  MOVE_REFERENCED:(globalThis.__dshTavernT?.("assetPackUi.aed8b574") ?? "原包里还有条目用着所选素材。请把用到它的条目一起移动，或先移除引用"),
  DUPLICATE_ID:(globalThis.__dshTavernT?.("assetPackUi.19b493a3") ?? "目标包里已有冲突的条目，请先检查目标包，或换一个目标包"),
  EPERM:(globalThis.__dshTavernT?.("assetPackUi.02ee310d") ?? "系统不允许访问素材文件。请等正在运行的出图或导入结束，重新载入后再试；若仍失败，请检查文件权限"),
  EACCES:(globalThis.__dshTavernT?.("assetPackUi.eed2df04") ?? "无法访问素材文件，请检查素材库的读写权限后重新载入"),
  EBUSY:(globalThis.__dshTavernT?.("assetPackUi.3e921b67") ?? "素材文件正在被占用，请等正在进行的操作结束，重新载入后再试"),
  RECOVERY_REQUIRED:(globalThis.__dshTavernT?.("assetPackUi.e6413d03") ?? "素材库未能确认保存结果，请先重新打开酒馆检查素材是否完整，不要重复提交"),
  ASSET_UNAVAILABLE:(globalThis.__dshTavernT?.("assetPackUi.efe9c362") ?? "找不到所选的素材或素材包，请重新载入素材库后再选"),
  MEDIA_NOT_FOUND:(globalThis.__dshTavernT?.("assetPackUi.98d942ef") ?? "找不到素材文件，请重新上传或重新导入素材包"),
  NOT_FOUND:(globalThis.__dshTavernT?.("assetPackUi.b45c4d94") ?? "找不到该条目，请刷新列表后重新选择"),
  MISSING_REFERENCE:(globalThis.__dshTavernT?.("assetPackUi.029cd48a") ?? "找不到引用的条目，请补齐引用或改选其他条目"),
  UNBOUND_PACK:(globalThis.__dshTavernT?.("assetPackUi.09947c1e") ?? "当前人物卡没有绑定所需的素材包，请先绑定再使用"),
  UNKNOWN_ALIAS:(globalThis.__dshTavernT?.("assetPackUi.9ed0dc6b") ?? "未找到这个名称对应的素材，请重新选择条目"),
  INVALID_REF:(globalThis.__dshTavernT?.("assetPackUi.15e1fe1e") ?? "选择的素材引用无效，请重新选择"),
  INVALID_HASH:(globalThis.__dshTavernT?.("assetPackUi.454abfd6") ?? "素材文件的标识不正确，请重新上传完整文件"),
  CONTENT_HASH_MISMATCH:(globalThis.__dshTavernT?.("assetPackUi.93bf25a1") ?? "素材文件内容与记录不一致，请重新获取完整素材包"),
  FILE_CLOSURE_MISMATCH:(globalThis.__dshTavernT?.("assetPackUi.3788f38e") ?? "素材包缺文件或文件不匹配，请重新导入完整素材包"),
  UNSUPPORTED_SCHEMA_VERSION:(globalThis.__dshTavernT?.("assetPackUi.dd968f86") ?? "这个素材包的格式与当前酒馆版本不兼容，请更新酒馆或换用兼容的素材包"),
  PRE_P5_FORMAT:(globalThis.__dshTavernT?.("assetPackUi.594b78fa") ?? "素材包使用旧格式，请用能打开它的版本重新导出后再导入"),
  INVALID_PATH:(globalThis.__dshTavernT?.("assetPackUi.564bcb73") ?? "素材文件路径不受支持，请检查文件名或重新导出素材包"),
  INVALID_JSON:(globalThis.__dshTavernT?.("assetPackUi.95c76e9e") ?? "无法读取素材数据，请检查文件格式或重新导出素材包"),
  INVALID_MANIFEST:(globalThis.__dshTavernT?.("assetPackUi.e5ad6e11") ?? "无法读取素材包清单，请重新导入完整素材包"),
  INVALID_INPUT:(globalThis.__dshTavernT?.("assetPackUi.ce3d1a52") ?? "提交的素材信息不完整或不正确，请重新打开编辑页后检查所填内容"),
  INVALID_ARGUMENT:(globalThis.__dshTavernT?.("assetPackUi.4da46a5d") ?? "提交的素材信息不正确，请检查所选条目和所填内容"),
  UNKNOWN_FIELD:(globalThis.__dshTavernT?.("assetPackUi.b425227b") ?? "当前版本不认识素材中的部分信息，请更新酒馆或用当前版本重新编辑"),
  INVALID_MEDIA:(globalThis.__dshTavernT?.("assetPackUi.53255c42") ?? "无法读取这个媒体文件，请换一个完整、受支持的文件"),
  INVALID_PERFORMANCE:(globalThis.__dshTavernT?.("assetPackUi.f64b2ca3") ?? "演出设置不正确，请检查步骤及其引用的素材"),
  INVALID_SKIN:(globalThis.__dshTavernT?.("assetPackUi.5c901aad") ?? "舞台皮肤设置不正确，请检查皮肤文件和所用素材"),
  UNSUPPORTED_SPINE_VERSION:(globalThis.__dshTavernT?.("assetPackUi.1c462bbb") ?? "当前酒馆不支持这个 Spine 模型的版本，请重新导出兼容版本"),
  FORBIDDEN:(globalThis.__dshTavernT?.("assetPackUi.38fe155d") ?? "当前连接不能操作素材库，请从酒馆窗口重新打开素材编辑器"),
  NOT_AUTHORIZED_WRITER:(globalThis.__dshTavernT?.("assetPackUi.3dd09f49") ?? "此功能未获准写入素材包，请在素材编辑器中手动修改"),
  SETTINGS_UNAVAILABLE:(globalThis.__dshTavernT?.("assetPackUi.fb1c3faa") ?? "暂时读不到素材库设置，请重新打开酒馆后再试"),
  AUTOMATIC_WRITE_CHANGED:(globalThis.__dshTavernT?.("assetPackUi.12be4e64") ?? "这条自动素材记录已变化，请刷新记录后再操作"),
  MIGRATION_BLOCKED:(globalThis.__dshTavernT?.("assetPackUi.6f7f2b9b") ?? "还有素材引用旧条目，请先检查这些引用再转换"),
  PRECONDITION:(globalThis.__dshTavernT?.("assetPackUi.dc05952a") ?? "素材包状态已变化，请重新载入后检查本次操作的条件"),
  RESOLUTION_AVATAR_AUTHORITY:(globalThis.__dshTavernT?.("assetPackUi.5935466c") ?? "已有独立头像，请在头像编辑处修改，不要随立绘一起替换"),
  RESOLUTION_ENCODING_LIMIT:(globalThis.__dshTavernT?.("assetPackUi.b564c158") ?? "图片转换后仍超过大小限制，请换用更小的文件"),
  RESOLUTION_FRAMING_GATE:(globalThis.__dshTavernT?.("assetPackUi.0d2be3e8") ?? "新旧图片的取景不一致，请对齐人物位置和画布后再替换"),
  RESOLUTION_GEOMETRY_UNKNOWN:(globalThis.__dshTavernT?.("assetPackUi.cc57ef9b") ?? "无法确认图片的尺寸或取景，请换用完整的原图"),
  VOICE_NOT_FOUND:(globalThis.__dshTavernT?.("assetPackUi.7a534b59") ?? "找不到所选声音，请在声音页重新选择"),
  VOICE_VARIANT_IN_USE:(globalThis.__dshTavernT?.("assetPackUi.e2ded38e") ?? "还有人物在用这个声音变体，请先给这些人物换声音"),
  SHARED_VOICE_CONFIRMATION_REQUIRED:(globalThis.__dshTavernT?.("assetPackUi.882588f3") ?? "还有其他人物共用这个声音，请确认是否一起修改"),
  WIDGET_UNAVAILABLE:(globalThis.__dshTavernT?.("assetPackUi.ebdcba88") ?? "找不到这个舞台组件，请重新安装它所在的素材包"),
  WIDGET_UNAUTHORIZED:(globalThis.__dshTavernT?.("assetPackUi.b7b1b292") ?? "这个舞台组件未获准使用，请在导入时检查并确认"),
  WIDGET_CONFIRMATION_REQUIRED:(globalThis.__dshTavernT?.("assetPackUi.b0373367") ?? "素材包含有舞台组件，请检查来源后确认是否启用"),
  SCRIPT_CONFIRMATION_REQUIRED:(globalThis.__dshTavernT?.("assetPackUi.b369ce74") ?? "素材包含有脚本，请检查来源后确认是否导入"),
  LEASE_LIMIT:(globalThis.__dshTavernT?.("assetPackUi.83e16eae") ?? "同时打开的素材太多，请关掉不用的预览后再试"),
  DOWNLOAD_FAILED:(globalThis.__dshTavernT?.("assetPackUi.8b76cc28") ?? "素材包下载未完成，请检查连接或换一个下载来源"),
  INTEGRITY_MISMATCH:(globalThis.__dshTavernT?.("assetPackUi.4ad17dfa") ?? "下载的文件不完整或与发布版本不符，请换一个下载来源"),
  PACK_UNAVAILABLE:(globalThis.__dshTavernT?.("assetPackUi.4c588a4a") ?? "这张卡用到的一个素材包找不到了，请在 舞台设置 › 素材包 里移除或重新安装它"),
  AbortError:(globalThis.__dshTavernT?.("assetPackUi.2aa4e278") ?? "保存超时，结果尚未确认；请重新载入后检查"),TimeoutError:(globalThis.__dshTavernT?.("assetPackUi.2aa4e278") ?? "保存超时，结果尚未确认；请重新载入后检查")};
// Names a player reads as words, not code: product names and short capitals (MP3、FLAC、CG、BGM — not HTTP or a CODE_NAME).
const PLAYER_TERMS=/ffmpeg|Live2D|Spine|ComfyUI|Fish Audio|WebP|MiB|\b(?!HTTP\b)[A-Z][A-Z0-9]{1,4}\b(?!_)/g;
const playerErrorSeen=new Set();
function playerPlain(text){
  const t=String(text||'').replace(/（HTTP\s*\d+）[\s\S]*$/,'').replace(/[：:]\s*[A-Za-z][\s\S]*$/,'').trim();
  return t&&/\p{Script=Han}/u.test(t)&&!/[A-Za-z]/.test(t.replace(PLAYER_TERMS,''))?t:'';
}
// A validator's rejection names the field (error.path, e.g. $.dsh_tavern.stage.switches) and the reason: the line says the
// part of the card and the reason in words, so a save that fails on stored card data points at that data instead of the
// field being edited; the path itself stays in the raw text (console, 最新错误's 详情).
const PLAYER_FIELD_AREAS=[['$.dsh_tavern.stage','卡的舞台设置'],['$.stage','卡的舞台设置'],['$.dsh_tavern.assetBindings','卡绑定的素材包'],['$.dsh_tavern.openings','卡的开场设置'],['$.dsh_tavern','卡的舞台数据'],['$.extensions','卡的扩展数据']];
const PLAYER_FIELD_PROBLEMS={'Expected object':'格式不对（应是一组设置）','Expected boolean':'格式不对（应是开或关）','Expected array':'格式不对（应是列表）','Unknown field':'这个版本不认识','Required field':'缺失','Invalid text':'文字格式不对','Invalid integer':'格式不对（应是整数）','Unexpected value':'取值不在允许范围内'};
function playerFieldError(error){
  const path=typeof error?.path==='string'?error.path:'';
  if(!/^\$[\w.$[\]-]*$/.test(path))return '';
  const area=PLAYER_FIELD_AREAS.find(([prefix])=>path===prefix||path.startsWith(prefix+'.'));
  if(!area)return '';
  // the reason is the message's last part (card-preparation.js prefixes the card field: 人物卡字段 … 不合格：Expected object)
  const problem=PLAYER_FIELD_PROBLEMS[String(error.message||'').split('：').at(-1)]||'没有通过检查';
  return area[1]+'里有一项'+problem+'，这次修改没有保存';
}
function playerErrorText(error,{codes,fallback=(globalThis.__dshTavernT?.("assetPackUi.ff6c6eae") ?? "出错了，请稍后再试")}={}){
  if(!error)return '';
  if (error.failure && typeof error.failure.message === 'string') {
    const failure = error.failure;
    const hints = {'content-filter':(globalThis.__dshTavernT?.("assetPackUi.983b77c0") ?? "正文生成被服务商审核拦截，请调整内容后再试"),'context-overflow':(globalThis.__dshTavernT?.("assetPackUi.5e361336") ?? "正文生成超过模型上下文容量，请减少上下文"),'output-limit':(globalThis.__dshTavernT?.("assetPackUi.7519ce7b") ?? "正文生成达到输出长度限制，请调整输出额度"),'reasoning-only':(globalThis.__dshTavernT?.("assetPackUi.8521fb82") ?? "模型只返回了思考，没有生成正文"),'empty-response':(globalThis.__dshTavernT?.("assetPackUi.904312ae") ?? "模型没有返回正文"),'timeout':(globalThis.__dshTavernT?.("assetPackUi.ea153df2") ?? "插件正文生成超时，请检查服务连接和超时设置"),'network':(globalThis.__dshTavernT?.("assetPackUi.c54492d0") ?? "正文生成网络请求失败，请检查服务连接"),'preset':(globalThis.__dshTavernT?.("assetPackUi.276f541d") ?? "正文生成预设处理失败，请检查预设配置")};
    const message = hints[failure.category] || playerPlain(failure.message) || fallback;
    const details = [failure.stage, failure.code, failure.details?.httpStatus && 'HTTP ' + failure.details.httpStatus, failure.details?.providerCode, failure.details?.finishReason, failure.details?.blockReason].filter(Boolean).join(' · ');
    return message + (details ? '（' + details + '）' : '');
  }
  const message=typeof error==='string'?error:String(error.message||''),name=typeof error==='string'?'':String(error.name||'');
  const code=typeof error==='string'?'':String(error.code||'')||(['AbortError','TimeoutError'].includes(name)?name:'');
  const key=code||(/^[A-Z][A-Z0-9_]+$/.test(message)?message:'');
  const named=key&&(codes?.[key]||PLAYER_ERRORS[key]);
  const said=typeof error.reason==='string'&&error.reason?error.reason:typeof error!=='string'&&playerFieldError(error)?playerFieldError(error):named?(key==='PACK_UNAVAILABLE'&&error.packName?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.91f33500", { p0: error.packName }) : ('这张卡用到的素材包「'+error.packName+'」找不到了，请在 舞台设置 › 素材包 里移除或重新安装它')):named):playerPlain(message)||fallback;
  const raw=[code,message].filter(Boolean).join(': ')+(typeof error!=='string'&&typeof error.path==='string'&&error.path?' @ '+error.path:'');
  if(raw&&said!==raw&&!playerErrorSeen.has(raw)&&typeof console!=='undefined'){if(playerErrorSeen.size>200)playerErrorSeen.clear();playerErrorSeen.add(raw);console.warn('dsh-tavern:',raw);}
  return said;
}
function createAssetPackUI(React, {DecisionModelField, VoicePicker, AvatarImage, HelpTip, emotions, prepareImage: prepareImageOverride, live2d: live2dOption, spine: spineKit, timeGrade, modClients = typeof tavernModClients === 'undefined' ? { slot: () => [], register() {} } : tavernModClients} = {}) {
  const h = React.createElement;
  function AssetPackPanelBoundary(props) {
    return h(tavernModernUi.workbenches.AssetPackPrimitives.PackPanelBoundaryUi, { ...props, InlineGlyph });
  }
  // The Live2D preview kit: the stage's Live2D module, bound with the stage pages (stageScope.bind, views.live2dKit), else
  // the one given here. The pages that read it draw only once the stage is bound.
  let live2dKit = live2dOption;
  // timeGrade(projection) is the stage's compensating background colour matrix for a time without its
  // variant (pack-playback.cjs createPackSceneLayers → backgroundGrade) or null; injected by the client.
  // shared fixed figure emotion rows; no retired card emotion writer.
  const emotionKit = {moods:emotions?.moods || [], colors:emotions?.colors};
  // one kind map and one order (人物 first) for tabs, counts and the add/copy menus.
  // the user-facing word for widgets is 「模组」 (ids and APIs stay `widgets`).
  // 演出风格 (`directions`) — text entries the director always receives
  // while their pack is lit (蓝灯 全局 / 绿灯 本卡) and the entry is 启用.
  // built-in kinds come first in their canonical order; kinds a mod brings (MOD_KINDS:
  // kind → owning mod id, e.g. the timer mod's 计时器) follow them — mod id order, then the order listed. KIND_ORDER is
  // the one order every kind list uses (library tabs + 更多, pack-row chips, pack window tabs, setup, add/copy menus).
  // 入场演出 (`entrances`, dsh.entrance/1) - what the stage plays as it opens; 蓝灯 or 关闭.
  const BUILTIN_KINDS = {figures:()=>(globalThis.__dshTavernT?.("common.b755b683") ?? "人物"), backgrounds:()=>(globalThis.__dshTavernT?.("common.b13d33a5") ?? "背景"), cg:()=>'CG', props:()=>(globalThis.__dshTavernT?.("common.5c2475c0") ?? "物品"), performances:()=>(globalThis.__dshTavernT?.("common.c1586207") ?? "演出组合"), music:()=>(globalThis.__dshTavernT?.("common.afb3c40c") ?? "音乐"), sfx:()=>(globalThis.__dshTavernT?.("common.505e64c2") ?? "音效"), ambience:()=>(globalThis.__dshTavernT?.("common.78d3511a") ?? "环境音"), looks:()=>(globalThis.__dshTavernT?.("common.be1ce2e0") ?? "滤镜"), skins:()=>(globalThis.__dshTavernT?.("common.2925e98a") ?? "舞台皮肤"), entrances:()=>(globalThis.__dshTavernT?.("common.b2feb601") ?? "入场演出"), videos:()=>(globalThis.__dshTavernT?.("assetPackUi.fa4e33b6") ?? "视频"), widgets:()=>(globalThis.__dshTavernT?.("common.da121cbc") ?? "模组"), directions:()=>(globalThis.__dshTavernT?.("common.7112d0ef") ?? "演出风格"), other:()=>"其他"};
  const MOD_KINDS = modClients.slot('assetKind').map(part=>[part.value[0],part.modId,part.value[1]]);
  const KIND_ORDER = kindOrder(Object.keys(BUILTIN_KINDS), MOD_KINDS);
  // The host can attach its locale after the asset UI is created.
  const kinds = Object.defineProperties({}, Object.fromEntries(KIND_ORDER.map(key => [key, {
    enumerable:true, get:BUILTIN_KINDS[key] ?? (()=>MOD_KINDS.find(row=>row[0]===key)[2])
  }])));
  // shorter labels for the library's one-row kind filter (full name stays the tab's name).
  const KIND_TAB_LABELS = {skins:(globalThis.__dshTavernT?.("assetPackUi.cd5778ae") ?? "皮肤")};
  const clone = value => JSON.parse(JSON.stringify(value));
  const errorText = (error, fallback) => playerErrorText(error, {fallback});
  // no grey helper text (panel-ui-design.md §一.5). Help is the one place explanations live: a small
  // 「?」 button whose tooltip shows on hover / keyboard focus and toggles on click or tap; Esc or an outside tap closes.
  // In the client the shared HelpTip is injected (viewport-placed popover, same look as the settings pages);
  // LocalHelp is the self-contained fallback (tests, standalone harnesses).
  // `face` replaces the 「?」 (a ⚠ whose hover / tap says what the check found).
  const Help=HelpTip?({text,label=(globalThis.__dshTavernT?.("common.26670dda") ?? "说明"),face,faceClassName,prefer})=>h(HelpTip,{label,face,faceClassName,prefer},text):LocalHelp;
  function LocalHelp({text,label=(globalThis.__dshTavernT?.("common.26670dda") ?? "说明"),face,faceClassName}) {
    const [open,setOpen]=React.useState(false),root=React.useRef(null),id=React.useId();
    React.useEffect(()=>{if(!open||typeof document==='undefined')return;const out=e=>{if(root.current&&!root.current.contains(e.target))setOpen(false);};document.addEventListener('pointerdown',out,true);return()=>document.removeEventListener('pointerdown',out,true);},[open]);
    return h('span',{className:'ap-help-anchor',ref:root,'data-open':open||undefined,onKeyDown:e=>{if(e.key==='Escape'&&open){e.stopPropagation();setOpen(false);}}},
      h('button',{type:'button',className:'ap-help'+(faceClassName?' '+faceClassName:''),'aria-label':label,'aria-describedby':id,'aria-expanded':open,onClick:e=>{e.preventDefault();e.stopPropagation();setOpen(!open);}},face||'?'),
      h('span',{role:'tooltip',id,className:'ap-help-tip'},text));
  }
  function Actions({children}) { return h('div',{className:'ap-actions'},children); }
  function Button({children, primary, ...props}) {
    if (typeof tavernModernUi !== 'undefined' && tavernModernUi?.workbenches?.AssetPackPrimitives?.PackButtonUi) {
      return h(tavernModernUi.workbenches.AssetPackPrimitives.PackButtonUi, { primary, ...props }, children);
    }
    return h('button',{type:'button',className:primary?'ap-primary':'',...props},children);
  }
  function validDraft() { return typeof document==='undefined'||!document.querySelector?.('.ap-ui [aria-invalid="true"]'); }
  // the JSON box of the old 导演风格 library is gone (its only user).
  function useTask(binding, toText=errorText) {
    const [busy,setBusy]=React.useState(false),[error,setError]=React.useState(''), life=React.useRef(0);
    React.useEffect(()=>{const generation=++life.current;return()=>{if(life.current===generation)life.current++;};},[binding]);
    async function task(fn) { const generation=life.current;setBusy(true);setError('');try{const result=await fn();return generation===life.current?result:undefined;}catch(e){if(generation===life.current)setError(toText(e));return undefined;}finally{if(generation===life.current)setBusy(false);} }
    return {busy,error,task,life};
  }
  function ErrorBox({error, reload}) {
    if (!error) return null;
    const reloadLabel = globalThis.__dshTavernT?.("common.0a12f2eb") ?? "重新载入";
    if (typeof tavernModernUi !== 'undefined' && tavernModernUi?.workbenches?.AssetPackPrimitives?.PackErrorBoxUi) {
      return h(tavernModernUi.workbenches.AssetPackPrimitives.PackErrorBoxUi, { error, reload, reloadLabel });
    }
    return h('div',{role:'alert',className:'ap-alert ap-hint-chip'},'\u26a0 ',error,reload && h(Button,{onClick:reload},reloadLabel));
  }
  function useLoad(binding,loader,deps) {
    const [value,setValue]=React.useState(null), work=useTask(binding),sequence=React.useRef(0);
    async function reload(){const ticket=++sequence.current,result=await work.task(loader);if(ticket===sequence.current&&result!==undefined)setValue(result);}
    React.useEffect(()=>{reload();return()=>{sequence.current++;};},[binding,...deps]);
    return {...work,value,setValue,reload};
  }
  // dialogs and floating menus render in one top-level layer, a portal into <body> like LargeModal.
  // A host container may establish the containing block for position: fixed (the bottom dock is translated and has
  // contain: layout) and clip its content, so nothing that must cover or escape the window may stay inside a panel.
  // The wrapper is .ap-ui (panel tokens and component styles) with display: contents; it adds no box of its own.
  // Layers stack in mount order: a confirmation opened from the pack modal mounts later and sits above it.
  function canPortal() { return typeof ReactDOM!=='undefined'&&!!ReactDOM&&typeof ReactDOM.createPortal==='function'&&typeof document!=='undefined'&&!!document?.body; }
  function TopLayer({children}) { return canPortal()?ReactDOM.createPortal(h('div',{className:'ap-ui ap-layer'},children),document.body):h(React.Fragment,null,children); }
  // initialFocus 'dialog' focuses the dialog itself (no ring on its × or name field when it
  // opens; Tab enters the first control). Other dialogs keep focus on their first control, or on the control marked
  // data-autofocus (the safe choice of a question, e.g. 「不启用」).
  // `frame` adds props to the dialog element itself (获取素材包 takes a dropped ZIP anywhere on it).
  // every dialog is in the shared popup stack (useOverlay, inline-field.js): a press
  // outside the topmost dialog or Esc closes only that one (never while busy); a press during an unsaved text edit only ends the edit.
  // `headless` — the content draws its own title line (a mod page's ‹ head); `title` stays the
  // dialog's accessible name.
  // a `frame.onKeyDown` runs before the dialog's own keys (the preview's ←→).
  function Modal({title,children,onClose,busy=false,className='',head,foot,closable=true,initialFocus='control',frame,headless=false}) {
    const ref=React.useRef(null);
    useOverlay(true,()=>[ref.current],()=>{if(!busy)onClose();});
    React.useEffect(()=>{const previous=typeof document==='undefined'?null:document.activeElement;(initialFocus==='dialog'?ref.current:ref.current?.querySelector('[data-autofocus]')||ref.current?.querySelector('button,input,select,textarea'))?.focus?.({preventScroll:true});return()=>previous?.focus?.();},[]);
    function key(event){frame?.onKeyDown?.(event);if(event.key==='Escape'){if(!overlayEscape(event)){event.preventDefault();event.stopPropagation();if(!busy)onClose();}}if(event.key==='Tab'){const nodes=[...(ref.current?.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]')||[])];if(!nodes.length)return;const first=nodes[0],last=nodes.at(-1);if(event.shiftKey&&(document.activeElement===first||document.activeElement===ref.current)){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}}
    // The empty first child is a stopgap for the phone-access plugin dsh-pocket 2.12: its phone stylesheet takes every
    // [aria-modal] whose first child's last child holds a <button> for DSH's settings dialog (height auto, title hidden), which
    // collapsed the pack window to its ‹ row on phones. Delete it once pocket scopes that rule.
    return h(TopLayer,null,h('div',{className:'ap-modal-scrim'},h('section',{className:('ap-modal '+className).trim(),role:'dialog','aria-modal':true,'aria-label':title,ref,...(initialFocus==='dialog'?{tabIndex:-1}:{}),...frame,onKeyDown:key},h('i',{className:'ap-modal-guard',hidden:true}),head||(headless?null:h('header',null,h('h2',null,title),closable&&h(Button,{'aria-label':(globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"),disabled:busy,onClick:onClose},(globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭")))),head?h('div',{className:'ap-modal-body'},children):children,foot)));
  }
  // a single pack (a download or a local ZIP) is installed
  // through PackInstallSheet — its 封面, what is inside in words, plain consequences. The chosen button is the decision; the
  // backend's acceptScriptRisk acknowledgement goes with 「安装 / 更新」 (execution still needs a card's 模组 switch and the
  // Engine grant). A card ZIP has its own sheet (CardImportSheet). onRetry: a CAS failure on a downloaded preview cancels it
  // and downloads again (no overwrite). origin: {url} of the download, shown under 「详情」.
  // `step` {index,count} — this pack's place in a 素材包合集 (PackSetInstall).
  function ConflictDialog({binding,preview,onDone,onClose:close,onRetry,origin,step}) {
    const [stale,setStale]=React.useState(false),work=useTask(binding,catErrorText);
    const cancel=()=>binding.service.applyImport({inspectionId:preview.inspectionId,expectedRevision:preview.expectedRevision,decision:'cancel'});
    React.useEffect(()=>()=>{Promise.resolve().then(cancel).catch(()=>{});},[binding,preview.inspectionId]);
    async function onClose(){if(work.busy)return;await work.task(cancel);close();}
    // import is already committed if sampling fails; retry only the remaining colour fill.
    const publication=React.useRef(null);
    async function publish(decision,adoptLooks=[]){
      const result=await work.task(async()=>{
        if(!publication.current){
          let saved;
          try{saved=await binding.service.applyImport({inspectionId:preview.inspectionId,expectedRevision:preview.expectedRevision,decision,acceptScriptRisk:decision!=='noop'&&(preview.scriptRisk||[]).length>0,...(adoptLooks.length?{adoptLooks}:{})});}
          catch(error){if(error?.code==='REVISION_CONFLICT'&&onRetry){setStale(true);return undefined;}throw error;}
          publication.current={saved,packs:decision==='noop'?[]:[saved.snapshot?.manifest.id||preview.packId]};
        }
        const committed=publication.current;
        try{while(committed.packs.length){const pack=await binding.service.getPackSnapshot({packId:committed.packs[0]});const filled=await fillImportedFigureColors(binding,pack);committed.saved={...committed.saved,snapshot:filled.snapshot};committed.packs.shift();}}
        catch(error){throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.938d0f40", { p0: errorText(error) }) : ('素材包已导入，自动取色未完成：'+errorText(error)+'；请重试')));}
        return committed.saved;
      });if(result)onDone(result);
    }
    async function retry(){if(work.busy)return;await work.task(cancel);onRetry();}
    return h(PackInstallSheet,{preview,origin,step,busy:work.busy,error:work.error,stale,onClose,onRetry:onRetry&&retry,onInstall:publish});
  }
  // ---------- 导入卡片: the card ZIP import (r3) ----------
  // one sheet from the picked file to the imported card, in the install sheet's language. Reading (Spinner and words
  // only after 150 ms) → what you get: the card's picture (its own PNG when the ZIP is this card's), its name and what comes
  // with it in words; one plain line when it replaces this card's content (⚠ only when it is another card); a row only for
  // a bundled pack that differs from an installed one (另存一份 by default — nothing installed changes — or 替换原来的,
  // each with its consequence); and, when the card uses 模组, the one risk sentence beside its two answers 「不启用」 /
  // 「启用」 — both import, only the card's 模组 switch differs (disableWidgets true / false); focus starts on 不启用.
  // A card exported with 模组 off keeps them off (the import cannot switch them on), so it asks nothing. New, identical and
  // id-clashing packs need no decision. Script files are acknowledged with the import (acceptScriptRisk) like a pack
  // install. Each pack and what happens to it, widget files and the values they read or change sit in 「详情」. Errors are
  // one plain line with one way out (换一个文件 / 重试). No checkbox, no ledger, no card count, no raw JSON.
  const RISK_SOURCES={mvu:(globalThis.__dshTavernT?.("common.9aa7a02c") ?? "MVU 变量"),'helper-chat':(globalThis.__dshTavernT?.("assetPackUi.2b985d31") ?? "会话变量")},RISK_OPS={replace:(globalThis.__dshTavernT?.("assetPackUi.3e0b21d3") ?? "改写"),insert:(globalThis.__dshTavernT?.("common.2cd9e6ce") ?? "新增"),delta:(globalThis.__dshTavernT?.("common.1ac6299a") ?? "增减"),remove:(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除")};
  const cardRawData=raw=>raw&&typeof raw==='object'&&(raw.spec==='chara_card_v2'||raw.spec==='chara_card_v3')&&raw.data&&typeof raw.data==='object'?raw.data:raw;
  const cardRawName=raw=>{const name=cardRawData(raw)?.name;return typeof name==='string'?name.trim():'';};
  // The card's exported 模组 switch (stage.widgets is on only when exactly true).
  const cardWidgetsOn=raw=>cardRawData(raw)?.extensions?.dsh_tavern?.stage?.widgets===true;
  // Same content → noop, new → install, an id clash → keep-both (the only choice); a different installed version starts
  // on 另存一份 until the user picks 替换原来的 (no default update).
  const cardPackDefault=choices=>['noop','install'].find(choice=>choices.includes(choice))||'keep-both';
  const cardPackAsks=row=>(row.choices||[]).includes('update');
  const cardPackAction=(row,decision)=>({noop:(globalThis.__dshTavernT?.("assetPackUi.bd04ee1d") ?? "已装过相同的"),install:(globalThis.__dshTavernT?.("assetPackUi.5fc557b0") ?? "新安装"),update:(globalThis.__dshTavernT?.("assetPackUi.0b5c1436") ?? "替换原来的"),'keep-both':cardPackAsks(row)?(globalThis.__dshTavernT?.("common.f5e16bb7") ?? "另存一份"):(globalThis.__dshTavernT?.("assetPackUi.879a00dc") ?? "和已安装的重复，另存一份")})[decision]||'';
  const CARD_IMPORT_FILE=(globalThis.__dshTavernT?.("assetPackUi.7072eb47") ?? "这个文件不是卡片 ZIP，或者已经损坏。");
  const CARD_IMPORT_ERRORS={INVALID_INPUT:CARD_IMPORT_FILE,INVALID_PATH:CARD_IMPORT_FILE,FILE_CLOSURE_MISMATCH:CARD_IMPORT_FILE,LIMIT_EXCEEDED:(globalThis.__dshTavernT?.("assetPackUi.707113c3") ?? "文件太大，或者磁盘空间不够。"),DISK_FULL:(globalThis.__dshTavernT?.("assetPackUi.c6712309") ?? "磁盘空间不够，没有导入，也没有留下半个文件。腾出空间后再试一次。"),
    TAVERN_ZIP_INCOMPLETE:(globalThis.__dshTavernT?.("assetPackUi.0984eda2") ?? "卡包文件不完整，请重新下载或导出后再试。"),TAVERN_ZIP_ENCRYPTED:(globalThis.__dshTavernT?.("assetPackUi.485721a6") ?? "这个卡包已加密。请选择原始的 .dshcard 文件，或把改过的文件后缀改回 .dshcard。"),
    DUPLICATE_ID:(globalThis.__dshTavernT?.("assetPackUi.a87f7b39") ?? "里面的素材和已安装的冲突，不能导入。"),REVISION_CONFLICT:(globalThis.__dshTavernT?.("assetPackUi.90c46b13") ?? "卡片或素材刚刚被改过，请重试。"),ASSET_UNAVAILABLE:(globalThis.__dshTavernT?.("assetPackUi.a7922159") ?? "暂时无法导入，请重试。"),
    NOT_FOUND:(globalThis.__dshTavernT?.("assetPackUi.91c19925") ?? "找不到这张卡，请重新打开后再试。"),RECOVERY_REQUIRED:(globalThis.__dshTavernT?.("assetPackUi.f9d5b106") ?? "舞台素材需要恢复，请重启后再试。")};
  const CARD_IMPORT_PICK=new Set(['INVALID_INPUT','INVALID_PATH','FILE_CLOSURE_MISMATCH','TAVERN_ZIP_INCOMPLETE','TAVERN_ZIP_ENCRYPTED','LIMIT_EXCEEDED','DUPLICATE_ID']);
  // reading a card from an address says what failed and what to do — the HTTP
  // status the host passes in `detail` (pack-transport.js), no network, not a card ZIP, too large. `file` here means
  // 「换一个网址」 (the address sheet again, address kept); `again` means 「重试」.
  function cardUrlFailure(error) {
    const code=error?.code||'',detail=String(error?.detail||'');
    if(['AbortError','TimeoutError'].includes(error?.name))return {text:(globalThis.__dshTavernT?.("assetPackUi.61ca921f") ?? "下载超时。请检查网络后重试。"),again:true};
    if(code==='DOWNLOAD_FAILED'){
      const status=Number((detail.match(/HTTP (\d{3})/)||[])[1])||0;
      if(status===404||status===410)return {text:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.6d2b3683", { p0: status }) : ('这个网址找不到文件（'+status+'）。请检查地址是否完整、文件是否还在。')),file:true};
      if(status===401||status===403)return {text:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.209b660c", { p0: status }) : ('这个网址不让下载（'+status+'）。请确认文件是公开的。')),file:true};
      if(status>=500)return {text:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.e32d9c0e", { p0: status }) : ('对方服务器出错了（'+status+'），请稍后重试。')),again:true};
      if(status)return {text:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.3c3cf2b6", { p0: status }) : ('下载失败（HTTP '+status+'）。请检查地址是否正确。')),file:true};
      if(/Private or reserved/i.test(detail))return {text:(globalThis.__dshTavernT?.("assetPackUi.efed505f") ?? "这个网址指向本机或内网，不能下载。请用公开的 https:// 地址。"),file:true};
      if(/redirect/i.test(detail))return {text:(globalThis.__dshTavernT?.("assetPackUi.b10e6cce") ?? "这个网址跳转太多次，没能下载。请换成文件的直接下载地址。"),file:true};
      if(/timed out|stalled/i.test(detail))return {text:(globalThis.__dshTavernT?.("assetPackUi.61ca921f") ?? "下载超时。请检查网络后重试。"),again:true};
      return {text:(globalThis.__dshTavernT?.("assetPackUi.3615f7d2") ?? "连不上这个网址。请检查网络，或确认地址能在浏览器里打开。"),again:true};
    }
    if(code==='LIMIT_EXCEEDED')return {text:(globalThis.__dshTavernT?.("assetPackUi.4b094665") ?? "文件超过导入上限，或者暂存空间不够。"),file:true};
    if(['INVALID_INPUT','INVALID_PATH','FILE_CLOSURE_MISMATCH'].includes(code))return {text:(globalThis.__dshTavernT?.("assetPackUi.9d613b08") ?? "下载到的不是卡片 ZIP。请确认地址直接指向 .zip 文件，而不是网页。"),file:true};
    if(code==='ASSET_UNAVAILABLE')return {text:(globalThis.__dshTavernT?.("assetPackUi.6fde0bb0") ?? "暂时下载不了（可能有另一张卡正在下载），请稍后重试。"),again:true};
    return null;
  }
  // One plain line per failure. `file`: another file is the way out; `again`: reading the same file again is.
  function cardImportFailure(error,stage,url) {
    if(url&&stage==='read'){const failure=cardUrlFailure(error);if(failure)return failure;}
    const code=error?.code||(/^[A-Z_]+$/.test(String(error?.message||''))?error.message:'');
    if(error?.colour)return {text:(globalThis.__dshTavernT?.("assetPackUi.4864dd01") ?? "卡片已导入，但人物的颜色还没设置好，请重试。")};
    if(['AbortError','TimeoutError'].includes(error?.name))return stage==='read'?{text:(globalThis.__dshTavernT?.("assetPackUi.a3f2cb07") ?? "读取超时，请重试。"),again:true}:{text:(globalThis.__dshTavernT?.("assetPackUi.3ee67adb") ?? "等待超时。导入可能已经完成，请稍后查看这张卡。")};
    // A file problem is only told while reading; a refusal at import time is never blamed on the file.
    const file=stage==='read'&&CARD_IMPORT_PICK.has(code),known=stage==='read'||CARD_IMPORT_ERRORS[code]!==CARD_IMPORT_FILE?CARD_IMPORT_ERRORS[code]:'';
    const text=known||(!code&&/[\u3400-\u9fff]/.test(String(error?.message||''))?String(error.message):stage==='read'?(globalThis.__dshTavernT?.("assetPackUi.3db2270d") ?? "没能读取这个文件，请重试。"):(globalThis.__dshTavernT?.("assetPackUi.554c4d77") ?? "没能导入，请重试。"));
    return {text,file,again:stage==='read'||['REVISION_CONFLICT','ASSET_UNAVAILABLE'].includes(code)};
  }
  // MB sent of a card ZIP: whole MB, one decimal under 10 MB (so a small file still moves).
  const cardUploadMb=(bytes,total)=>{const mb=bytes/1048576;return total<10*1048576?mb.toFixed(1):String(Math.floor(mb));};
  // The card's picture: its own PNG (the card file it was imported from) when `path` is given, else its 封面 art — a card
  // shape on a tint picked from the name, with a second card peeking out behind it.
  function CardCover({path,name}) {
    const [failed,setFailed]=React.useState(false);
    return h('span',{className:'ap-card-cover',style:{'--ap-cat-tint':catTint(name)},'aria-hidden':true},h(Glyph,{name:'card'}),
      path&&!failed&&h(RevealImg,{key:path,src:'/api/dsh-tavern/card-image?path='+encodeURIComponent(path),alt:'',decoding:'async',onError:()=>setFailed(true)}));
  }
  function useLater(ms=typeof SPINNER_DELAY_MS==='number'?SPINNER_DELAY_MS:150) {
    const [late,setLate]=React.useState(false);
    React.useEffect(()=>{const timer=setTimeout(()=>setLate(true),ms);return()=>clearTimeout(timer);},[]);
    return late;
  }
  // One bundled pack that differs from an installed one: its name, the two choices and the one consequence line.
  function CardPackChoice({row,decision,disabled,onChange}) {
    const name=row.current?.manifest?.name||row.incoming?.manifest?.name||(globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包"),replacing=decision==='update';
    const losses=replacing?catRemovedLocal({current:row.current,diff:row.diff}):[];
    return h('div',{className:'ap-card-pack'},
      h('div',{className:'ap-card-pack-head'},h('strong',null,name),
        h(Segmented,{className:'ap-cat-segment',label:name,value:replacing?'update':'keep-both',disabled,onChange,options:[['keep-both',(globalThis.__dshTavernT?.("common.f5e16bb7") ?? "另存一份")],['update',(globalThis.__dshTavernT?.("assetPackUi.0b5c1436") ?? "替换原来的")]]})),
      h('p',{className:'ap-card-pack-line'},replacing?(globalThis.__dshTavernT?.("assetPackUi.65edbfb3") ?? "你装过另一个版本。替换后，用到它的卡都会跟着变。"):(globalThis.__dshTavernT?.("assetPackUi.3531c482") ?? "你装过另一个版本。另存一份，原来的不变。")),
      losses.length>0&&h(CatBand,{list:h(CatItems,{items:losses})},(globalThis.__dshTavernT?.("common.98a6e01d") ?? "替换后，下面这些会被删除：")));
  }
  // 「详情」: each bundled pack with what is in it and what happens to it; each 模组 with its pack, files and values.
  function CardImportFacts({preview,plan,decisions}) {
    const widgets=new Map(),files=new Map();
    for(const row of [...(plan?.cardWidgetRisks||[]),...(plan?.scriptRisk||[])]){
      const file=row.path?String(row.path).replace(/^bundles\//,''):null;
      // Program files outside a 模组 are listed under their pack.
      if(!row.widgetName){if(file)files.set(row.packId,[...new Set([...(files.get(row.packId)||[]),file])]);continue;}
      const key=row.packId+'\n'+(row.widgetId||row.widgetName);
      if(!widgets.has(key))widgets.set(key,{name:row.widgetName,pack:row.packName||'',files:[],reads:[],writes:[]});
      const group=widgets.get(key);
      if(row.variables){group.reads.push(...(row.variables.reads||[]));group.writes.push(...(row.variables.writes||[]));}
      if(file&&!group.files.includes(file))group.files.push(file);}
    const line=(label,source,path,extra)=>h('span',{className:'ap-cat-risk-line'},label+' '+(RISK_SOURCES[source]||source)+' ',h('code',null,path),extra?'（'+extra+'）':null);
    // the facts show directly in the sheet (no 「详情」 disclosure), so a 模组 lists its pack
    // and the values it reads / changes, not its own program files (always its entry page and script).
    if(!(preview.packs||[]).length&&!widgets.size)return null;
    return h(CatFacts,null,
      (preview.packs||[]).map(row=>h(CatFact,{key:row.packId,label:row.incoming?.manifest?.name||(globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包")},
        h('span',{className:'ap-cat-risk-facts'},h('span',null,[catContents(row.incoming?.manifest),cardPackAction(row,decisions[row.packId])].filter(Boolean).join(' · ')),
          (files.get(row.packId)||[]).map(file=>h(CatUrl,{key:file,url:file}))))),
      [...widgets.values()].map((group,index)=>h(CatFact,{key:index,label:group.name},
        h('span',{className:'ap-cat-risk-facts'},group.pack&&h('span',{className:'ap-cat-risk-from'},(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.7d4e422c", { p0: group.pack }) : ('来自素材包「'+group.pack+'」'))),
          group.reads.map((read,i)=>h(React.Fragment,{key:'r'+i},line((globalThis.__dshTavernT?.("assetPackUi.b6b97ac6") ?? "读取"),read.source,read.path))),
          group.writes.map((write,i)=>h(React.Fragment,{key:'w'+i},line((globalThis.__dshTavernT?.("assetPackUi.aaef5de1") ?? "改动"),write.source,write.path,(write.ops||[]).map(op=>RISK_OPS[op]||op).join('、'))))))));
  }
  // file: the picked File (name + arrayBuffer). path: the card it imports into. onPick: choose another file (the caller's
  // hidden file input). onDone(result) after the import (also when the sheet is closed after the card was committed).
  function CardImportSheet({binding,path,file,url,cardName,onPick,onClose:close,onDone}) {
    const service=binding.service,[read,setRead]=React.useState({phase:'reading'}),[sent,setSent]=React.useState(null),[decisions,setDecisions]=React.useState({}),[attempt,setAttempt]=React.useState(0);
    const [busy,setBusy]=React.useState(null),[problem,setProblem]=React.useState(null),[committed,setCommitted]=React.useState(false);
    const live=React.useRef(null),publication=React.useRef(null),mounted=React.useRef(true),late=useLater();
    const cancel=id=>{if(id)Promise.resolve().then(()=>service.applyCardBundle({inspectionId:id,cancel:true})).catch(()=>{});};
    React.useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
    // Read: inspect the ZIP, then ask the host which 模组 the imported card would use (installed packs included).
    React.useEffect(()=>{
      let active=true;setRead({phase:'reading'});setProblem(null);setSent(null);
      // the picked file goes up as it is (no copy in memory first) and the reading
      // line counts the MB sent (「正在读取… 12 / 205 MB」) until the host has it all and inspects it.
      const onProgress=value=>{if(active)setSent(value.loaded<value.total?value:null);};
      (async()=>{
        try{
          const preview=url ? await service.inspectCardBundleUrl({path,url}) : await service.inspectCardBundle({path,bytes:file,onProgress});
          if(!active)return cancel(preview.inspectionId);
          live.current=preview.inspectionId;
          const chosen=Object.fromEntries((preview.packs||[]).map(row=>[row.packId,cardPackDefault(row.choices||[])]));
          const plan=await service.previewCardBundleDecisions({inspectionId:preview.inspectionId,decisions:chosen});
          if(!active)return;
          setDecisions(chosen);setRead({phase:'ready',preview,plan});
        }catch(error){if(active)setRead({phase:'error',failure:cardImportFailure(error,'read',url)});}
      })();
      return()=>{active=false;const id=live.current;live.current=null;if(!publication.current)cancel(id);};
    },[binding,file,url,attempt]);
    const ready=read.phase==='ready',preview=read.preview,plan=read.plan;
    const widgetsUsed=ready&&(plan.cardWidgetRisks||[]).length>0;
    const widgets=widgetsUsed&&cardWidgetsOn(preview.raw)?[...new Set(plan.cardWidgetRisks.map(w=>w.widgetName).filter(Boolean))]:[];
    const asksWidgets=widgets.length>0&&!committed;
    // The safe answer has the focus (owner): 不启用.
    React.useEffect(()=>{if(asksWidgets&&typeof document!=='undefined')document.querySelector?.('.ap-card-import-sheet [data-autofocus]')?.focus?.({preventScroll:true});},[asksWidgets]);
    async function commit(disableWidgets){
      if(busy!==null||!ready)return;
      setBusy(disableWidgets===true?'off':disableWidgets===false?'on':'import');setProblem(null);
      try{
        if(!publication.current){
          const acceptScriptRisk=(plan.scriptRisk||[]).length>0||(preview.packs||[]).some(row=>decisions[row.packId]!=='noop'&&(row.scriptRisk||[]).length>0);
          // A card that uses 模组 needs the switch decision; one that arrives with them off stays off.
          const saved=await service.applyCardBundle({inspectionId:preview.inspectionId,expectedRevision:preview.expectedRevision,decisions,acceptScriptRisk,...(widgetsUsed?{disableWidgets:disableWidgets!==false}:{})});
          publication.current={saved,packs:(preview.packs||[]).filter(row=>decisions[row.packId]!=='noop').map(row=>saved?.mappings?.find(m=>m.from===row.packId)?.packId||row.packId)};
          live.current=null;if(mounted.current)setCommitted(true);
        }
        const done=publication.current;
        try{while(done.packs.length){const pack=await service.getPackSnapshot({packId:done.packs[0]});await fillImportedFigureColors(binding,pack);done.packs.shift();}}
        catch(_){throw Object.assign(new Error('colour'),{colour:true});}
        if(mounted.current)onDone(done.saved);
      }catch(error){
        if(!mounted.current)return;
        const failure=cardImportFailure(error,'import');
        if(failure.again&&!publication.current)setRead({phase:'error',failure});else setProblem(failure.text);
      }finally{if(mounted.current)setBusy(null);}
    }
    function onClose(){if(busy!==null)return;if(publication.current)return onDone(publication.current.saved);const id=live.current;live.current=null;cancel(id);close();}
    const label=(key,text)=>catBusyLabel(busy===key,busy===key?(globalThis.__dshTavernT?.("common.cd74f096") ?? "正在导入…"):text);
    // The name before the card is read: the file's, or the last part of the address.
    const sourceName=file?.name||(url?catFileLabel(url):'');
    let body,foot;
    if(read.phase==='reading'){
      body=h('div',{className:'ap-cat-hero'},h(CardCover,{name:fileStem(sourceName)}),h('div',{className:'ap-cat-hero-text'},h('h3',{className:'ap-cat-hero-name'},fileStem(sourceName)),
        h('p',{className:'ap-cat-hero-sub ap-card-import-status',role:'status'},late&&h(React.Fragment,null,h(Spinner,{delay:0}),(globalThis.__dshTavernT?.("common.fcabadb2") ?? "正在读取…"),
          sent&&h('span',{className:'ap-card-import-progress'},cardUploadMb(sent.loaded,sent.total)+' / '+cardUploadMb(sent.total,sent.total)+' MB')))));
      foot=h(Button,{onClick:onClose},(globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"));
    } else if(read.phase==='error'){
      const failure=read.failure,fileName=file?.name||fileStem(sourceName);
      body=h(React.Fragment,null,h('div',{className:'ap-cat-hero'},h(CardCover,{name:fileName}),h('div',{className:'ap-cat-hero-text'},h('h3',{className:'ap-cat-hero-name',title:fileName},fileName))),
        h(CatBand,{role:'alert'},failure.text));
      foot=h(React.Fragment,null,h(Button,{onClick:onClose},(globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭")),
        failure.file&&onPick?h(Button,{primary:true,onClick:onPick},url?(globalThis.__dshTavernT?.("assetPackUi.b61c6786") ?? "换一个网址"):(globalThis.__dshTavernT?.("assetPackUi.6f5a9f10") ?? "换一个文件")):h(Button,{primary:true,onClick:()=>setAttempt(n=>n+1)},(globalThis.__dshTavernT?.("common.e2d53a6d") ?? "重试")));
    } else {
      const packs=preview.packs||[],name=cardRawName(preview.raw)||fileStem(sourceName),current=cardRawName(preview.currentRaw)||cardName||'';
      const other=!!preview.currentRaw&&!!current&&current!==name,asks=packs.filter(cardPackAsks);
      const contents=catContents({assets:packs.flatMap(row=>row.incoming?.manifest?.assets||[]),figures:packs.flatMap(row=>row.incoming?.manifest?.figures||[])});
      body=h(React.Fragment,null,
        h('div',{className:'ap-cat-hero'},h(CardCover,{name,path:other?null:path}),h('div',{className:'ap-cat-hero-text'},h('h3',{className:'ap-cat-hero-name'},name),contents&&h(CatSub,null,contents))),
        other?h(CatBand,null,(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.cab9f441", { p0: name, p1: current }) : ('会用「'+name+'」替换「'+current+'」现在的内容。'))):preview.currentRaw&&h('p',{className:'ap-cat-lead'},(globalThis.__dshTavernT?.("assetPackUi.6a261724") ?? "会替换这张卡现在的内容。")),
        asks.length>0&&h('div',{className:'ap-card-packs'},asks.map(row=>h(CardPackChoice,{key:row.packId,row,decision:decisions[row.packId],disabled:busy!==null||committed,onChange:value=>setDecisions(d=>({...d,[row.packId]:value}))}))),
        problem&&h(CatBand,{role:'alert'},problem),
        h('div',{className:'ap-card-import-facts'},h(CardImportFacts,{preview,plan,decisions})));
      foot=committed?h(React.Fragment,null,h(Button,{disabled:busy!==null,onClick:onClose},(globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭")),h(Button,{primary:true,disabled:busy!==null,onClick:()=>commit()},label('import',(globalThis.__dshTavernT?.("common.e2d53a6d") ?? "重试")))):
        asksWidgets?h(React.Fragment,null,
          h('p',{className:'ap-card-import-ask'},h(Glyph,{name:'warning'}),h('span',null,(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9c5b7ad0", { p0: widgets.map(w=>'「'+w+'」').join(''), p1: CAT_TEXT.widgetRisk }) : ('含模组'+widgets.map(w=>'「'+w+'」').join('')+'。'+CAT_TEXT.widgetRisk)))),
          h(Button,{'data-autofocus':true,disabled:busy!==null,onClick:()=>commit(true)},label('off',(globalThis.__dshTavernT?.("assetPackUi.6df5cf3c") ?? "不启用"))),
          h(Button,{primary:true,disabled:busy!==null,onClick:()=>commit(false)},label('on',(globalThis.__dshTavernT?.("common.d4e9ca3d") ?? "启用")))):
        h(React.Fragment,null,h(Button,{disabled:busy!==null,onClick:onClose},(globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),h(Button,{primary:true,disabled:busy!==null,onClick:()=>commit()},label('import',(globalThis.__dshTavernT?.("common.60e2bcad") ?? "导入"))));
    }
    return h(CatSheet,{title:(globalThis.__dshTavernT?.("assetPackUi.f95dd446") ?? "导入卡片"),className:'ap-card-import-sheet',onClose,busy:busy!==null,initialFocus:'dialog',foot},body);
  }
  // 「从网址导入卡」 — one address field and 「读取」 (Enter reads too). An address
  // that cannot be read says why here; the download and its failures happen in 导入卡片 (CardImportSheet), whose
  // 「换一个网址」 comes back here with the address kept. A #fragment is dropped (it never reaches the server).
  function cardUrlParse(text) {
    const value=String(text||'').trim();
    if(!value)return {problem:(globalThis.__dshTavernT?.("assetPackUi.7570e20d") ?? "请粘贴卡片的下载地址")};
    let url=null;try{url=new URL(value);}catch(_){}
    if(!url||!['http:','https:'].includes(url.protocol))return {problem:(globalThis.__dshTavernT?.("assetPackUi.9ca72c2b") ?? "这不是网址，请粘贴以 https:// 开头的下载地址")};
    if(url.protocol==='http:')return {problem:(globalThis.__dshTavernT?.("assetPackUi.25512c63") ?? "只支持 https:// 开头的地址")};
    if(url.username||url.password)return {problem:(globalThis.__dshTavernT?.("assetPackUi.96a593a2") ?? "地址里不能带账号或密码")};
    url.hash='';return {url:url.href};
  }
  // autoRead (「导入示例卡」): read the initial address on open, as if 读取 had been pressed.
  function CardUrlSheet({initial='',busy,autoRead=false,onClose,onRead}) {
    const field=React.useRef(null),mounted=React.useRef(true),[problem,setProblem]=React.useState(''),[reading,setReading]=React.useState(false);
    React.useEffect(()=>{mounted.current=true;const node=field.current;node?.focus?.({preventScroll:true});node?.select?.();if(autoRead)read();return()=>{mounted.current=false;};},[]);
    async function read(){
      if(reading||busy)return;
      const parsed=cardUrlParse(field.current?.value);
      if(parsed.problem){setProblem(parsed.problem);field.current?.focus?.();return;}
      setProblem('');setReading(true);
      try{await onRead(parsed.url);}catch(error){if(mounted.current)setProblem(String(error?.message||error)||(globalThis.__dshTavernT?.("assetPackUi.241fb290") ?? "没能开始读取，请重试。"));}
      finally{if(mounted.current)setReading(false);}
    }
    const waiting=reading||!!busy;
    return h(CatSheet,{title:(globalThis.__dshTavernT?.("common.b9139295") ?? "从网址导入卡"),className:'ap-card-url-sheet',onClose,busy:waiting,
        foot:h(React.Fragment,null,h(Button,{disabled:waiting,onClick:onClose},(globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),h(Button,{primary:true,disabled:waiting,onClick:read},catBusyLabel(waiting,waiting?(globalThis.__dshTavernT?.("common.572335f8") ?? "正在准备…"):(globalThis.__dshTavernT?.("assetPackUi.b6b97ac6") ?? "读取"))))},
      h('div',{className:'ap-card-url',onKeyDown:event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();read();}}},
        h(InlineField,{kind:'text',label:(globalThis.__dshTavernT?.("assetPackUi.33fa921b") ?? "网址"),controlLabel:(globalThis.__dshTavernT?.("assetPackUi.d1c4b080") ?? "卡片下载地址"),value:initial,placeholder:'https://…/card.zip',wide:true,controlRef:field,disabled:waiting,
          help:h(Help,{label:(globalThis.__dshTavernT?.("assetPackUi.2caa588b") ?? "网址 说明"),text:(globalThis.__dshTavernT?.("assetPackUi.aba19386") ?? "卡片 ZIP 的直接下载地址（如 GitHub Release 附件），只支持 https://。")}),
          onCommit:()=>setProblem('')}),
        problem&&h('p',{role:'alert',className:'ap-cat-problem'},problem)));
  }
  // 删除素材包: the confirmation names the cards using the pack (the dependency index); 确认删除 unbinds exactly those cards
  // in the same operation (removePack `cards`, checked by the host). When the cards changed meanwhile the host refuses and
  // the list is read again. Unknown (the index unavailable) says the general rule; the host then refuses rather than
  // leave a card pointing at a deleted pack.
  function PackRemoveDialog({binding,pack,work,hide,onHide,onCancel,onConfirm}) {
    const packId=pack.manifest.id,state=useLoad(binding,()=>binding.rpc('getAssetPackDependencies',{packId}),[packId]);
    const users=state.value?.available?state.value.cards:null,global=binding.globalEnabledPackIds?.includes(packId),lose='删除后，用到它的卡会少掉里面的素材，不会自动换成别的。';
    const text=!users?(global?'它现在对所有卡启用。':'')+lose:users.length?(global?'它现在对所有卡启用。':'')+'这些卡正在用它，删除时会一并解除它们对这个包的绑定：'
      :global?'它现在对所有卡启用。删除后，所有卡都会少掉里面的素材。':(globalThis.__dshTavernT?.("assetPackUi.e5e36a4e") ?? "现在没有卡在用它。");
    const loading=!state.value&&!state.error;
    // 「以后不再显示」 is offered only when deleting changes no card (the index says none use the pack): a delete that unbinds cards always asks.
    const skippable=users?.length===0;
    async function confirm(){if(!await onConfirm(users?users.map(({path,revision})=>({path,revision})):undefined))state.reload();}
    return h(Modal,{title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.8e62576c", { p0: pack.manifest.name }) : ('删除「'+pack.manifest.name+'」？')),onClose:onCancel,busy:work.busy},
      loading?h(Loading,{shape:'rows',count:1,label:'正在查看哪些卡在用它…'}):h('p',{className:'ap-impact',role:'status'},text),
      users?.length>0&&h('ul',{className:'ap-impact-cards','aria-label':'在用它的卡'},users.map(card=>h('li',{key:card.path},card.name||'未命名的卡'))),
      h(ErrorBox,{error:work.error}),
      h(Actions,null,skippable&&h(HideCheck,{checked:hide,disabled:work.busy,onToggle:onHide}),h(Button,{onClick:onCancel,disabled:work.busy},(globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),h(Button,{primary:true,disabled:work.busy||loading,onClick:confirm},(globalThis.__dshTavernT?.("assetPackUi.3c06abe1") ?? "确认删除"))));
  }
  // panel language — hairlines instead of boxes. Neither 素材库 nor 舞台设置 has a
  // basic/advanced split (option A).
  function Section({title,meta,action,children}) { return h('section',{className:'ap-section'},h('header',{className:'ap-section-head'},h('h3',null,title,meta!==undefined&&h('span',{className:'ap-section-meta'},meta)),action),children); }
  function Loading(props) { return h(PanelLoading,props); }
  const kindCount=(manifest,kind)=>kind==='figures'?(manifest?.figures||[]).length:(manifest?.assets||[]).filter(a=>a.kind===kind).length;
  const totalCount=manifest=>(manifest?.assets||[]).length+(manifest?.figures||[]).length;
  // a list row (summary) carries its counts; a full snapshot counts its manifest.
  // list views read listPackSummaries (name, revision, counts, size, a few picture
  // refs; the full list was 19 MB). A row gets the {id,name} manifest stub the shared rows read; a broken pack stays
  // {packId,error}; a full snapshot passes through unchanged. A pack's full document is read per pack (loadPackDetail):
  // the transport keeps it by revision, so reopening asks only for packs that changed.
  const packSummaryRow=entry=>!entry||entry.error||entry.manifest?entry:{...entry,summary:true,manifest:{id:entry.packId,name:entry.name,...(entry.description?{description:entry.description}:{})}};
  const loadPackRows=async binding=>(await binding.service.listPackSummaries()).map(packSummaryRow);
  const loadPackDetail=(binding,row)=>{const packId=row?.manifest?.id||row?.packId;return binding.service.packDetail?binding.service.packDetail({packId,revision:row?.revision}):binding.service.getPackSnapshot({packId});};
  // The full documents of the packs (list rows or full snapshots) that hold entries of `kinds`: a summary row is read in full
  // (loadPackDetail, one read per pack, kept by revision in the transport) only when its counts show one of the kinds; a full
  // snapshot passes through. null while a read is still under way. Shared by the widget picture picker and the timer's
  // 时间到演出 menu — a list summary has no `manifest.assets`, so no form reads entries off a row.
  function useFullPacksOfKinds(binding,packs,kinds) {
    const need=kinds.length?packs.filter(p=>!p?.error&&p?.manifest&&(!p.summary||kinds.some(kind=>p.counts?.[kind]>0))):[],partial=need.some(p=>p.summary);
    const key=need.map(p=>p.manifest.id+'@'+p.revision).join(','),[full,setFull]=React.useState(null);
    React.useEffect(()=>{let live=true;if(!partial){setFull(null);return;}
      Promise.all(need.map(p=>p.summary?loadPackDetail(binding,p).catch(()=>null):p)).then(list=>{if(live)setFull(list.filter(Boolean));});
      return()=>{live=false;};},[key]);
    return partial?full:need;
  }
  const packCount=(pack,kind)=>pack?.counts?(kind?pack.counts[kind]||0:Object.values(pack.counts).reduce((sum,n)=>sum+n,0)):kind?kindCount(pack?.manifest,kind):totalCount(pack?.manifest);
  const kindCounts=manifest=>KIND_ORDER.map(key=>({key,label:kinds[key],count:kindCount(manifest,key)})).filter(c=>c.count);
  // The library's entry search (name, note, tag, text, a figure's aliases, an entry's trigger words); 设置向导 › 挑选素材 reuses it.
  const entryMatches=(a,kind,needle)=>!needle||[a.name,a.directorNote,...(a.kind==='sfx'?[audioCategories[a.category]]:assetTags.paths(a.category)),a.text,...(kind==='figures'?[]:a.recall?.keywords||[]),...(a.aliases||[])].some(v=>String(v||'').toLowerCase().includes(needle));
  const packItems=orderedPackItems;
  const figureAvatar=(figure,sprites)=>selectFigureAvatar(figure,sprites);
  // First outfit with a sprite: its default state's standing image (layered `stage.src` or static `src`), resolved to a pack hash.
  const figureStanding=(figure,sprites)=>{for(const outfit of figure?.outfits||[]){const manifest=outfit.sprite&&sprites?.[outfit.sprite.manifestKey],state=emotionState(outfit,manifest,outfit.defaultEmotion || figure.emotions?.[0]?.id || 'calm'),path=state?.stage?.src||state?.src,hash=path&&outfit.sprite.assets?.[path];if(hash)return hash;}return null;};
  const packCover=pack=>{const background=pack.manifest.assets.find(a=>a.kind==='backgrounds'&&a.enabled&&entryContent(a).media);return background?{hash:entryContent(background).media}:Object.values(pack.figures||{}).map(figure=>figureAvatar(figure,pack.sprites)).find(Boolean);};
  // Leases media only once the thumbnail scrolls near view; a pack can hold hundreds of backgrounds.
  // A revoked lease (pack written meanwhile) gets one fresh lease before the tile reports failure.
  // No placeholder → image flash: while an image is on its way the box stays empty at its reserved size (no letter);
  // the picture fades in once decoded, and one already leased/decoded (shared lease, browser cache) paints at once.
  // Missing/failed media stays neutral; pending leases and image loads show the shared Spinner (only after 150ms;
  // keyed by the artwork, so new artwork restarts the delay; first child, so the image arriving never moves it).
  // the host keeps three longest-side tiers (THUMBNAIL_SIZES); a view
  // asks for the smallest that covers its box in device pixels (box × devicePixelRatio, ÷ the crop share for a face cut
  // from the picture). Past the largest tier the original is leased (null).
  function thumbUrl({packId,hash,size=256}) { return '/api/dsh-asset-library/v2/thumbnail?v=2&packId='+encodeURIComponent(packId)+'&hash='+encodeURIComponent(hash)+(size===256?'':'&size='+size); }
  const THUMB_SIZES=[256,512,1024],screenDpr=()=>globalThis.devicePixelRatio||1;
  const thumbTier=px=>THUMB_SIZES.find(size=>size>=px)||null;
  async function thumbManifest(packId) {
    const response=await fetch('/api/dsh-asset-library/v2/thumbnails?packId='+encodeURIComponent(packId));
    if(!response.ok)throw new Error('Thumbnail manifest unavailable');
    return new Set((await response.json()).hashes);
  }
  // The host warms installed packs even when no asset browser is mounted.
  function thumbWarmup(binding,pack) { return ()=>{}; }
  function Thumb({binding,packId,hash,crop,label,className='ap-thumb',style}) {
    const key=packId+'\n'+hash,cached=peekMedia(binding,packId,hash);
    const [visible,setVisible]=React.useState(typeof IntersectionObserver==='undefined'||!!cached),[lease,setLease]=React.useState(null),[failed,setFailed]=React.useState(false),[attempt,setAttempt]=React.useState(0);
    // The tier is picked once the box is laid out (an unmeasurable box gets the smallest); a crop shows only its share.
    const [need,setNeed]=React.useState(null),tier=need===null?0:thumbTier(need);
    const url=visible&&hash&&attempt===0&&tier?thumbUrl({packId,hash,size:tier}):lease?.key===key?lease.url:cached,reveal=useReveal(),ref=reveal.ref;
    React.useEffect(()=>{if(visible||!ref.current)return;const io=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){setVisible(true);io.disconnect();}},{rootMargin:'240px'});io.observe(ref.current);return()=>io.disconnect();},[visible]);
    (React.useLayoutEffect||React.useEffect)(()=>{const el=ref.current;if(!visible||need!==null)return;
      const share=crop?.w>0&&crop?.h>0?Math.min(1,crop.w,crop.h):1;setNeed(Math.max(el?.offsetWidth||0,el?.offsetHeight||0)*screenDpr()/share);},[visible]);
    React.useEffect(()=>{if(!visible||!hash||!binding.previewMedia||need===null||attempt===0&&tier)return;let active=true,release=null;holdMedia(binding,packId,hash).then(media=>{if(!active)media.release();else{release=media.release;setLease({key,url:media.url});}}).catch(()=>{if(active)setFailed(true);});return()=>{active=false;release?.();setFailed(false);};},[visible,binding,packId,hash,attempt,need===null,tier]);
    const loading=visible&&!!hash&&!!binding.previewMedia&&!failed&&(!url||reveal.phase==='loading');
    const onError=()=>{if(attempt>0||!tier)dropMedia(binding,packId,hash);setLease(null);if(attempt<2)setAttempt(attempt+1);else setFailed(true);};
    return h('span',{ref,className,style,'data-empty':url?undefined:true,'data-failed':failed||undefined,'data-ap-media':url?reveal.phase:undefined,title:failed?(globalThis.__dshTavernT?.("assetPackUi.3fc98fa8") ?? "图片载入失败"):undefined},loading?h(Spinner,{key,fill:true}):null,url?(crop&&AvatarImage?h(AvatarImage,{key:url,identity:packId+':'+hash,src:url,crop,alt:'',decoding:'async',onError,onLoad:reveal.onLoad,style:{width:'100%',height:'100%'}}):h('img',{src:url,alt:'',decoding:'async',onError,onLoad:reveal.onLoad})):null);
  }
  // Reveal phase of an element's image: 'loading' (kept hidden, its box reserved) → 'in' (fades in once, on decode) or
  // 'shown' (already decoded when mounted: no animation). A later src change keeps showing the previous picture until
  // the new one has loaded (HTML pending-request semantics), so it never blanks. ref goes on the img or its wrapper.
  function useReveal(){
    const ref=React.useRef(null),[phase,setPhase]=React.useState('loading');
    (React.useLayoutEffect||React.useEffect)(()=>{const el=ref.current;if(!el)return;const img=el.tagName==='IMG'?el:el.querySelector?.('img');
      if(!img){if(phase!=='loading')setPhase('loading');return;}
      if(phase==='loading'&&img.complete&&img.naturalWidth>0)setPhase('shown');});
    const onLoad=()=>setPhase(p=>p==='loading'?'in':p);
    return {ref,phase,onLoad};
  }
  function RevealImg({onLoad,...props}) {
    const reveal=useReveal();
    return h('img',{...props,ref:reveal.ref,'data-ap-media':reveal.phase,onLoad:e=>{reveal.onLoad();onLoad?.(e);}});
  }
  // 查看大图 of a pack picture — the shared ImageViewer on the full picture,
  // leased while it shows. `src` instead: a picture not in the pack (a candidate, a
  // draft upload). `actions`: the corner icon buttons ({icon: glyph name, label, onClick, disabled, busy, pressed}).
  function PackImageView({binding,packId,hash,src,label,actions=[],onClose,onKeyDown,viewKey,onSwipe}) {
    const full=useStillPicture(binding,packId,src?null:hash);
    return h(ImageViewer,{src:src||full.url||null,failed:!src&&(full.failed||src===undefined&&!hash),alt:label,onClose,onKeyDown,viewKey,onSwipe,
      actions:actions.filter(Boolean).map(a=>({...a,icon:typeof a.icon==='string'?h(Glyph,{name:a.icon}):a.icon}))});
  }
  // line glyphs for the library's icon buttons (16px, currentColor stroke).
  const glyphs={bubble:'M3 3.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H7.5L4.5 14v-2.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z',voice:'M2.5 6h2.5l3-2.5v9L5 10H2.5zM10.5 5.5a3.5 3.5 0 0 1 0 5M12.2 3.8a6 6 0 0 1 0 8.4',voiceOff:'M2.5 6h2.5l3-2.5v9L5 10H2.5zM10.5 6l3 4M13.5 6l-3 4',language:'M2.5 4h6M5.5 2.5V4M7.5 4c-.6 2.6-2.4 4.6-4.8 5.6M4.3 6c.7 1.5 1.9 2.8 3.4 3.6M8.5 13.5l2.5-6 2.5 6M9.3 11.7h3.4',stage:'M2 2.5h12M3 2.5v11M13 2.5v11M3 2.5c0 3.5 2 5 4 5.5M13 2.5c0 3.5-2 5-4 5.5M2 13.5h12',globe:'M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11zM2.5 8h11M8 2.5c1.6 1.6 2.3 3.5 2.3 5.5S9.6 11.9 8 13.5M8 2.5C6.4 4.1 5.7 6 5.7 8s.7 3.9 2.3 5.5',offstage:'M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4zM8 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM3 13 13 3',outfit:'M5.5 2.5 8 4l2.5-1.5 3 2-1.5 2.5-1-.5v7h-6v-7l-1 .5L2.5 4.5z',back:'M10 3.5 5.5 8l4.5 4.5',export:'M8 2.5v7.5M5 7l3 3 3-3M3 11.5v2h10v-2',
    // 导出 in the 素材库 — an arrow up out of an open box (never the ⤓ of 获取素材包).
    share:'M8 9.5V2.5M5.5 5 8 2.5 10.5 5M6 7H4.5a1 1 0 0 0-1 1v4.5a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1H10',copy:'M5.5 5.5h7v8h-7zM3.5 10.5v-8h7',remove:'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9M7 7v4M9 7v4',card:'M4.5 2.5h7a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM8 8a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM5.8 11.2c.4-1 1.2-1.6 2.2-1.6s1.8.6 2.2 1.6',
    // Character modal tools (panel-ui-design.md §六之二).
    // 人物卡库's 导入 menu: 选择本地文件… and 从网址导入….
    folder:'M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z',
    link:'M6.8 9.2a2.5 2.5 0 0 0 3.5 0l2.2-2.2A2.5 2.5 0 0 0 9 3.5l-.9.9M9.2 6.8a2.5 2.5 0 0 0-3.5 0L3.5 9A2.5 2.5 0 0 0 7 12.5l.9-.9',
    plus:'M8 3v10M3 8h10',upload:'M8 10.5V3M5 6l3-3 3 3M3 10.5v2.5h10v-2.5',crop:'M4.5 1.5v10h10M1.5 4.5h10v10',ruler:'M2 10.5 10.5 2l3.5 3.5L5.5 14zM5.2 8.3l1.3 1.3M7.2 6.3l1.9 1.9M9.2 4.3l1.3 1.3',
    // 查看大图 and 调整后重试… in the 差分 tile menus and the 生图 records.
    eye:'M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',sliders:'M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6M10 3v3M6 10v3',
    openExternal:'M9.5 2.5h4v4M13.5 2.5 7.5 8.5M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3',edit:'M10.6 2.9a1.4 1.4 0 0 1 2 2L5.5 12 2.8 12.7l.7-2.7zM9.4 4.1l2 2',reset:INLINE_GLYPHS.reset,warning:'M8 2.5 14 13H2zM8 6.5v3M8 11.4v.1',
    // Character modal v2 (panel-ui-design.md §六之三): row icons and the figure tool group.
    swap:'M3 5.5h9.5M10 3l2.5 2.5L10 8M13 10.5H3.5M6 8l-2.5 2.5L6 13',avatarUpload:'M6.5 7a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5zM2.5 13.5c.5-2.4 2-3.8 4-3.8.9 0 1.7.3 2.4.8M12.5 14V9.5M10.5 11.5l2-2 2 2',
    play:'M5.5 3.5v9l7-4.5z',mic:'M8 2.5a2 2 0 0 1 2 2V8a2 2 0 0 1-4 0V4.5a2 2 0 0 1 2-2zM4.5 7.5a3.5 3.5 0 0 0 7 0M8 11v2.5M6 13.5h4',
    palette:'M8 2.5a5.5 5.5 0 1 0 0 11c.9 0 1.3-.7 1-1.4-.3-.8.2-1.6 1.1-1.6H12a1.5 1.5 0 0 0 1.5-1.5A5.5 5.5 0 0 0 8 2.5zM5.2 7.6h.01M6.8 5h.01M9.8 5.2h.01',
    note:'M4 2.5h5.5L12 5v8.5H4zM9.5 2.5V5H12M6 8h4M6 10.5h2.5',hash:'M6.5 2.5 5 13.5M11 2.5 9.5 13.5M3 6h10.5M2.5 10H13',
    // packs-v3: pack state (关闭 / 本卡使用 / 全局启用), menus and the pack modal tools.
    stateOff:'M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11z',stateCard:'M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11zM5.6 8.1l1.7 1.7 3.1-3.5',
    check:'M3.5 8.5l3 3 6-7',chevDown:'M5 6.5 8 9.5l3-3',chevRight:'M6 4l4 4-4 4',filter:'M2.5 4h11M4.5 8h7M6.5 12h3',close:'M4 4l8 8M12 4l-8 8',
    more:'M3.5 8h.01M8 8h.01M12.5 8h.01',select:'M2.5 4.6l1.3 1.3 2.2-2.4M2.5 10.6l1.3 1.3 2.2-2.4M8.5 5h5M8.5 11h5',search:'M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.3 10.3 13.5 13.5',stop:'M5 5h6v6H5z',
    // the library sort icon; the image framer's zoom out.
    sort:'M4.5 2.5v11M2.5 11.5l2 2 2-2M8.5 4h5M8.5 8h3.5M8.5 12h2',sortReverse:'M4.5 13.5v-11M2.5 4.5l2-2 2 2M8.5 4h2M8.5 8h3.5M8.5 12h5',minus:'M3 8h10',
    // 世界书库「常驻排布」: three stacked layers, the always-on entries piled in request order.
    layers:'M8 2.5 13.5 5.25 8 8 2.5 5.25zM2.5 8 8 10.75 13.5 8M2.5 10.75 8 13.5 13.5 10.75',
    // ↩ — a 差分 this outfit does not need falls back to its default picture.
    fallback:'M6 3.5 3 6.5l3 3M3 6.5h6.5a3.5 3.5 0 0 1 0 7H7',
    // ★ — the default variant's mark on its chip.
    star:'M8 2.3l1.75 3.55 3.9.57-2.83 2.76.67 3.89L8 11.23l-3.49 1.84.67-3.89L2.35 6.42l3.9-.57z',
    // 复原 — the preview's reset view (four corners).
    fit:'M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10',
    // 智能判断 — a balance.
    judge:'M8 2.5v11M5.5 13.5h5M3.5 4.5h9M3.5 4.5 2 8.5a1.5 1.5 0 0 0 3 0zM12.5 4.5 11 8.5a1.5 1.5 0 0 0 3 0z',
    // ✦ — generation's mark inside the dashed add tile.
    spark:'M7 2.5c.5 2.7 1.3 3.5 4 4-2.7.5-3.5 1.3-4 4-.5-2.7-1.3-3.5-4-4 2.7-.5 3.5-1.3 4-4zM12.2 9.8c.2 1.1.6 1.5 1.7 1.7-1.1.2-1.5.6-1.7 1.7-.2-1.1-.6-1.5-1.7-1.7 1.1-.2 1.5-.6 1.7-1.7z',
    // the 舞台设置 › 模组 row icons of 物品 / 手机 / 文字演出 (MOD_GLYPHS).
    item:'M3.5 5.5h9l-.8 8h-7.4zM6 5.5v-1a2 2 0 0 1 4 0v1',phone:'M5 2h6a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM7 11.5h2',textcard:'M2.5 3.5h11v9h-11zM5.5 6h5M8 6v4',redact:'M2.5 4.5h11M2.5 11.5h6M3 7h8v2H3z'};
  function Glyph({name}) { return h('svg',{className:'ap-glyph',width:16,height:16,viewBox:'0 0 16 16',fill:'none','aria-hidden':true},h('path',{d:glyphs[name]||kindGlyphs[name],stroke:'currentColor',strokeWidth:1.3,strokeLinecap:'round',strokeLinejoin:'round'})); }
  function IconButton({icon,label,danger,...props}) { return h(Button,{className:'ap-icon-button'+(danger?' is-danger':''),'aria-label':label,title:label,...props},h(Glyph,{name:icon})); }
  // the one multi-select mode. useSelection holds the checked
  // ids (null when the mode is off); SelectBar is the heading's action area while it is on — 「已选 N」 (role=status) ·
  // 取消 · the action (`danger`: the confirm dialog's red; disabled at N = 0). The tiles / rows draw the house check
  // (.ap-check-mark, role=checkbox) and hide their other controls; the caller confirms (ConfirmDialog), Esc cancels.
  function useSelection() {
    const [ids,setIds]=React.useState(null);
    return {on:!!ids,ids,has:id=>!!ids?.has(id),start:()=>setIds(new Set()),stop:()=>setIds(null),
      flip:id=>setIds(current=>{if(!current)return current;const next=new Set(current);if(next.has(id))next.delete(id);else next.add(id);return next;})};
  }
  function SelectBar({count,action,danger=false,busy=false,onAction,onCancel}) {
    const cancelLabel = globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消";
    if (typeof tavernModernUi !== 'undefined' && tavernModernUi?.workbenches?.AssetPackPrimitives?.PackSelectBarUi) {
      return h(tavernModernUi.workbenches.AssetPackPrimitives.PackSelectBarUi, { count, action, danger, busy, cancelLabel, onAction, onCancel });
    }
    return h(React.Fragment,null,
      h('span',{className:'ap-select-count ap-lib-picked',role:'status'},(globalThis.__dshTavernT?.("common.17f3287f") ?? "已选 "),h('b',null,count)),
      h(Button,{className:'ap-manage ap-pick-cancel',disabled:busy,onClick:onCancel},cancelLabel),
      h(Button,{className:'ap-manage ap-pick-action'+(danger?' ap-danger-text':' is-done'),disabled:busy||!count,onClick:onAction},action));
  }
  // the one 「back to parent」 header of every settings sub-page — 引擎设置,
  // a figure's 声音, an entry opened on a phone, a pack opened from a 基础设置 「›」. One row: a quiet ‹ icon button (its
  // accessible name and tooltip 「返回<parent>」) right before the page title, the 「?」 after the title, `tools` at the far
  // end. No breadcrumb line above the title. Esc on the page goes back as well (subpageKeys) unless something inside the
  // page handled it first (an open menu, a text edit being cancelled). Styles: .ap-subhead in theme.css.
  function SubpageBack({parent,onBack,disabled}) { const label=(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.7329a389", { p0: parent }) : ('返回'+parent)); return h('button',{type:'button',className:'ap-icon-button ap-subhead-back','aria-label':label,title:label,disabled,onClick:onBack},h(Glyph,{name:'back'})); }
  function SubpageHead({parent,title,onBack,level=2,titleRef,help,tools,className}) {
    const backLabel = globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.7329a389", { p0: parent }) : ('返回' + parent);
    if (typeof tavernModernUi !== 'undefined' && tavernModernUi?.workbenches?.AssetPackPrimitives?.PackSubpageHeaderUi) {
      return h(tavernModernUi.workbenches.AssetPackPrimitives.PackSubpageHeaderUi, { backLabel, title, onBack, titleRef, help, tools, className });
    }
    return h('header',{className:'ap-subhead'+(className?' '+className:'')},h(SubpageBack,{parent,onBack}),
      h('h'+level,{className:'ap-subhead-title',ref:titleRef,tabIndex:titleRef?-1:undefined},h('span',{className:'ap-subhead-text'},title),help||null),
      tools?h('span',{className:'ap-subhead-tools'},tools):null);
  }
  // Esc inside a portalled popover (a settings editor, a picker) bubbles here through React;
  // it closes that popover only, never the page.
  const subpageKeys=onBack=>e=>{if(e.key!=='Escape'||e.defaultPrevented||!e.currentTarget.contains(e.target))return;e.preventDefault();e.stopPropagation();onBack();};
  // inspect the next selected volume only after the preceding preview has been consumed.
  function PackFileQueue({binding,queue,onDone}) {
    const [index,setIndex]=React.useState(0),[preview,setPreview]=React.useState(queue.current),work=useTask(binding);
    async function next() {
      setPreview(null);
      if(index+1===queue.files.length)return onDone();
      const at=index+1;setIndex(at);
      const result=await work.task(async()=>binding.service.inspectImport({bytes:queue.files[at]}));
      if(result)setPreview(result);
    }
    if(preview)return preview.kind==='pack-set'?h(PackSetInstall,{key:index,binding,set:preview,onClose:next,onDone:next}):h(ConflictDialog,{key:index,binding,preview,onClose:next,onDone:next});
    return h(Modal,{title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.81d6d69e", { p0: queue.files[index].name }) : ('导入 '+queue.files[index].name)),busy:work.busy,onClose:onDone},
      work.busy?h(Loading,{shape:'fields',count:3}):h(React.Fragment,null,h(ErrorBox,{error:work.error}),h(Actions,null,h(Button,{onClick:onDone},(globalThis.__dshTavernT?.("assetPackUi.4f158bc3") ?? "结束导入")),h(Button,{onClick:next},(globalThis.__dshTavernT?.("assetPackUi.9200fe55") ?? "跳过此文件")))));
  }
  // Export / copy / delete shared by the list rows and the detail ⋯ menu; delete keeps its confirmation.
  function usePackActions(binding,{onChanged,onRemoved}={}) {
    const work=useTask(binding),[preview,setPreview]=React.useState(null),[remove,setRemove]=React.useState(null),[pendingExport,setPendingExport]=React.useState(null);
    // 导出: the click opens the save-as dialog at once (a folder for a batch, which may
    // come back as several volumes), then the host packs with its real progress and the file streams to the chosen place.
    // `exporting` {label,packId,phase:'pack'|'save',loaded,total} drives the status line and the row's spinner;
    // `exported` is the result line. Without a picker (phones) the file goes to an ordinary download after packing.
    const [exporting,setExporting]=React.useState(null),[exported,setExported]=React.useState(null);
    React.useEffect(()=>{if(!exported)return;const t=setTimeout(()=>setExported(null),8000);return()=>clearTimeout(t);},[exported]);
    async function saveTo(job,result){
      setExporting({...job.state,phase:'save',loaded:0,total:0});
      const saved=await binding.download(result,{target:job.target,name:job.many?undefined:job.name,onProgress:p=>setExporting({...job.state,phase:'save',...p})});
      setExported({text:saved.said});
    }
    const runExport=(job,start)=>work.task(async()=>{
      setExported(null);
      // inside the click: the picker needs its activation, so nothing is awaited before it.
      let target=null;
      try{target=binding.pickSave?await binding.pickSave({name:job.name,many:job.many}):null;}catch(e){if(e?.name==='AbortError')return;throw e;}
      const state={label:job.label,packId:job.packId},ready={...job,target,state};
      setExporting({...state,phase:'pack',loaded:0,total:0});
      try{
        const result=await start(p=>setExporting({...state,phase:'pack',...p}));
        if(result.warnings?.length){setPendingExport({result,job:ready});return true;}
        await saveTo(ready,result);
        return true;
      } finally {setExporting(null);}
    });
    const one=pack=>onProgress=>binding.service.exportPack({packId:pack.manifest.id,expectedRevision:pack.revision,onProgress});
    const exportPack=pack=>runExport({label:pack.manifest.name,name:pack.manifest.name,packId:pack.manifest.id},one(pack));
    // the 素材库's batch export — a single pack is its own ZIP, two
    // or more one 素材包合集 ZIP (exportPacks) that 「获取素材包」 installs pack by pack. Same external-dependency warning.
    // Resolves true once the export is done (or waits on that warning), undefined on failure or a closed dialog.
    const exportPacks=list=>list.length===1?exportPack(list[0]):runExport({label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.98284f54", { p0: list.length }) : (list.length+' 个素材包')),many:true},
      onProgress=>binding.service.exportPacks({packs:list.map(pack=>({packId:pack.manifest.id,expectedRevision:pack.revision})),onProgress}));
    // 取消 on the dependency warning: nothing is written, and the file the save-as dialog made goes again.
    const dropExport=()=>{pendingExport?.job.target?.file?.remove?.().catch(()=>{});setPendingExport(null);};
    const pct=exporting?.total?Math.floor(exporting.loaded/exporting.total*100):null;
    const status=exporting?h('p',{className:'ap-loading ap-export-state',role:'status'},h(Spinner),
        h('span',null,(exporting.phase==='pack'?(globalThis.__dshTavernT?.("assetPackUi.30321145") ?? "正在导出「"):(globalThis.__dshTavernT?.("assetPackUi.8d50f969") ?? "正在保存「"))+exporting.label+'」…'),pct!==null&&h('span',{className:'ap-export-pct','aria-hidden':true},pct+'%')):
      exported&&h('p',{className:'ap-notice',role:'status'},h('span',null,exported.text));
    async function copyPack(pack){const result=await work.task(()=>binding.service.copyItems({sourcePackId:pack.manifest.id,itemRefs:[...pack.manifest.assets.map(a=>({kind:a.kind,id:a.id})),...pack.manifest.figures.map(id=>({kind:'figures',id}))],target:{newPackName:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.dff07ba5", { p0: pack.manifest.name }) : (pack.manifest.name+' 副本'))}}));if(result)onChanged?.();}
    // 删除素材包 keeps its own dialog (it lists the cards that use the pack); 「以后不再显示」 hides the kind 'asset-pack' only.
    const [hideRemove,setHideRemove]=React.useState(false);
    // The server checks that the list of affected cards still matches the confirmation.
    async function removeNow(pack,cards){const r=await work.task(()=>binding.service.removePack({packId:pack.manifest.id,expectedRevision:pack.revision,...(cards?{cards}:{})}));if(r){setRemove(null);(onRemoved||onChanged)?.(pack);}return r;}
    // A hidden confirmation skips only when the dependency index says no card uses the pack; any card to unbind, or an unreadable index, asks.
    async function confirmRemove(cards){if(hideRemove)hiddenConfirms.hide('asset-pack');return removeNow(remove,cards);}
    const askRemove=async pack=>{
      if(hiddenConfirms.has('asset-pack')){
        const deps=await binding.rpc('getAssetPackDependencies',{packId:pack.manifest.id}).catch(()=>null);
        if(deps?.available&&deps.cards.length===0&&await removeNow(pack,[]))return;
      }
      setHideRemove(false);setRemove(pack);
    };
    const dialogs=h(React.Fragment,null,
      pendingExport&&h(Modal,{title:(globalThis.__dshTavernT?.("assetPackUi.7cf59835") ?? "模组默认外观依赖其它素材包"),className:'ap-export-warning',busy:work.busy,onClose:dropExport},
        h('p',{className:'ap-hint-line'},h('span',{className:'ap-hint-mark','aria-hidden':true},h(Glyph,{name:'warning'})),h('span',null,(globalThis.__dshTavernT?.("assetPackUi.eb57df7a") ?? "导出不自包含：以下外部图片只保留引用，不会暗中附带其它包")),h(Help,{text:(globalThis.__dshTavernT?.("assetPackUi.45accc0c") ?? "目标机器缺少或未使用这些素材时，模组显示默认外观。"),label:(globalThis.__dshTavernT?.("assetPackUi.734bc76e") ?? "外部依赖 说明")})),
        h('ul',{className:'ap-dependency-list'},pendingExport.result.warnings.map((warning,index)=>h('li',{key:index,role:'status'},h(KindIcon,{kind:'widgets'}),h('span',{className:'ap-dependency-what'},h('strong',null,warning.widgetName),' · '+warning.settingLabel),
          h('span',{className:'ap-dependency-from','data-missing':!warning.packName||!warning.assetName||undefined},(!warning.packName||!warning.assetName)&&h(Glyph,{name:'warning'}),(warning.packName || (globalThis.__dshTavernT?.("assetPackUi.63250061") ?? "缺失的素材包"))+' / '+(warning.assetName || (globalThis.__dshTavernT?.("assetPackUi.2258f4cb") ?? "缺失的图片")))))),
        h(ErrorBox,{error:work.error}),h(Actions,null,h(Button,{disabled:work.busy,onClick:dropExport},(globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),h(Button,{primary:true,disabled:work.busy,onClick:()=>work.task(async()=>{const {result,job}=pendingExport;setPendingExport(null);try{await saveTo(job,result);}finally{setExporting(null);}})},(globalThis.__dshTavernT?.("assetPackUi.3262b8ae") ?? "仍然导出")))),
      preview&&(preview.kind==='file-queue'?h(PackFileQueue,{binding,queue:preview,onDone:()=>{setPreview(null);onChanged?.();}}):preview.kind==='pack-set'?h(PackSetInstall,{binding,set:preview,onClose:changed=>{setPreview(null);if(changed)onChanged?.();},onDone:()=>{setPreview(null);onChanged?.();}}):
        h(ConflictDialog,{binding,preview,onClose:()=>setPreview(null),onDone:()=>{setPreview(null);onChanged?.();}})),
      remove&&h(PackRemoveDialog,{binding,pack:remove,work,hide:hideRemove,onHide:()=>setHideRemove(v=>!v),onCancel:()=>setRemove(null),onConfirm:confirmRemove}));
    return {work,exportPack,exportPacks,exportingId:exporting?.packId||null,status,copyPack,askRemove,setPreview,dialogs};
  }
  // ---------- packs-v3: one pack row, one state control, one shared pack modal (proposal §9) ----------
  // State of a pack seen from a card, derived from the two stored fields only (no new field):
  //   全局启用 (blue)  id ∈ globalEnabledPackIds — one cross-card flag (a binding may sit underneath)
  //   本卡使用 (green) id ∈ card.boundPackIds, not global
  //   关闭 (grey)      neither
  // Without a card (素材库) the control offers 关闭 / 全局启用 only. Changes apply at once, with no confirmation and no undo
  // (关闭 too — 「直接关就行了」).
  // short, plain chips — green 本卡 / blue 全局; the meaning is the tooltip.
  const PACK_STATES={off:(globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"),card:(globalThis.__dshTavernT?.("common.a03a7ec9") ?? "本卡"),global:(globalThis.__dshTavernT?.("common.a5644f4b") ?? "全局")};
  // global (blue) is always shown before card (green), then 关闭.
  const PACK_STATE_ORDER=['global','card','off'];
  // Stable partition: the ids that are 全局 first, then the rest, each keeping its current order.
  const globalFirst=(ids,global)=>[...ids.filter(id=>global.includes(id)),...ids.filter(id=>!global.includes(id))];
  const STATE_TITLES={off:(globalThis.__dshTavernT?.("assetPackUi.021a36a0") ?? "关闭：不参与演出"),card:(globalThis.__dshTavernT?.("assetPackUi.9dedd9a5") ?? "本卡：只在这张卡使用"),global:(globalThis.__dshTavernT?.("assetPackUi.2e44b138") ?? "全局：所有卡都可使用")};
  // Re-render when the cross-card global flags change (this surface's write, or another surface via the change feed).
  function useGlobalPacks(binding) {
    const [,bump]=React.useState(0);
    React.useEffect(()=>binding?.onSettings?.(()=>bump(n=>n+1)),[binding]);
    return binding?.globalEnabledPackIds||[];
  }
  // the rows no longer show 「N 张卡」 (cross-card counts) — a row only shows this
  // card's view of the pack — so the client no longer reads getPackBindingCounts.
  // One controller per surface: state of each pack and its transitions (existing writes only).
  // card scope: ctx = the card context (ext, writer; the 舞台设置 page's, or the library's for a card without stage settings); library scope: ctx = null.
  function usePackScope({binding,ctx,packs}) {
    useGlobalPacks(binding);
    const [pending,setPending]=React.useState({}),[error,setError]=React.useState(''),alive=React.useRef(true);
    React.useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
    const card=!!ctx,global=()=>binding.globalEnabledPackIds||[],bound=()=>card?ctx.ext.assetBindings.boundPackIds:[];
    const byId=id=>(packs||[]).find(p=>p?.manifest?.id===id);
    const stateOf=id=>global().includes(id)?'global':bound().includes(id)?'card':'off';
    const users=id=>card?stageFigureRows(ctx).filter(row=>row.ref.packId===id&&row.figure.enabled).map(row=>row.ref.packId+'/'+row.ref.figureId):[];
    // A deleted pack can only be switched off; otherwise every state is offered (two without a card).
    // menus list 全局 → 本卡 → 关闭, like every global / card choice.
    const options=id=>!byId(id)?PACK_STATE_ORDER.filter(s=>s==='off'||s===stateOf(id)):card?PACK_STATE_ORDER:PACK_STATE_ORDER.filter(s=>s!=='card');
    async function apply(id,plan){
      setPending(p=>({...p,[id]:true}));setError('');
      try{
        const writes=[];
        // a card with no stage settings yet gets only its bindings, declared 本卡关闭 so a global 对话气泡 switch does not turn the stage on through it.
        if(plan.bind===true)writes.push(ctx.writer.write(current=>({assetBindings:{...current.assetBindings,boundPackIds:[...current.assetBindings.boundPackIds.filter(x=>x!==id),id]},...(ctx.fresh?{stage:{enabled:false}}:{})})));
        if(plan.bind===false)writes.push(ctx.writer.write(current=>unbindPatch(current,id)));
        if(plan.global!==undefined)writes.push(binding.setGlobalEnabled(id,plan.global));
        await Promise.all(writes);
      }catch(e){if(alive.current)setError(errorText(e));}
      finally{if(alive.current)setPending(p=>{const next={...p};delete next[id];return next;});}
    }
    function set(id,next){
      const from=stateOf(id);if(from===next)return;
      const wasGlobal=global().includes(id),wasBound=bound().includes(id),plan={};
      if(next==='global')plan.global=true;
      if(next==='card'){if(wasGlobal)plan.global=false;if(!wasBound)plan.bind=true;}
      if(next==='off'){if(wasGlobal)plan.global=false;if(card&&wasBound)plan.bind=false;}
      return apply(id,plan);
    }
    return {type:card?'card':'global',binding,ctx,options,stateOf,users,pending,set,error};
  }
  // the state only ever reads the current card's view — 全局 / 本卡 / 关闭. The r4
  // 「按卡使用」 (a pack some other card uses, seen without a card) is gone: without a card a pack that is not global is 关闭.
  const stateLabel=(scope,state)=>PACK_STATES[state];
  const userNames=(ctx,aliases)=>aliases.map(a=>stageFigure(ctx,a).figure?.name||a).join('、');
  // The state chip + styled menu (owner-approved).
  // one state control everywhere — 素材包 rows (舞台设置 included), 模组 rows and the
  // 模组库 pack rows. the one look is the small text-only tag — 「全局」
  // 「本卡」「关闭」, 24px, no lamp and no chevron (the larger lamp pill is gone); it still opens the same menu, whose
  // items keep their lamps (全局 blue dot, 本卡 green dot, 关闭 grey hollow dot).
  const StateLamp=({state})=>h('i',{className:'ap-state-lamp','data-state':state,'aria-hidden':true});
  // `scope.titles` (optional) words the tooltips for what the scope switches (the 世界书库 says 世界书, not 演出).
  function PackStateTag({scope,id,name}) {
    const state=scope.stateOf(id),busy=!!scope.pending[id],label=s=>stateLabel(scope,s),titles=scope.titles||STATE_TITLES;
    return h(Popover,{label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.3c2ce2cd", { p0: name }) : (name+' 使用状态')),className:'ap-state-anchor',stopClicks:true,trigger:({toggle,open})=>h('button',{type:'button',className:'ap-state-tag','data-state':state,'aria-haspopup':'menu','aria-expanded':open,'aria-busy':busy||undefined,'aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.2c7a1de2", { p0: name, p1: label(state) }) : (name+'：'+label(state)+'，更改')),title:titles[state],onClick:busy?undefined:toggle},
        busy&&h(Spinner,{key:'busy'}),h('span',null,label(state))),
      content:close=>scope.options(id).map(s=>h('button',{key:s,type:'button',role:'menuitemradio','aria-checked':state===s,className:'ap-state-opt','data-state':s,title:titles[s],
            'aria-label':label(s),onClick:()=>{close();scope.set(id,s);}},
          h('span',{className:'ap-state-dot'},h(StateLamp,{state:s})),h('span',{className:'ap-state-label'},label(s)),
          state===s&&h('span',{className:'ap-state-check'},h(Glyph,{name:'check'}))))});
  }
  // One row everywhere. the title flexes and is followed directly by the
  // faces of the card's characters from this pack (1 whole, 2 with a hair gap, 3+ overlapping tighter the more there are,
  // at most PACK_FACES_MAX; only real pictures — a figure without one is named in the tooltip). 舞台设置's read-only rows
  // (`control: 'static'`) and the library / 管理 rows end with the same state tag (stage panel). (
  // v3.1 r2): no count cells any more (neither 「N 张卡」 nor the item count — 数量 is only a sort). The title only
  // ellipsizes when the row is really full.
  const PACK_FACES_MAX=5;
  // `badge` (library only) is the 「可更新」 chip of a pack installed from a catalogue.
  // `lead` (舞台设置's selection check) goes before the title, `tail`
  // (its size and 导出 icon) after the state tag.
  // `aside` (the 素材库's size and 导出 icon) sits right before the state tag.
  // `previews` (舞台设置) shows what the pack holds after the title
  // (PackPreviews: faces → pictures → kind icons) in place of the card's faces.
  // the whole row opens the pack (ui-design §19 「整行可点进入」) — the name,
  // the previews and the empty space up to the chip. The name stays the keyboard target (Enter / Space; its focus ring is drawn
  // around the row); the state chip keeps its menu (its Popover stops clicks), and the row's other controls (selection
  // check, 导出, 可更新) keep their own action.
  const packRowClick=open=>e=>{const target=e.target;
    if(!e.currentTarget.contains(target)||target.closest?.('button,a,input,label,[role=menu],[role=checkbox]'))return;open();};
  function AutomaticWriteReview({binding,packId,figureId,onClose,onChanged}) {
    const [page,setPage]=React.useState(null),[error,setError]=React.useState(''),[busy,setBusy]=React.useState(false),[undo,setUndo]=React.useState(null);
    const load=()=>binding.service.listAutomaticWrites({packId}).then(setPage);
    React.useEffect(()=>{let active=true;binding.service.listAutomaticWrites({packId}).then(value=>{if(active)setPage(value);},e=>{if(active)setError(errorText(e));});return()=>{active=false;};},[binding,packId]);
    const write=async(method,entry)=>{setBusy(true);setError('');try{await binding.service[method]({packId,expectedRevision:page.revision,writeId:entry.writeId});await load();onChanged?.();}catch(e){setError(e.code==='AUTOMATIC_WRITE_CHANGED'?(globalThis.__dshTavernT?.("assetPackUi.40c6b0ed") ?? "这些内容后来已被修改，不能自动撤销。"):errorText(e));}finally{setBusy(false);setUndo(null);}};
    const entries=(page?.entries||[]).filter(entry=>!figureId||entry.changes.some(change=>change.ref.figureId===figureId));
    return h(React.Fragment,null,h(Modal,{title:(globalThis.__dshTavernT?.("assetPackUi.217fd721") ?? "自动变更"),onClose,busy},
      h('p',{className:'ap-notice'},(globalThis.__dshTavernT?.("assetPackUi.2fa714ba") ?? "撤销只影响素材，不改变聊天、历史演出或素材包绑定。")),
      !page?h(Loading):entries.length?entries.map(entry=>h('section',{key:entry.writeId,className:'ap-section'},
        h('h3',null,(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.161291b8", { p0: entry.source.turn }) : ('正文说话人 · 第 '+entry.source.turn+' 轮'))),
        h('p',null,new Date(entry.at).toLocaleString()+' · '+({pending:(globalThis.__dshTavernT?.("assetPackUi.28cc118f") ?? "待审阅"),reviewed:(globalThis.__dshTavernT?.("assetPackUi.334a5969") ?? "已阅"),undone:(globalThis.__dshTavernT?.("common.61063ba8") ?? "已撤销")}[entry.status])),
        entry.changes.map(change=>h('div',{key:change.ref.figureId},h('strong',null,change.after.name||(globalThis.__dshTavernT?.("common.b755b683") ?? "人物")),
          h('p',null,change.before===null?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.4e50a7aa", { p0: change.after.name }) : ('新增人物：'+change.after.name+'；声音未配置。')):Object.keys({...change.before,...change.after}).map(key=>key+': '+JSON.stringify(change.before[key]??null)+' → '+JSON.stringify(change.after[key]??null)).join('；')))),
        entry.status==='pending'&&h(Button,{disabled:busy,onClick:()=>write('reviewAutomaticWrite',entry)},(globalThis.__dshTavernT?.("assetPackUi.b7566eaa") ?? "标为已阅")),
        entry.status!=='undone'&&h(Button,{disabled:busy,onClick:()=>setUndo(entry)},(globalThis.__dshTavernT?.("assetPackUi.22b45719") ?? "撤销…")))):h(EmptyState,{text:(globalThis.__dshTavernT?.("assetPackUi.b0ebfe06") ?? "没有可审阅的本地变更记录")}),
      page?.nextCursor!==null&&page?.nextCursor!==undefined&&h(Button,{disabled:busy,onClick:async()=>{setBusy(true);try{const next=await binding.service.listAutomaticWrites({packId,cursor:page.nextCursor});setPage({...next,entries:[...page.entries,...next.entries]});}catch(e){setError(errorText(e));}finally{setBusy(false);}}},(globalThis.__dshTavernT?.("common.9b0c6c78") ?? "更多")),
      h(ErrorBox,{error})),
      undo&&h(ConfirmDialog,{title:(globalThis.__dshTavernT?.("assetPackUi.3b364b30") ?? "撤销自动变更"),body:(globalThis.__dshTavernT?.("assetPackUi.c17248fb") ?? "只撤销这次自动写入；后续手动修改会被保留，遇到冲突不会删除人物。"),confirmLabel:(globalThis.__dshTavernT?.("common.9fcefd8d") ?? "撤销"),danger:true,onClose:()=>setUndo(null),onConfirm:()=>write('undoAutomaticWrite',undo)}));
  }
  // `menu(close)`: the row's right click / long press menu (useContextMenu; the 素材库 list: 打开 · 导出 · 复制 · 删除…).
  // Installed packs named outside the library (更新人物卡, card-update-dialog.js): the 舞台设置 row look — name, then what the
  // pack holds (PackPreviews), no state tag. packs [{packId,title}]; a pack's previews show once the rows are read.
  function PackPreviewList({binding,packs}) {
    const state=useLoad(binding,()=>loadPackRows(binding),[]),byId=new Map((state.value||[]).filter(row=>!row.error).map(row=>[row.manifest.id,row]));
    return h('ul',{className:'ap-pack-list ap-pack-preview-list'},packs.map(({packId,title})=>h('li',{key:packId,className:'ap-pack-row'},
      h('span',{className:'ap-pack-title'},h('span',{className:'ap-pack-name',title},title),byId.has(packId)&&h(PackPreviews,{binding,pack:byId.get(packId)})))));
  }
  function PackRow({id,pack,scope,kind,onOpen,control,badge,lead,aside,tail,previews,menu=null}) {
    const rowMenu=useContextMenu({label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b2800f5b", { p0: pack?.manifest.name||'' }) : ((pack?.manifest.name||'')+' 操作')),content:pack?menu:null});
    // identify an uninstalled binding instead of hiding its identity behind a generic warning.
    // UI standard R2: never the raw id as a name — an unknown, uninstalled pack reads 「未知素材包」, its id only in the tooltip.
    const name=pack?.manifest.name||scope.ctx?.writer?.pack?.(id)?.manifest?.name||(globalThis.__dshTavernT?.("assetPackUi.dc5a81d8") ?? "未知素材包"),users=previews?[]:scope.users(id),compact=control==='static';
    const faces=users.filter(a=>{const info=stageFigure(scope.ctx,a);return !!info.figure&&figureHasFace(info.pack,info.figure);}).slice(0,PACK_FACES_MAX);
    const open=()=>onOpen(id,kind||undefined);
    return h('li',{className:'ap-pack-row'+(pack?' is-openable':' is-missing')+(compact?' is-compact':''),'data-state':scope.stateOf(id),onClick:pack?packRowClick(open):undefined,...rowMenu.target},
      rowMenu.layer,lead||null,
      h('span',{className:'ap-pack-title'},
        pack?h('button',{type:'button',className:'ap-pack-name','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.bb6cc13a", { p0: name }) : ('打开 '+name)),title:name,'aria-keyshortcuts':rowMenu.trigger['aria-keyshortcuts'],onClick:e=>{e?.stopPropagation?.();open();}},name):h('span',{className:'ap-pack-name is-missing',title:name==='未知素材包'?id:name},h(Glyph,{name:'warning'}),name),
        pack?.diagnostics?.length>0&&h('span',{className:'ap-hint-mark',role:'status',title:(globalThis.__dshTavernT?.("assetPackUi.13e9d0e8") ?? "有模组不可用；其它素材不受影响")},h(Glyph,{name:'warning'})),
        pack?.automatic&&h('span',{className:'ap-state-tag is-auto','aria-label':(globalThis.__dshTavernT?.("assetPackUi.c74a3d8e") ?? "自动素材包")},(globalThis.__dshTavernT?.("common.4afad877") ?? "自动")),
        badge||null,
        previews&&pack&&h(PackPreviews,{binding:scope.ctx?.binding,pack,detail:scope.ctx?.writer?.pack?.(id)}),
        users.length>0&&h('span',{className:'ap-pack-users','data-count':faces.length,title:userNames(scope.ctx,users)},faces.map(a=>h(StageAvatar,{key:a,ctx:scope.ctx,alias:a,className:'ap-avatar is-mini'})),h('span',{className:'ap-pack-user-names'},userNames(scope.ctx,users)))),
      aside||null,
      pack?h(PackStateTag,{scope,id,name}):h(React.Fragment,null,
        h('span',{className:'ap-state-tag'},(globalThis.__dshTavernT?.("common.6f7dc945") ?? "未安装")),
        h(Button,{className:'ap-manage',disabled:!!scope.pending[id],'aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.40a0d2d4", { p0: name }) : ('移除 '+name)),onClick:()=>scope.set(id,'off')},(globalThis.__dshTavernT?.("common.2f752c00") ?? "移除"))),
      tail||null);
  }
  // Kind filter: 全部 + the kinds present in the listed packs. It filters the list and picks what 「按数量」 counts.
  // one compact menu button on the search row instead of a full line of
  // chips (used rarely). The button is the filter icon, plus the chosen kind's short name when it is not 全部.
  function PackKindFilter({packs,kind,setKind}) {
    const present=KIND_ORDER.filter(k=>k===kind||packs.some(p=>packCount(p,k)>0)),name=kind?kinds[kind]:(globalThis.__dshTavernT?.("common.778fc8f9") ?? "全部");
    return h(Popover,{label:(globalThis.__dshTavernT?.("assetPackUi.4eff65c5") ?? "按种类筛选"),className:'ap-kind-anchor',trigger:({toggle,open})=>h('button',{type:'button',className:'ap-kind-menu','data-on':kind||undefined,'aria-haspopup':'menu','aria-expanded':open,'aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.04076f74", { p0: name }) : ('按种类筛选：'+name)),title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.04076f74", { p0: name }) : ('按种类筛选：'+name)),onClick:toggle},
        h(Glyph,{name:'filter'}),kind&&h('span',null,KIND_TAB_LABELS[kind]||kinds[kind])),
      content:close=>['',...present].map(value=>h('button',{key:value||'all',type:'button',role:'menuitemradio','aria-checked':kind===value,className:'ap-menu-item ap-kind-option',onClick:()=>{close();if(kind!==value)setKind(value);}},
        value?h(KindIcon,{kind:value}):h(Glyph,{name:'filter'}),h('span',null,value?kinds[value]:(globalThis.__dshTavernT?.("common.778fc8f9") ?? "全部")),kind===value&&h('span',{className:'ap-state-check'},h(Glyph,{name:'check'}))))});
  }
  const packFilter=(byId,query,kind)=>id=>{const p=byId.get(id),q=query.trim().toLowerCase();return p?(!kind||packCount(p,kind)>0)&&(!q||p.manifest.name.toLowerCase().includes(q)):!kind&&!q;};
  // one flat list, no group heads. Whatever the sort, 全局 comes first,
  // then 本卡 (only with a card), then 关闭; the chosen sort orders each band. `rank` is frozen per load by the caller
  // so a row never jumps while its state changes. Sort: 名称 (default), 数量 (items of the selected kind), 时间 (latest commit),
  // 来源 (ordinary packs, then automatic packs; names inside each group).
  const PACK_SORTS=[['name',(globalThis.__dshTavernT?.("common.1be7ae4f") ?? "名称")],['count',(globalThis.__dshTavernT?.("common.b9ae8931") ?? "数量")],['time',(globalThis.__dshTavernT?.("assetPackUi.89b4aa63") ?? "时间")],['source',(globalThis.__dshTavernT?.("common.c63f79e6") ?? "来源")]],PACK_SORT_KEY='dsh-tavern:pack-sort';
  function usePackSort() {
    const read=()=>{try{const v=localStorage.getItem(PACK_SORT_KEY);return PACK_SORTS.some(([k])=>k===v)?v:'name';}catch(_){return 'name';}};
    const [sort,setSort]=React.useState(read);
    return [sort,value=>{try{localStorage.setItem(PACK_SORT_KEY,value);}catch(_){}setSort(value);}];
  }
  const packCollator=typeof Intl!=='undefined'?new Intl.Collator('zh-Hans-CN',{numeric:true}):null;
  function orderPacks(ids,{byId,rank,sort,kind}) {
    const name=id=>byId.get(id)?.manifest.name||'',count=id=>{const p=byId.get(id);return p?packCount(p,kind):-1;};
    const byName=(a,b)=>packCollator?packCollator.compare(name(a),name(b)):name(a).localeCompare(name(b));
    // commit time, newest first within each fixed state band; name breaks ties.
    const automatic=id=>byId.get(id)?.automatic?1:0;
    return [...ids].sort((a,b)=>(rank(a)-rank(b))||(sort==='time'?byId.get(b).updatedAt-byId.get(a).updatedAt:sort==='count'?count(b)-count(a):sort==='source'?automatic(a)-automatic(b):0)||byName(a,b));
  }
  // `empty`: the caller's ListEmpty (it knows the search / kind filter and how to clear them).
  function PackList({ids,render,label=(globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包"),empty}) {
    if(!ids.length)return empty;
    return h('ul',{className:'ap-pack-list','aria-label':label},ids.map(render));
  }
  // `sorts` [[value, text]…], the first one the default (the 世界书库 passes its own two).
  // `onReverse` (optional) gives the sort a direction, as 人物卡库: the current order shows 正序 / 倒序 and picking it
  // again turns it round (the menu stays open); the icon turns with it.
  function SortMenu({sort,onSort,sorts=PACK_SORTS,reversed=false,onReverse}) {
    const current=sorts.find(([k])=>k===sort)?.[1]||sorts[0][1];
    const direction=onReverse?(reversed?(globalThis.__dshTavernT?.("cardOrganization.sortReverse") ?? "倒序"):(globalThis.__dshTavernT?.("cardOrganization.sortForward") ?? "正序")):'';
    const withDirection=text=>direction?text+'，'+direction:text;
    return h(Popover,{label:(globalThis.__dshTavernT?.("common.dc35af8d") ?? "排序"),className:'ap-sort-anchor',trigger:({toggle,open})=>h(IconButton,{icon:onReverse&&reversed?'sortReverse':'sort',label:withDirection(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.c4368cea", { p0: current }) : ('排序：'+current)),'aria-expanded':open,'data-on':sort!==sorts[0][0]||(onReverse&&reversed)||undefined,onClick:toggle}),
      // With onReverse the direction is its own row on top (正序 | 倒序); picking the current key again still turns it round. Both keep the menu open.
      content:close=>h(React.Fragment,null,
        onReverse?h(Segmented,{className:'ap-sort-way',label:(globalThis.__dshTavernT?.("common.dc35af8d") ?? "排序"),value:reversed?'reverse':'forward',onChange:way=>onReverse(way==='reverse'),
          options:[['forward',h(React.Fragment,null,h(Glyph,{name:'sort'}),(globalThis.__dshTavernT?.("cardOrganization.sortForward") ?? "正序"))],['reverse',h(React.Fragment,null,h(Glyph,{name:'sortReverse'}),(globalThis.__dshTavernT?.("cardOrganization.sortReverse") ?? "倒序"))]]}):null,
        onReverse?h('div',{className:'ap-menu-sep',role:'separator'}):null,
        sorts.map(([value,text])=>{
          const on=sort===value,name=(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.4ddcaa93", { p0: text }) : ('按'+text));
          return h('button',{key:value,type:'button',role:'menuitemradio','aria-checked':on,'aria-label':on?withDirection(name):undefined,className:'ap-menu-item',onClick:()=>{if(on&&onReverse){onReverse(!reversed);return;}close();if(!on)onSort(value);}},h('span',null,name),
            on&&h('span',{className:'ap-state-check'},h(Glyph,{name:'check'})));
        }))});
  }  // The kind filter and the sort icon, placed on the search row (no line of their own).
  function KindSortTools({packs,kind,setKind,sort,onSort}) {
    return h(React.Fragment,null,h(PackKindFilter,{packs,kind,setKind}),h(SortMenu,{sort,onSort}));
  }
  function PackSearchBox({value,onChange,label,placeholder,className='',onKeyDown}) {
    if (typeof tavernModernUi !== 'undefined' && tavernModernUi?.workbenches?.AssetPackPrimitives?.PackSearchBoxUi) {
      return h(tavernModernUi.workbenches.AssetPackPrimitives.PackSearchBoxUi, { value, onChange, label, placeholder, className, onKeyDown });
    }
    return h(SearchBox,{className:('ap-search '+className).trim(),icon:h(Glyph,{name:'search'}),label,placeholder:placeholder||label,value,onChange,onKeyDown});
  }
  // New pack: an inline row in edit state, right under the toolbar. Enter creates; Escape / ✕ cancels.
  function NewPackRow({onCreate,onCancel,busy}) {
    // InlineAdd, opened by the toolbar's ＋.
    const [name,setName]=React.useState('');
    const ok=()=>{if(name.trim()&&!busy)onCreate(name.trim());};
    return h(InlineAdd,{open:true,className:'ap-pack-row is-new',inputClassName:'ap-new-input',label:(globalThis.__dshTavernT?.("assetPackUi.46a8f1c1") ?? "新素材包名称"),placeholder:(globalThis.__dshTavernT?.("assetPackUi.9db52707") ?? "素材包名称"),value:name,onChange:setName,busy,onConfirm:ok,onCancel},
      h(Button,{className:'ap-solid-pill',disabled:busy||!name.trim(),onClick:ok},(globalThis.__dshTavernT?.("assetPackUi.fcbd0932") ?? "创建")),
      h(IconButton,{icon:'close',label:(globalThis.__dshTavernT?.("assetPackUi.e41a04b8") ?? "取消新建"),onClick:onCancel}));
  }
  // 素材库 tab: one toolbar (search · kind filter · sort · 获取素材包 · plus), one flat list, the shared modal.
  // the kind chips are a menu button beside search, so the list starts one
  // line higher. the ⤒ 导入素材包 (link / ZIP) and 📖 浏览素材目录 icons
  // are one ⤓ 「获取素材包」 dialog (PackGetSheet: link · ZIP · the catalogue list, one compact view); ＋ stays 新建素材包.
  // with a chat open the library reads that card's bindings (card scope: 本卡 / 全局 / 关闭,
  // the same writer as 舞台设置). no group heads; 全局 → 本卡 → 关闭 bands,
  // each ordered by the chosen sort, in every kind tab.
  function Home({binding,open,onOpen,sessionId,cardPath,cardStamp,filter,nav}) {
    const state=useLoad(binding,async()=>{await binding.loadSettings?.();return loadPackRows(binding);},[]),[query,setQuery]=React.useState(''),[kind,setKind]=React.useState(''),[draft,setDraft]=React.useState(false),[sort,setSort]=usePackSort(),[getting,setGetting]=React.useState(false),[picking,setPicking]=React.useState(null);
    React.useEffect(()=>{if(filter)setKind(filter.kind||'');},[filter]);
    const list=state.value||[],packs=list.filter(p=>!p.error),broken=list.filter(p=>p.error);
    const cardState=useLoad(binding,async()=>{
      if(!cardPath||!binding.rpc)return null;
      const card=await binding.rpc('getCardAssetBindings',{path:cardPath,metadataOnly:true}).catch(error=>{if(error?.code==='NOT_FOUND')return null;throw error;});
      return card?{card,packs:[]}:null;
    },[cardPath,cardStamp]);
    const writer=useStageWriter(binding,cardPath,cardState,sessionId),ext=cardPath&&cardState.value?writer.extension:null;
    // bindings are the card's own data, whether or not its stage is on: a card without stage settings reads as no bindings.
    const cardCtx=cardPath&&cardState.value?{binding,ext:ext||{schemaVersion:1,assetBindings:{boundPackIds:[]}},fresh:!ext,writer,packs,path:cardPath,sessionId}:null;
    const scope=usePackScope({binding,ctx:cardCtx,packs}),actions=usePackActions(binding,{onChanged:()=>state.reload()});
    // download tray · 可更新 chips · the sheets above 获取素材包 (null without the capability).
    const catalogue=useCatalogue(binding,{packs,reload:()=>state.reload(),openPack:packId=>onOpen({packId})});
    React.useEffect(()=>binding.service.subscribe?.(()=>{state.reload();cardState.reload();}),[binding,cardPath,cardStamp]);
    // Bands are fixed per load (packs and the card's bindings), so a row never jumps while its state changes.
    const bound=cardCtx?cardCtx.ext.assetBindings.boundPackIds:null;
    const frozen=React.useRef({value:null,card:null,global:null,bound:null});
    // Without a card there is no middle band (v3.1 r2: no 「按卡使用」): 全局, then 关闭.
    if(frozen.current.value!==state.value||frozen.current.card!==cardState.value){const global=new Set(binding.globalEnabledPackIds||[]);
      frozen.current={value:state.value,card:cardState.value,global,bound:new Set(cardCtx?(bound||[]).filter(id=>!global.has(id)):[])};}
    const ids=packs.map(p=>p.manifest.id),byId=new Map(packs.map(p=>[p.manifest.id,p])),pass=packFilter(byId,query,kind),on=frozen.current.global,mine=frozen.current.bound;
    const rank=id=>on.has(id)?0:mine.has(id)?1:2;
    async function create(name){const r=await state.task(()=>binding.service.createPack({name,expectedRevision:null}));if(!r)return;setDraft(false);await state.reload();onOpen({packId:r.snapshot.manifest.id});}
    // each row shows its size and a quiet 导出 icon (that pack alone, the same
    // exportPack as the pack's ⋯ menu) left of its state tag. The header's 导出 icon enters selection mode like 舞台设置's
    // 「导出」: a house-style check before each title (none checked), the header's icons become 「已选 N」 · 取消 · 导出, and
    // confirming downloads the checked packs as one file (actions.exportPacks), then leaves the mode. Esc leaves it too.
    const canBatch=(binding.service.capabilities||[]).includes('pack-set')&&packs.length>0,busy=actions.work.busy;
    const chosen=picking?orderPacks(ids,{byId,rank,sort,kind}).filter(id=>picking.has(id)).map(id=>byId.get(id)):[];
    const flip=id=>setPicking(current=>{const next=new Set(current);if(next.has(id))next.delete(id);else next.add(id);return next;});
    const exportChosen=async()=>{if(chosen.length&&await actions.exportPacks(chosen))setPicking(null);};
    const home=React.useRef(null),wasPicking=React.useRef(false);
    React.useEffect(()=>{if(wasPicking.current!==!!picking)home.current?.querySelector?.(picking?'.ap-lib-cancel':'.ap-lib-batch')?.focus?.({preventScroll:true});wasPicking.current=!!picking;},[!!picking]);
    const lead=(id,pack)=>picking&&h('button',{type:'button',role:'checkbox',className:'ap-pack-check','aria-checked':picking.has(id),'aria-label':pack.manifest.name,disabled:busy,onClick:()=>flip(id)},
      h('span',{className:'ap-check-mark','aria-hidden':true},picking.has(id)&&h(Glyph,{name:'check'})));
    const aside=(id,pack)=>{const size=stageBytesText(stagePackBytes(pack));
      return h('span',{className:'ap-lib-aside'},size&&h('span',{className:'ap-lib-size'},size),
        picking?h('span',{className:'ap-lib-export is-gap','aria-hidden':true}):h(Button,{className:'ap-icon-button ap-lib-export',title:(globalThis.__dshTavernT?.("common.18889679") ?? "导出"),'aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.1964edaa", { p0: pack.manifest.name }) : ('导出 '+pack.manifest.name)),'aria-busy':actions.exportingId===id||undefined,disabled:busy,onClick:()=>actions.exportPack(pack)},actions.exportingId===id?h(Spinner):h(Glyph,{name:'share'})));};
    const tools=picking?h(React.Fragment,null,
        h('span',{className:'ap-select-count ap-lib-picked',role:'status'},(globalThis.__dshTavernT?.("common.17f3287f") ?? "已选 "),h('b',null,chosen.length)),
        h(Button,{className:'ap-manage ap-lib-cancel',disabled:busy,onClick:()=>setPicking(null)},(globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),
        h(Button,{className:'ap-manage is-done ap-lib-confirm',disabled:busy||!chosen.length,onClick:exportChosen},busy?(globalThis.__dshTavernT?.("assetPackUi.5e0aa0b1") ?? "正在导出…"):(globalThis.__dshTavernT?.("common.18889679") ?? "导出"))):
      h(React.Fragment,null,
        canBatch&&h(IconButton,{icon:'share',label:(globalThis.__dshTavernT?.("common.18889679") ?? "导出"),className:'ap-icon-button ap-lib-batch',disabled:busy,onClick:()=>setPicking(new Set())}),
        h(IconButton,{icon:'download',label:(globalThis.__dshTavernT?.("common.97e2f781") ?? "获取素材包"),'aria-haspopup':'dialog',disabled:state.busy,onClick:()=>setGetting(true)}),
        h(IconButton,{icon:'plus',label:(globalThis.__dshTavernT?.("assetPackUi.1abb68a3") ?? "新建素材包"),disabled:draft,onClick:()=>setDraft(true)}));
    return h('div',{ref:home,className:'ap-home'+(picking?' is-picking':''),onKeyDown:e=>{if(picking&&e.key==='Escape'&&!e.defaultPrevented&&!busy){e.preventDefault();setPicking(null);}}},
      h('div',{className:'ap-pack-toolbar'},
        h(PackSearchBox,{label:(globalThis.__dshTavernT?.("assetPackUi.ea7fa6ac") ?? "搜索素材包"),placeholder:(globalThis.__dshTavernT?.("common.f0409080") ?? "搜索"),value:query,onChange:setQuery}),
        packs.length>0&&h(KindSortTools,{packs,kind,setKind,sort,onSort:setSort}),
        tools),
      h(ErrorBox,{error:state.error,reload:state.reload}),actions.status,h(ErrorBox,{error:actions.work.error}),h(ErrorBox,{error:scope.error}),
      catalogue.tray,
      draft&&h(NewPackRow,{busy:state.busy,onCreate:create,onCancel:()=>setDraft(false)}),
      !state.value?(!state.error&&h(Loading,{count:8})):!list.length?h(EmptyState,{noun:(globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包")}):h(React.Fragment,null,
        h(PackList,{ids:orderPacks(ids.filter(pass),{byId,rank,sort,kind}),empty:h(EmptyState,{noun:(globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包"),query,filter:kind&&kinds[kind],
          text:!query.trim()&&kind?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.d0cc86a8", { p0: kinds[kind] }) : ('没有含「'+kinds[kind]+'」的素材包')):undefined,onClear:()=>{setQuery('');setKind('');}}),
          render:id=>{const pack=byId.get(id);return h(PackRow,{key:id,id,pack,scope,kind,badge:catalogue.badge(id),lead:lead(id,pack),aside:aside(id,pack),onOpen:(packId,k)=>onOpen({packId,kind:k}),
            menu:!picking&&pack&&(close=>{const run=fn=>()=>{close();fn();};return h(React.Fragment,null,
              h(MenuItem,{onClick:run(()=>onOpen({packId:id,kind:kind||undefined}))},(globalThis.__dshTavernT?.("common.65fc81e1") ?? "打开")),
              h(MenuItem,{disabled:busy,onClick:run(()=>actions.exportPack(pack))},actions.exportingId===id?(globalThis.__dshTavernT?.("assetPackUi.5e0aa0b1") ?? "正在导出…"):(globalThis.__dshTavernT?.("common.18889679") ?? "导出")),
              h(MenuItem,{disabled:busy,onClick:run(()=>actions.copyPack(pack))},(globalThis.__dshTavernT?.("common.4edd1d00") ?? "复制")),
              h('div',{className:'ap-menu-sep',role:'separator'}),
              h(MenuItem,{danger:true,disabled:busy,onClick:run(()=>actions.askRemove(pack))},(globalThis.__dshTavernT?.("common.fd45f58a") ?? "删除…")));})});}}),
        broken.length>0&&h('ul',{className:'ap-pack-list is-broken'},broken.map(p=>h('li',{key:p.packId,className:'ap-pack-row is-broken'},h('span',{className:'ap-pack-name is-missing'},h(Glyph,{name:'warning'}),(globalThis.__dshTavernT?.("assetPackUi.7e1eb819") ?? "无法读取的素材包")),h(ErrorBox,{error:errorText(p.error),reload:state.reload}))))),
      actions.dialogs,
      getting&&h(PackGetSheet,{binding,packs,catalogueReady:catalogue.ready,onClose:()=>setGetting(false),onSources:catalogue.openSources,onInstalled:catalogue.installed,
        onPreview:preview=>{setGetting(false);actions.setPreview(preview);}}),
      catalogue.layer,
      open&&h(PackModal,{key:open.packId+':'+(open.at||''),binding,packId:open.packId,initial:open,scope,packs,ctx:null,nav,onPacksChanged:()=>state.reload(),onOpenPack:(id,k,item)=>onOpen({packId:id,kind:k,figureId:item}),onClose:changed=>{onOpen(null);if(changed)state.reload();}}));
  }
  // ---------- The shared pack modal (素材库 and 舞台设置; editable everywhere) ----------
  function useNarrow() {
    const query='(max-width: 720px)',has=typeof matchMedia==='function';
    const [narrow,setNarrow]=React.useState(()=>has&&matchMedia(query).matches);
    React.useEffect(()=>{if(!has)return;const list=matchMedia(query),fn=()=>setNarrow(list.matches);list.addEventListener?.('change',fn);return()=>list.removeEventListener?.('change',fn);},[]);
    return narrow;
  }
  // 「复制到…」 / upload target: 新建素材包 first (inline name), then the other packs (search above 8).
  function PackTargetMenu({packs,exclude,onPick,close,createLabel=(globalThis.__dshTavernT?.("common.f29e13e9") ?? "创建并复制")}) {
    const [creating,setCreating]=React.useState(false),[name,setName]=React.useState(''),[query,setQuery]=React.useState('');
    const q=query.trim().toLowerCase(),list=packs.filter(p=>p?.manifest&&p.manifest.id!==exclude&&(!q||p.manifest.name.toLowerCase().includes(q)));
    const make=()=>{if(!name.trim())return;close();onPick({name:name.trim()});};
    return h('div',{className:'ap-target-menu'},
      h(InlineAdd,{open:creating,onOpen:()=>setCreating(true),onCancel:()=>{setCreating(false);setName('');},className:'ap-target-new',inputClassName:'ap-new-input',label:(globalThis.__dshTavernT?.("assetPackUi.46a8f1c1") ?? "新素材包名称"),placeholder:(globalThis.__dshTavernT?.("assetPackUi.9db52707") ?? "素材包名称"),value:name,onChange:setName,onConfirm:make,
          tile:h('button',{type:'button',role:'menuitem',className:'ap-menu-item is-create'},h('span',{className:'ap-target-plus'},h(Glyph,{name:'plus'})),(globalThis.__dshTavernT?.("assetPackUi.1abb68a3") ?? "新建素材包"))},
        h(Button,{className:'ap-solid-pill',disabled:!name.trim(),onClick:make},createLabel)),
      packs.length>8&&h(PackSearchBox,{label:(globalThis.__dshTavernT?.("assetPackUi.ea7fa6ac") ?? "搜索素材包"),value:query,onChange:setQuery,className:'is-compact'}),
      list.length>0&&h('div',{className:'ap-target-list'},list.map(p=>h('button',{key:p.manifest.id,type:'button',role:'menuitem',className:'ap-menu-item',onClick:()=>{close();onPick({packId:p.manifest.id,name:p.manifest.name});}},p.manifest.name))));
  }
  // 复制到… / 移动到… open the same pack list; 移动 then asks once (MoveConfirm).
  function EntryActionsMenu({packs,packId,busy,close,onCopy,onMove,remove,changeEnabled}) {
    const [picking,setPicking]=React.useState(null);
    if(picking)return h(PackTargetMenu,{packs,exclude:packId,close,onPick:picking==='move'?onMove:onCopy,createLabel:picking==='move'?(globalThis.__dshTavernT?.("common.a661ea9e") ?? "创建并移动"):(globalThis.__dshTavernT?.("common.f29e13e9") ?? "创建并复制")});
    return h(React.Fragment,null,
      changeEnabled&&[true,false].map(enabled=>h(MenuItem,{key:String(enabled),disabled:busy,onClick:()=>{close();changeEnabled(enabled);}},enabled?(globalThis.__dshTavernT?.("common.256783b7") ?? "开启"):(globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"))),
      onCopy&&h(MenuItem,{disabled:busy,onClick:()=>setPicking('copy')},(globalThis.__dshTavernT?.("common.33771a2d") ?? "复制到…")),
      onMove&&h(MenuItem,{disabled:busy,onClick:()=>setPicking('move')},(globalThis.__dshTavernT?.("common.60f0d6d5") ?? "移动到…")),
      remove(close));
  }
  // 移动到… asks once: what goes where, and — for the cards that use the source pack but not the target — whether to bind
  // the target to them too (checked by default; unchecked, those cards and their saves no longer find the moved items).
  function MoveConfirm({move,onClose}) {
    const [bind,setBind]=React.useState(true);
    const names=move.cards.map(card=>'「'+(card.name||card.path)+'」').join('、');
    return h(ConfirmDialog,{title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.a785adaa", { p0: move.target.name }) : ('移动到「'+move.target.name+'」')),confirmLabel:(globalThis.__dshTavernT?.("common.591f3aa5") ?? "移动"),onClose,
      body:(move.count>1?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.44cc3708", { p0: move.count }) : ('这 '+move.count+' 项')):'「'+move.label+'」')+(globalThis.__dshTavernT?.("assetPackUi.16550e4c") ?? "会从「")+move.source+(globalThis.__dshTavernT?.("assetPackUi.baa59852") ?? "」搬到「")+move.target.name+(globalThis.__dshTavernT?.("assetPackUi.a9418cd0") ?? "」，原包里不再有")+(move.count>1?(globalThis.__dshTavernT?.("assetPackUi.ba1dbc41") ?? "它们"):(globalThis.__dshTavernT?.("assetPackUi.1969106a") ?? "它"))+(globalThis.__dshTavernT?.("assetPackUi.8a64fa27") ?? "。旧存档照常显示。"),
      onConfirm:()=>{move.run(move.cards.length&&bind?move.cards:[]);}},
      move.cards.length>0&&h('div',{className:'ap-move-bind'},
        h('p',null,(move.cards.length>1?(globalThis.__dshTavernT?.("assetPackUi.637499d1") ?? "这些卡"):(globalThis.__dshTavernT?.("assetPackUi.fa484982") ?? "这张卡"))+(globalThis.__dshTavernT?.("assetPackUi.aa877d2b") ?? "用着原包，但还没绑「")+move.target.name+'」：'),
        h('button',{type:'button',role:'checkbox','aria-checked':bind,className:'ap-check-row',onClick:()=>setBind(v=>!v)},
          h('span',{className:'ap-check-mark','aria-hidden':true},bind&&h(Glyph,{name:'check'})),h('span',null,(globalThis.__dshTavernT?.("assetPackUi.254ded91") ?? "同时把「")+move.target.name+(globalThis.__dshTavernT?.("assetPackUi.0f49b878") ?? "」绑到")+names+(move.cards.length>1?(globalThis.__dshTavernT?.("assetPackUi.3a151ea9") ?? " 这些卡上"):(globalThis.__dshTavernT?.("assetPackUi.4eac3a7a") ?? " 卡上"))))));
  }
  // Every still-image picker: explicit extensions, so the system file dialog lists them all; prepareImage decodes any of
  // them and re-encodes what the pack does not store (PNG / WebP) — a GIF becomes its first frame.
  const IMAGE_ACCEPT='.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif';
  // Audio: exactly the formats prepareAudio reads (audio/* would also list .aac / .wma, which it refuses).
  const AUDIO_ACCEPT='.mp3,.ogg,.wav,.m4a,.flac';
  // 新建条目: creating an entry is only creating it — a blank entry of the chosen kind with a default
  // name; its picture / audio / text, generation and model import are actions on its own page. The kinds a player can
  // create here, in KIND_ORDER, and their default names (a second one gets 「 2」, see newEntryName).
  const NEW_NAMES={figures:(globalThis.__dshTavernT?.("common.4b87d58c") ?? "新人物"),backgrounds:(globalThis.__dshTavernT?.("assetPackUi.10d62340") ?? "新背景"),cg:(globalThis.__dshTavernT?.("assetPackUi.bf528526") ?? "新 CG"),props:(globalThis.__dshTavernT?.("assetPackUi.97944b90") ?? "新物品"),music:(globalThis.__dshTavernT?.("assetPackUi.92016bde") ?? "新音乐"),sfx:(globalThis.__dshTavernT?.("assetPackUi.c80e1856") ?? "新音效"),ambience:(globalThis.__dshTavernT?.("assetPackUi.4b21299e") ?? "新环境音"),directions:(globalThis.__dshTavernT?.("assetPackUi.8c3c827a") ?? "新演出风格")};
  const NEW_KINDS=KIND_ORDER.filter(k=>NEW_NAMES[k]);
  const newKindLabel=k=>(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.5b4254ab", { p0: /^[A-Za-z]/.test(kinds[k])?' ':'', p1: kinds[k] }) : ('新建'+(/^[A-Za-z]/.test(kinds[k])?' ':'')+kinds[k]));
  // A dropped file becomes an entry of the open tab's kind when that kind takes the file, else 背景 (pictures) / 音乐 (audio).
  const extOf=name=>(/\.([^.]+)$/.exec(String(name||''))?.[1]||'').toLowerCase();
  const dropKind=(file,current)=>{const ext='.'+extOf(file.name);
    if(IMAGE_ACCEPT.split(',').includes(ext))return ['backgrounds','cg','props','figures'].includes(current)?current:'backgrounds';
    if(AUDIO_ACCEPT.split(',').includes(ext))return AUDIO_KINDS.includes(current)?current:'music';
    return null;};
  // An empty pack: the same kinds as big buttons in the middle of the window (one per kind).
  function NewEntryChoices({onPick,disabled}) {
    return h('div',{className:'ap-new-kinds',role:'group','aria-label':(globalThis.__dshTavernT?.("assetPackUi.69dff110") ?? "新建条目")},
      h('p',{className:'ap-new-kinds-title'},(globalThis.__dshTavernT?.("common.0cda8d1c") ?? "新建")),
      h('div',{className:'ap-new-kinds-grid'},NEW_KINDS.map(k=>h('button',{key:k,type:'button',className:'ap-new-kind','data-kind':k,'aria-label':newKindLabel(k),disabled,onClick:()=>onPick(k)},
        h(KindIcon,{kind:k}),h('span',null,kinds[k])))));
  }
  const AUDIO_MIME={mp3:'audio/mpeg',ogg:'audio/ogg',wav:'audio/wav',m4a:'audio/mp4',flac:'audio/flac'};
  // Same signatures the pack service checks (media.js audioKind); the descriptor must match the bytes exactly.
  function audioExt(bytes) {
    if(bytes.length<12)return '';
    const ascii=(from,to)=>String.fromCharCode(...bytes.slice(from,to));
    if(ascii(0,3)==='ID3'||bytes[0]===0xff&&(bytes[1]&0xe0)===0xe0)return 'mp3';
    if(ascii(0,4)==='OggS')return 'ogg';
    if(ascii(0,4)==='fLaC')return 'flac';
    if(ascii(0,4)==='RIFF'&&ascii(8,12)==='WAVE')return 'wav';
    if(ascii(4,8)==='ftyp')return 'm4a';
    return '';
  }
  async function prepareAudio(file, kind) {
    const bytes=new Uint8Array(await file.arrayBuffer()),ext=audioExt(bytes);
    if(!ext)throw new Error((globalThis.__dshTavernT?.("assetPackUi.0f0c516f") ?? "请选择 MP3、OGG、WAV、M4A 或 FLAC 音频"));
    if(bytes.length>96*1024*1024)throw new Error((globalThis.__dshTavernT?.("common.ad07a0a6") ?? "音频过大（上限 96 MiB）"));
    return {bytes,descriptor:{ext,mime:AUDIO_MIME[ext],size:bytes.length},loudness:await measureBrowserAudio(bytes, kind)};
  }
  const fileStem=name=>[...String(name||'').replace(/\.[^.]+$/,'').trim()].slice(0,120).join('')||(globalThis.__dshTavernT?.("common.35563060") ?? "未命名");
  // The default name of a new entry, unique within its kind (新背景, 新背景 2, …).
  const newEntryName=(pack,kind,base=NEW_NAMES[kind])=>{const taken=new Set(packItems(pack,kind).map(a=>a.name));let name=base,n=1;while(taken.has(name))name=base+' '+(++n);return name;};
  let entrySerial=0;
  // An added file starts 关闭 with no words; the player adds words (optional — the name alone is matched) in the opened entry.
  const newFileEntry=(kind,id,name,content)=>({kind,id,name,enabled:false,recall:{mode:'keyword',keywords:[]},directorNote:'',...content});
  const newEntryId=(pack,kind)=>{let id;do{id='u'+Date.now().toString(36)+(entrySerial++).toString(36)+Math.random().toString(36).slice(2,5);}while(pack.manifest.assets.some(a=>a.kind===kind&&a.id===id));return id;};
  // One figure picture (立绘 / 头像) into a pack through its serialized writer `enqueue(job(snapshot) → {snapshot})`: the pack
  // modal's uploads and every generation 采用 (useAssetGen), also the 新人物 page's (asset-pack-setup-ui.js).
  function figureImageImporter({binding,packId,enqueue}) {
    return async(figureId,outfitKey,emotion,file,kind,{expectedPackId,expectedRevision,onImported,customEmotion,imageId,replace,avatarLimit=Infinity}={})=>{
      let image;
      try{
        image=await prepareImage(file,kind,false,avatarLimit);
        if(expectedRevision!==undefined&&image.hasAlpha===false)throw new Error((globalThis.__dshTavernT?.("assetPackUi.81f7d01a") ?? "这张图没有透明底，不能采用。请重画：这个模型以后会先画在纯色底上，再自动抠成透明"));
      }catch(error){
        if(file.size>avatarLimit){
          const reason='原图 '+file.size+' 字节，头像上限 '+avatarLimit/1024**2+' MiB。'+errorText(error,'浏览器无法处理这张图片');
          throw new Error(reason);
        }
        throw error;
      }
      const media=await assetImagePublication.closure(image),svc=binding.service;
      const committed=await enqueue(async c=>{
        if(expectedRevision!==undefined&&(expectedPackId!==packId||c.revision!==expectedRevision))throw Object.assign(new Error((globalThis.__dshTavernT?.("assetPackUi.66d3b3cf") ?? "原素材包或目标已变化，请刷新复核后再采用")),{code:'REVISION_CONFLICT'});
        // A reopened sheet can have committed only some cells. Compare the actual publication, in its exact slot.
        if(kind==='avatar'&&expectedRevision!==undefined){
          const outfit=c.figures[figureId]?.outfits.find(o=>o.key===outfitKey);
          if(imageId&&!outfit?.sprite?.imagePools?.[emotion]?.imageIds.includes(imageId))throw new Error('这张立绘已移除，请刷新后再采用');
          if(outfit?.avatars?.[imageId||outfitImageId(outfit,emotion)]===media.hash)return {snapshot:c};
        }
        return svc.patchPack(await imagePublisher.figure({snapshot:c,figureId,outfitKey,emotion,kind,image,media,customEmotion,imageId,replace,
          auto:(...args)=>figureAutoPatch(binding,...args)}));
      });
      await onImported?.({hash:media.hash,revision:committed.snapshot.revision,fit:image.fit});return image.warnings;
    };
  }
  // initial: {kind?, figureId?, tab?: 'gen' | 'voice' (stage setup wizard: the figure opens on 生图 or its 声音 page)}. scope: the surface's usePackScope (its errors show in the foot; figure-editor r4:
  // no state tag in the header — the pack's 全局 / 本卡 / 关闭 is set in the library list, not inside the pack). ctx: card context or null.
  // onClose(changed): `changed` tells the caller its cached pack snapshots are stale.
  // nav: the host's tab navigation (openTab) — the library's own, or the card context's (舞台设置).
  // The pack window's title: the pack's name as plain text that edits in place (the shared inline edit look); Enter or
  // leaving it saves, Esc reverts. `shown` is what reads while it is not being edited (「素材包」 when the one figure
  // beside it already says the name); editing always starts from the real name.
  function PackTitle({name,shown,onRename}) {
    // `sent` holds the new name while it is being written, so the old one does not flash back in between.
    const [sent,setSent]=React.useState(null);
    React.useEffect(()=>setSent(null),[name]);
    const commit=v=>{const next=v.trim();if(next===name)return;setSent(next);Promise.resolve(onRename(next)).then(done=>{if(!done)setSent(null);});};
    return h('div',{className:'ap-pack-title-edit'},
      h(TitleEdit,{inputClassName:'ap-pack-title-input',label:(globalThis.__dshTavernT?.("assetPackUi.9db52707") ?? "素材包名称"),value:sent??name,text:sent??shown,
        validate:v=>!v.trim()?(globalThis.__dshTavernT?.("common.ca898456") ?? "名称不能为空"):chars(v)>256?(globalThis.__dshTavernT?.("common.a1a47436") ?? "名称最多 256 字"):'',onCommit:commit}));
  }
  function PackModal({binding,packId,initial,scope,packs,ctx,nav=ctx?.nav,onPacksChanged,onOpenPack,onClose}) {
    const state=useLoad(binding,()=>binding.service.getPackSnapshot({packId}),[packId]),pack=state.value,audio=useAudioPreview(binding,packId),narrow=useNarrow(),work=useTask(binding);
    // a list lamp choice is a quiet write of its own — no 正在处理…, only an error in the foot.
    const lampWork=useTask(binding);
    const [kind,setKind]=React.useState(initial?.kind||null),[sel,setSel]=React.useState(initial?.figureId||null),[query,setQuery]=React.useState(''),[filter,setFilter]=React.useState('all'),[detail,setDetail]=React.useState(!!initial?.figureId),[category,setCategory]=React.useState('');
    const [selecting,setSelecting]=React.useState(false),[picked,setPicked]=React.useState(()=>new Set()),[notice,setNotice]=React.useState(null),changed=React.useRef(false);
    // the figure page's tab (编辑 / 生图) stays put while the user walks the figure list.
    const [figureTab,setFigureTab]=React.useState(initial?.tab==='gen'||initial?.tab==='voice'?initial.tab:'edit');
    // the entry just made from a dropped file — its detail opens on the 触发词 field with the hint (cleared by the next pick).
    const [fresh,setFresh]=React.useState(null);
    // the blank entry just made by 新建 — its page opens with the name field focused and selected (once).
    const [naming,setNaming]=React.useState(null);
    React.useEffect(()=>{if(!notice)return;const t=setTimeout(()=>setNotice(null),8000);return()=>clearTimeout(t);},[notice]);
    const latest=React.useRef(null),queue=React.useRef(Promise.resolve());
    const seen=React.useRef(null);if(pack!==seen.current){seen.current=pack;latest.current=pack;}
    // Another surface wrote this pack: reload (own writes already carry the newest revision).
    React.useEffect(()=>binding.service.subscribe?.(event=>{if(event?.packId===packId&&event.revision&&event.revision!==latest.current?.revision)state.reload();}),[binding,packId]);
    // Every write is serialized on the newest revision (quick edits chain instead of conflicting).
    function enqueue(job){
      const run=queue.current.then(async()=>{const result=await job(latest.current);if(result?.status==='removed'){changed.current=true;onClose(true);}else if(result?.snapshot){latest.current=result.snapshot;state.setValue(result.snapshot);changed.current=true;}return result;});
      queue.current=run.catch(()=>{});return run;
    }
    const commit=(k,id,update)=>enqueue(async c=>{
      const attempt=snapshot=>binding.service.patchPack({packId,expectedRevision:snapshot.revision,patch:{assets:snapshot.manifest.assets.map(a=>a.kind===k&&a.id===id?update(a):a)}});
      try{return await attempt(c);}catch(error){if(error?.code!=='REVISION_CONFLICT')throw error;const fresh=await binding.service.getPackSnapshot({packId});latest.current=fresh;return attempt(fresh);}
    });
    // CG drafts publish their full media closure once; conflicts never auto-merge.
    const saveCg=(asset,expectedRevision,fileUpdates,blobs)=>enqueue(c=>binding.service.patchPack({packId,expectedRevision,fileUpdates,
      patch:{assets:c.manifest.assets.map(a=>a.kind==='cg'&&a.id===asset.id?asset:a),blobs:{...c.manifest.blobs,...blobs}}}));
    const commitFigure=(figureId,make)=>enqueue(async c=>{
      const attempt=snapshot=>binding.service.patchFigure({packId,expectedRevision:snapshot.revision,figureId,patch:make(snapshot.figures[figureId])});
      try{return await attempt(c);}catch(error){if(error?.code!=='REVISION_CONFLICT')throw error;const fresh=await binding.service.getPackSnapshot({packId});latest.current=fresh;state.setValue(fresh);return attempt(fresh);}
    });
    const assignFigureVoice=(figureId,choice)=>enqueue(c=>binding.rpc('assignFigureVoice',{packId,expectedRevision:c.revision,figureId,...choice}));
    // the voice page's pack writes (voice, binding, variants, templates, reference blobs) join the same CAS queue.
    const commitVoice=job=>enqueue(job);
    // an existing figure already owns its destination; imports never ask for a target pack again.
    // media identity is computed once for CAS addressing, not an integrity recheck.
    const imageClosure=assetImagePublication.closure;
    const jsonBytes=value=>new TextEncoder().encode(JSON.stringify(value));
    const importFigureImage=figureImageImporter({binding,packId,enqueue});
    // the import sheet's result. The bundle goes in first (the pack
    // service's validation is the one check), then the figure: a new figure with one outfit (createFigure), a new outfit, or
    // the outfit's live2d / spine block (a new rig drops the old one's anatomy / skin / frame: they are in its units; a
    // Spine outfit keeps bottomFade). Model textures are not a colour source. Resolves to the figure id.
    // an outfit has one model — a Live2D import replaces its Spine and vice versa.
    const importModel=({kind,prepared,config,target})=>enqueue(async c=>{
      const svc=binding.service,bundleKey=newResourceKey(kind==='spine'?'spine':'model');
      const figure=target.figureId?c.figures[target.figureId]:null,outfit=figure&&target.outfitKey?figure.outfits.find(o=>o.key===target.outfitKey):null;
      if(target.figureId&&!figure)throw new Error((globalThis.__dshTavernT?.("assetPackUi.b843d5e5") ?? "人物已被删除，请重新载入"));
      if(target.outfitKey&&!outfit)throw new Error((globalThis.__dshTavernT?.("assetPackUi.1ca58d83") ?? "服装已被删除，请重新载入"));
      const block=kind==='spine'?{bundleKey,...config,...(outfit?.spine?.bottomFade!==undefined?{bottomFade:outfit.spine.bottomFade}:{})}:
        {bundleKey,...(Object.keys(config.emotionMap).length?{emotionMap:config.emotionMap}:{})};
      try {
        c=(await svc.putBundle({packId,expectedRevision:c.revision,bundleKey,descriptor:prepared.descriptor,files:prepared.files})).snapshot;
        if(!figure)return await svc.createFigure({packId,expectedRevision:c.revision,figure:{schemaVersion:1,name:target.name,enabled:true,appearance:kind,recall:{mode:'keyword'},
          emotions:target.emotions,outfits:[{key:'default',label:target.outfitLabel,enabled:true,defaultEmotion:target.defaultEmotion,[kind]:block}]}});
        // a figure with nothing yet (新建条目) takes the model's 差分 and look (默认外观), as a figure made from the model would.
        const bare=modelBareFigure(figure)&&!!target.emotions;
        const known=(bare?target.emotions:figure.emotions||[]).some(e=>e.id===target.defaultEmotion);
        const outfits=outfit?figure.outfits.map(o=>{if(o!==outfit)return o;const next={...o,[kind]:block};delete next[kind==='spine'?'live2d':'spine'];return next;}):
          [...figure.outfits,{key:newResourceKey('outfit'),label:target.outfitLabel,enabled:true,...(known?{defaultEmotion:target.defaultEmotion}:{}),[kind]:block}];
        return {...await svc.patchFigure({packId,expectedRevision:c.revision,figureId:figure.id,patch:{outfits,...(bare?{appearance:kind,emotions:target.emotions}:{})}}),figureId:figure.id};
      } catch(error) { latest.current=c;state.setValue(c);throw error; }
    });
    // the Spine dialog's result — a new bundle when files were picked (the
    // service's validateSpineBundle checks it), then the outfit's spine block. A new rig drops the old rig's skin, frame
    // and anatomy (they are in its skeleton's units); editing without files keeps them.
    const importFigureSpine=(figureId,outfitKey,{prepared,config})=>enqueue(async c=>{
      const figure=c.figures[figureId],outfit=figure?.outfits.find(o=>o.key===outfitKey),svc=binding.service;
      if(!outfit)throw new Error((globalThis.__dshTavernT?.("assetPackUi.1ca58d83") ?? "服装已被删除，请重新载入"));
      const old=outfit.spine||{},keep=Object.fromEntries(Object.entries(old).filter(([k])=>(prepared?['bottomFade']:['skin','frame','anatomy','bottomFade']).includes(k)));
      try {
        const bundleKey=prepared?newResourceKey('spine'):old.bundleKey;
        if(prepared)c=(await svc.putBundle({packId,expectedRevision:c.revision,bundleKey,descriptor:prepared.descriptor,files:prepared.files})).snapshot;
        const spine={bundleKey,...config,...keep};
        return await svc.patchFigure({packId,expectedRevision:c.revision,figureId,patch:{outfits:figure.outfits.map(o=>o.key===outfitKey?{...o,spine}:o)}});
      } catch(error) { latest.current=c;state.setValue(c);throw error; }
    });
    // an uploaded 设定图 and a background picture use the same serialized CAS writer.
    const putThen=(file,kind,make)=>prepareImage(file,kind,false).then(async image=>{
      const media=await imageClosure(image);
      return enqueue(async c=>{const patch=await make(c,media.hash,media.files);return binding.service.patchPack(assetImagePublication.publish(c,media,patch));});
    });
    // an uploaded 设定图 is one sheet: the old layout's second sheet (setteiParts) goes with the sheet it replaces.
    const importSettei=(figureId,outfitKey,file)=>putThen(file,'settei',(s,hash,files)=>{
      const figure=s.figures[figureId];files.set('figures/'+figureId+'.json',jsonBytes({...figure,outfits:figure.outfits.map(o=>{if(o.key!==outfitKey)return o;const{setteiParts,...rest}=o;return {...rest,settei:hash};})}));return {};
    });
    // the figure's 人物设定图 (Figure.identitySettei) takes the same full
    // resource write — image intake, then the figure document and its blob in one CAS patchPack (never the metadata fast
    // path). The palette described the old board, so it is cleared; the version is the backend accept's own rule
    // (SHA-256 of {board,palette}). Nothing is accepted or approved here.
    const importIdentitySettei=(figureId,file)=>putThen(file,'settei',async(s,hash,files)=>{
      const figure=s.figures[figureId];if(!figure)throw new Error((globalThis.__dshTavernT?.("assetPackUi.b843d5e5") ?? "人物已被删除，请重新载入"));
      const palette=[],digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({board:hash,palette})));
      const version=[...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('');
      files.set('figures/'+figureId+'.json',jsonBytes({...figure,identitySettei:{board:hash,version,palette}}));return {};
    });
    // 删除: the same write without the field. (patchFigure {identitySettei:null} does not drop the board's blob, so a board
    // no other slot uses fails the closure check — 「Unused image cannot be installed」; patchPack trims it.)
    const removeIdentitySettei=figureId=>enqueue(c=>{
      const figure=c.figures[figureId];if(!figure)throw new Error((globalThis.__dshTavernT?.("assetPackUi.b843d5e5") ?? "人物已被删除，请重新载入"));if(!figure.identitySettei)return {snapshot:c};
      const next={...figure};delete next.identitySettei;
      return binding.service.patchPack({packId,expectedRevision:c.revision,patch:{},fileUpdates:new Map([['figures/'+figureId+'.json',jsonBytes(next)]])});
    });
    // a 差分 tile's 「删除立绘 / 头像…」 and the 设定图 tile's 「删除设定图…」 — the figure
    // document (and a rewritten simple 立绘) without that picture, in one CAS patchPack that trims the unused blob. The 差分
    // itself stays (its tile turns empty). a talking / blinking (动态) 立绘 is
    // deleted the same way — that 差分's entry with its mouth / blink frames (removeSpriteEmotion); every other 差分 keeps its
    // structure. A manifest another outfit also uses is not rewritten: this outfit gets its own copy without the 差分.
    const removeFigureImage=(figureId,outfitKey,emotion,kind)=>enqueue(c=>{
      const figure=c.figures[figureId],outfit=figure?.outfits.find(o=>o.key===outfitKey);if(!outfit)throw new Error((globalThis.__dshTavernT?.("assetPackUi.1ca58d83") ?? "服装已被删除，请重新载入"));
      const files=new Map(),patch={};let next;
      if(kind==='settei'){next={...outfit};delete next.settei;delete next.setteiParts;delete next.setteiParentVersion;}
      else if(kind==='avatar'){const avatars={...(outfit.avatars||{})};delete avatars[outfit.sprite?.imagePools?.[emotion]?.defaultImageId??emotion];next={...outfit,avatars};if(!Object.keys(avatars).length)delete next.avatars;}
      else{
        const spriteKey=outfit.sprite?.manifestKey,made=removeSpriteEmotion(outfit,spriteKey&&c.sprites[spriteKey],emotion);
        if(!made)return {snapshot:c};
        const spriteFile=c.manifest.sprites[spriteKey],shared=Object.values(c.figures).some(f=>f.outfits.some(o=>o.sprite?.manifestKey===spriteKey&&(f.id!==figureId||o.key!==outfitKey)));
        next=made.outfit;
        if(!made.manifest){if(!shared){patch.sprites=Object.fromEntries(Object.entries(c.manifest.sprites).filter(([k])=>k!==spriteKey));files.set(spriteFile,null);}}
        else if(shared){const key=newResourceKey('sprite'),file='sprites/'+key+'/manifest.json';patch.sprites={...c.manifest.sprites,[key]:file};files.set(file,jsonBytes(made.manifest));next={...next,sprite:{...next.sprite,manifestKey:key}};}
        else files.set(spriteFile,jsonBytes(made.manifest));
      }
      files.set('figures/'+figureId+'.json',jsonBytes({...figure,outfits:figure.outfits.map(o=>o.key===outfitKey?next:o)}));
      return binding.service.patchPack({packId,expectedRevision:c.revision,patch,fileUpdates:files});
    });
    const uploadVariant=async(kind,assetId,variantId,file)=>{
      const media=AUDIO_KINDS.includes(kind)?await prepareAudio(file, kind):await prepareImage(file,'background');
      const closure=await imageClosure(media);
      return enqueue(snapshot=>binding.service.patchPack({packId,expectedRevision:snapshot.revision,fileUpdates:closure.files,patch:{blobs:{...snapshot.manifest.blobs,...closure.blobs},assets:snapshot.manifest.assets.map(asset=>{
        if(asset.kind!==kind||asset.id!==assetId)return asset;
        const change=content=>{const next={...content,media:closure.hash};delete next.pendingMedia;if(AUDIO_KINDS.includes(kind)){delete next.durationMs;next.loudness=media.loudness;}if(kind==='sfx')delete next.gainDb;return next;};
        return asset.variants?{...asset,variants:{...asset.variants,entries:asset.variants.entries.map(row=>row.id===variantId?{...row,content:change(row.content)}:row)}}:change(asset);
      })}}));
    };
    // the pack's 标签图标 (manifest.tagIcons, tag path → an image of this pack). An upload binds
    // its image and the row in one CAS patchPack; rename / delete rewrite the list (patchPack trims an image nobody uses).
    const [tagSheet,setTagSheet]=React.useState(false),[automaticReview,setAutomaticReview]=React.useState(false);
    const saveTagIcons=make=>enqueue(snapshot=>binding.service.patchPack({packId,expectedRevision:snapshot.revision,patch:{tagIcons:make(snapshot.manifest.tagIcons||[])}}));
    const uploadTagIcon=async(tag,file)=>{
      const closure=await imageClosure(await prepareImage(file,'background'));
      return enqueue(snapshot=>{const icons=snapshot.manifest.tagIcons||[],row={tag,media:closure.hash};
        return binding.service.patchPack({packId,expectedRevision:snapshot.revision,fileUpdates:closure.files,patch:{blobs:{...snapshot.manifest.blobs,...closure.blobs},
          tagIcons:icons.some(icon=>icon.tag===tag)?icons.map(icon=>icon.tag===tag?row:icon):[...icons,row]}});});
    };
    const uploadBackground=(assetId,file)=>putThen(file,'background',(s,hash)=>({assets:s.manifest.assets.map(a=>{if(a.kind!=='backgrounds'||a.id!==assetId)return a;const next={...a,media:hash};delete next.pendingMedia;return next;})}));
    const gen=useAssetGen({binding,packId,enqueue,importFigureImage,onPacksChanged,savePictureFile});
    // the generation dialog's 「设为本包默认」 — the pack's default style preset.
    // 画风 (asset-pack-style-ui.js): ⋯ › 画风 (its dialog), the lines of the 生图 tab / a background / a CG.
    // 「设为本包默认」 of the generation dialog sets the pack's layer that decides this use (its own, else 「全部」).
    const genStyle=usePackGenStyle({binding,pack,enqueue});
    const saveStyle=(style,use)=>enqueue(c=>{const layer=use&&genStyle.menu?.pack?.value?.[use]!==undefined?use:'all';
      return binding.service.patchPack({packId,expectedRevision:c.revision,patch:{genStyle:genStyleWith(c.manifest.genStyle,layer,style)}});});
    // a model folder / ZIP dropped on the pack window: a new figure (named after the folder) whose 默认 outfit the import
    // sheet fills — the figure stays when the sheet is closed, like any other new entry.
    const [modelImport,setModelImport]=React.useState(null);
    const importModelHere=async result=>{const made=await importModel(result);
      setKind('figures');setQuery('');setFilter('all');setSel(made.figureId);setFigureTab('edit');if(narrow)setDetail(true);setNotice({text:(globalThis.__dshTavernT?.("assetPackUi.d3b32e49") ?? "已导入模型")});onPacksChanged?.();};
    const close=()=>{audio.stop();onClose(changed.current);};
    // A page in the window that opens a sidebar tab (the voice page's 「语音后端 ›」) closes the window first, so the tab it
    // opens is in front and takes the focus instead of opening behind the window.
    const tabNav=nav?.openTab?{...nav,openTab:type=>{close();return nav.openTab(type);}}:nav;
    // 演出风格 is the one kind added in place (no file), so its tab also shows while it is empty and asked for.
    const name=pack?.manifest.name||(globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包"),present=pack?KIND_ORDER.filter(k=>kindCount(pack.manifest,k)>0):[];
    const current=kind&&present.includes(kind)?kind:present[0]||null;
    // while a drop is being written the list already shows the new order.
    const [figureOrder,setFigureOrder]=React.useState(null),moving=React.useRef(0);
    const stored=pack&&current?packItems(pack,current):[],needle=query.trim().toLowerCase();
    const all=current==='figures'&&figureOrder?figureOrder.map(id=>stored.find(f=>f.id===id)).filter(Boolean):stored;
    // the filter is the lamp model itself — 蓝灯 / 绿灯 / 关闭 (启用 / 关闭 for 演出风格 and 舞台皮肤),
    // read with the rows' own entryLamp, so a 关闭 entry never also counts as 蓝灯. (The old 已启用 / 已停用 were 蓝灯+绿灯 / 关闭.)
    // An 入场演出 has no state, so no filter.
    const stateless=STATELESS_KINDS.includes(current),lampless=LAMPLESS_KINDS.includes(current);
    const filterModes=stateless?[]:lampless?['on','off']:lampChoices(current)||['constant','keyword','off'];
    const filterLabels={...ENTRY_LAMPS,all:(globalThis.__dshTavernT?.("common.778fc8f9") ?? "全部")};
    const activeFilter=filterModes.includes(filter)?filter:'all';
    const pass=a=>activeFilter==='all'||entryLamp(a,lampless)===activeFilter;
    // a 标签 (category) chip in the entry filters the list to that category level (and its children).
    const inCategory=a=>assetTags.matches(a.category,category);
    const shown=all.filter(a=>pass(a)&&inCategory(a)&&entryMatches(a,current,needle));
    const pickedItems=shown.filter(a=>picked.has(a.id)),pickedIds=()=>pickedItems.map(a=>a.id);
    const selected=all.find(a=>a.id===sel)||shown[0]||null;
    // figures reorder in the full list only (a filtered or searched list has gaps), never in 多选.
    // The drop is one CAS patchPack of manifest.figures, rebuilt on the newest snapshot — nothing else in the pack changes.
    const moveFigure=(id,before)=>{
      if(!sel&&selected)setSel(selected.id); // the open figure stays open (an unset selection would follow the new first row)
      const next=all.map(f=>f.id).filter(f=>f!==id);next.splice(before===null?next.length:next.indexOf(before),0,id);setFigureOrder(next);moving.current++;
      lampWork.task(()=>enqueue(c=>{
        const rest=c.manifest.figures.filter(f=>f!==id),at=before===null?rest.length:rest.indexOf(before);
        if(at<0)throw new Error((globalThis.__dshTavernT?.("assetPackUi.b843d5e5") ?? "人物已被删除，请重新载入"));rest.splice(at,0,id);
        return rest.join()===c.manifest.figures.join()?{snapshot:c}:binding.service.patchPack({packId,expectedRevision:c.revision,patch:{figures:rest}});
      })).finally(()=>{if(!--moving.current)setFigureOrder(null);});
    };
    const reorder=useListReorder({ids:all.map(f=>f.id),enabled:current==='figures'&&!pack?.manifest.extensions?.['dsh.entry-order']&&activeFilter==='all'&&!needle&&!category&&!selecting&&all.length>1,onMove:moveFigure});
    // A newly selected item starts at the top of the detail column.
    const rightRef=React.useRef(null);React.useEffect(()=>{if(rightRef.current)rightRef.current.scrollTop=0;},[current,selected?.id]);
    const toggle=id=>setPicked(p=>{const n=new Set(p);n.has(id)?n.delete(id):n.add(id);return n;});
    const stopSelect=()=>{setSelecting(false);setPicked(new Set());};
    const switchKind=k=>{audio.stop();setFresh(null);setNaming(null);setKind(k);setSel(null);setQuery('');setFilter('all');setCategory('');setDetail(false);setPicked(new Set());pickAnchor.current=null;};
    // 删除 (⋯ › 删除… of one entry, 多选 › 删除 of several): the entries, their bundles (when no other entry uses them) and the
    // bundles' files leave in one CAS write; a 人物 is removed through removeFigure, one write each.
    const removeEntries=(k,ids)=>work.task(async()=>{
      if(k==='figures')for(const figureId of ids)await enqueue(c=>binding.service.removeFigure({packId,expectedRevision:c.revision,figureId}));
      else await enqueue(c=>{
        const gone=c.manifest.assets.filter(a=>a.kind===k&&ids.includes(a.id));if(gone.length!==ids.length)throw new Error((globalThis.__dshTavernT?.("assetPackUi.40e1e7b1") ?? "条目已被删除，请重新载入"));
        const assets=c.manifest.assets.filter(a=>!gone.includes(a)),bundles={...c.manifest.bundles},removed=[];
        for(const key of new Set(gone.map(a=>a.bundleKey).filter(Boolean)))if(!assets.some(a=>a.bundleKey===key)){delete bundles[key];removed.push(...c.manifest.files.filter(f=>f.path.startsWith('bundles/'+key+'/')).map(f=>[f.path,null]));}
        return binding.service.patchPack({packId,expectedRevision:c.revision,patch:{assets,bundles},...(removed.length?{fileUpdates:new Map(removed)}:{})});
      });
      setSel(null);setDetail(false);stopSelect();setNotice({text:ids.length>1?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.afa33fcb", { p0: ids.length }) : ('已删除 '+ids.length+' 项')):k==='figures'?(globalThis.__dshTavernT?.("assetPackUi.164a4bb0") ?? "已删除人物"):(globalThis.__dshTavernT?.("common.fb5fe1e2") ?? "已删除")});onPacksChanged?.();
    });
    const removeEntry=(k,id)=>removeEntries(k,[id]),removeStyle=id=>removeEntries('directions',[id]);
    const [confirm,setConfirm]=React.useState(null),[moveAsk,setMoveAsk]=React.useState(null);
    // Right click or long press opens the single entry's actions.
    const rowMenu=item=>close=>h(EntryActionsMenu,{packs:packs||[],packId,busy:work.busy,close,onCopy:target=>copyTo(target,item.id),onMove:target=>moveTo(target,item.id),
      remove:current==='figures'?(done=>h(MenuItem,{danger:true,disabled:work.busy,onClick:()=>{done();
          askDelete(setConfirm,'asset-figure',{title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.3c869a1c", { p0: item.name }) : ('删除人物「'+item.name+'」？')),body:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.f88b197c", { p0: pack.manifest.name }) : ('从素材包「'+pack.manifest.name+'」中删除，所有使用此人物的卡都会受影响。')),confirmLabel:(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),danger:true},()=>removeEntries('figures',[item.id]));}},(globalThis.__dshTavernT?.("common.57a44235") ?? "删除人物…"))):
        entryRemoveItem({asset:item,pack,remove:removeEntry,ask:setConfirm,onError:text=>setNotice({text})})});
    const askRemovePicked=()=>{const ids=pickedIds();
      askDelete(setConfirm,'asset-bulk',{title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.d1849df1", { p0: ids.length, p1: kinds[current] }) : ('删除选中的 '+ids.length+' 项'+kinds[current]+'？')),body:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.882abc40", { p0: pack.manifest.name }) : ('从素材包「'+pack.manifest.name+'」中删除所选素材，无法恢复。使用它们的卡会受到影响。')),confirmLabel:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.b3d8f877", { p0: ids.length }) : ('删除 '+ids.length+' 项')),danger:true},()=>removeEntries(current,ids));};
    const changePickedEnabled=enabled=>{
      const ids=new Set(pickedIds()),mode=enabled?'on':'off';
      return work.task(async()=>{
        const {count}=await enqueue(async c=>{
          const targets=packItems(c,current).filter(a=>ids.has(a.id));
          if(targets.length!==ids.size)throw new Error((globalThis.__dshTavernT?.("assetPackUi.40e1e7b1") ?? "条目已被删除，请重新载入"));
          const updates=new Map(targets.filter(a=>(a.enabled!==false)!==enabled).map(a=>[a.id,setEntryLamp(a,mode)]));
          if(!updates.size)return {count:0};
          const request=current==='figures'?{fileUpdates:new Map([...updates].map(([id,a])=>['figures/'+id+'.json',jsonBytes(a)]))}:
            {patch:{assets:c.manifest.assets.map(a=>a.kind===current?(updates.get(a.id)||a):a)}};
          return {...await binding.service.patchPack({packId,expectedRevision:c.revision,...request}),count:updates.size};
        });
        stopSelect();setNotice({text:count?(enabled?(globalThis.__dshTavernT?.("assetPackUi.df13c43c") ?? "已开启 "):(globalThis.__dshTavernT?.("assetPackUi.c61beeaa") ?? "已关闭 "))+count+(globalThis.__dshTavernT?.("common.12de8e12") ?? " 项"):enabled?(globalThis.__dshTavernT?.("assetPackUi.2afa6b32") ?? "所选素材已开启"):(globalThis.__dshTavernT?.("assetPackUi.3b0a8e8f") ?? "所选素材已关闭")});
        if(count)onPacksChanged?.();
      });
    };
    // 新建条目 — the one way an entry comes into the pack (the strip's 「＋ 新建」, a tab's 「＋ 新建<种类>」, the empty pack's
    // buttons and a dropped file). A blank entry is written first, whatever is missing (library contract: media kinds
    // `media: null, pendingMedia: true` and 关闭; a 演出风格 with empty text, 关闭; a figure with one empty 默认 outfit, its
    // usual 启用). A `file` is then attached through the entry page's own upload (uploadBackground / uploadVariant /
    // the CG pictures / importFigureImage), so a refused file leaves the blank entry in place with the error shown.
    const attachCg=(id,files)=>prepareCgFiles(files).then(prepared=>enqueue(c=>binding.service.patchPack({packId,expectedRevision:c.revision,fileUpdates:prepared.updates,
      patch:{blobs:{...c.manifest.blobs,...prepared.blobs},assets:c.manifest.assets.map(a=>{if(a.kind!=='cg'||a.id!==id)return a;
        const next={...a,variants:{default:prepared.variants[0].id,entries:prepared.variants}};delete next.media;delete next.pendingMedia;return next;})}})));
    const attachFile=(k,id,file)=>k==='figures'?importFigureImage(id,'default','calm',file,'sprite'):k==='backgrounds'?uploadBackground(id,file):k==='cg'?attachCg(id,[file]):uploadVariant(k,id,undefined,file);
    async function makeEntry(k,{name,file}={}){
      const svc=binding.service,title=name||newEntryName(latest.current,k);let id;
      if(k==='figures'){
        const made=await enqueue(c=>svc.createFigure({packId,expectedRevision:c.revision,figure:{schemaVersion:1,name:title,enabled:true,appearance:'sprite',recall:{mode:'keyword'},
          emotions:[{id:'calm'}],outfits:[{key:'default',label:(globalThis.__dshTavernT?.("common.c8d09cf9") ?? "默认"),enabled:true,defaultEmotion:'calm'}]}}));
        id=made.figureId;
      } else {
        const blank=k==='directions'?{text:''}:{media:null,pendingMedia:true},asset=newFileEntry(k,newEntryId(latest.current,k),title,blank);
        if(k==='directions')asset.recall={mode:'constant',keywords:[]};
        await enqueue(c=>svc.patchPack({packId,expectedRevision:c.revision,patch:{assets:[...c.manifest.assets,asset]}}));
        id=asset.id;
      }
      return {kind:k,id,attach:file?()=>attachFile(k,id,file):null};
    }
    const showEntry=({kind:k,id},{name:focusName=false,trigger=false}={})=>{
      audio.stop();stopSelect();setKind(k);setQuery('');setFilter('all');setCategory('');setSel(id);setFresh(trigger?id:null);setNaming(focusName?id:null);
      if(k==='figures')setFigureTab('edit');if(narrow)setDetail(true);onPacksChanged?.();
    };
    const createBlankEntry=(k,{name,file}={})=>work.task(async()=>{
      const made=await makeEntry(k,{name,file});showEntry(made,{name:!file,trigger:!!file&&k!=='figures'&&k!=='directions'});
      if(made.attach)await made.attach();return made;
    });
    // Dropped files: one entry per file, named after the file; the first one opens.
    const dropFiles=files=>work.task(async()=>{
      const list=files.map(file=>({file,kind:dropKind(file,current)})).filter(row=>row.kind);
      if(!list.length)throw new Error((globalThis.__dshTavernT?.("assetPackUi.30d56752") ?? "请拖入图片、音频，或模型文件夹 / ZIP"));
      let first=null,failure=null;
      for(const {file,kind:k} of list){
        const made=await makeEntry(k,{name:fileStem(file.name),file});if(!first){first=made;showEntry(made,{trigger:k!=='figures'});}
        try{await made.attach();}catch(error){failure=failure||error;}
      }
      if(list.length>1)setNotice({text:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.ee4e29ae", { p0: list.length }) : ('已新建 '+list.length+' 项'))});
      if(failure)throw failure;
    });
    const dropModel=(read,name)=>work.task(async()=>{
      const made=await makeEntry('figures',{name:name||undefined});showEntry(made);
      setModelImport({pending:{entries:read,name},fixed:{figureId:made.id,outfitKey:'default'}});
    });
    // A folder or ZIP is a model (the import sheet reads it); single pictures and audio become entries.
    const modelDrop=modelDropFrame(work.busy,(entries,name)=>{const read=entries();read.catch(()=>{});stopSelect();dropModel(read,name);},'pack');
    const packDrop={...modelDrop,onDrop:e=>{
      const transfer=e.dataTransfer,files=[...(transfer?.files||[])],items=[...(transfer?.items||[])];
      if(!files.length||modelDragFromPage(transfer)||files.some(f=>extOf(f.name)==='zip')||items.some(item=>item.webkitGetAsEntry?.()?.isDirectory))return modelDrop.onDrop(e);
      if(!modelDragHasFiles(e))return;e.stopPropagation();if(e.defaultPrevented)return;e.preventDefault();if(!work.busy)dropFiles(files);}};
    // 复制到…: copyItems (one publication with the same-pack closure); 新建素材包 creates the target in the same write.
    // `only`: one item (the figure page's ⋯ → 复制到…) instead of the multi-selection.
    const copyTo=(target,only)=>work.task(async()=>{
      const ids=only?[only]:pickedIds(),itemRefs=ids.map(id=>({kind:current,id}));
      let result;
      if(target.packId){
        const attempt=revision=>binding.service.copyItems({sourcePackId:packId,itemRefs,target:{packId:target.packId,expectedRevision:revision}});
        const known=packs?.find(p=>p?.manifest?.id===target.packId)?.revision;
        try{result=await attempt(known||(await binding.service.getPackSnapshot({packId:target.packId})).revision);}
        catch(e){if(e?.code!=='REVISION_CONFLICT')throw e;result=await attempt((await binding.service.getPackSnapshot({packId:target.packId})).revision);}
      } else result=await binding.service.copyItems({sourcePackId:packId,itemRefs,target:{newPackName:target.name}});
      stopSelect();setNotice({text:(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.60a043d4", { p0: ids.length, p1: target.name }) : ('已复制 '+ids.length+' 项到「'+target.name+'」')),packId:result?.packId||target.packId});onPacksChanged?.();
    });
    // 移动到…: moveItems keeps the items' ids (the stage finds them in whichever usable pack holds them). The cards that use
    // this pack but not the target are offered the target's binding first, so their stories keep finding the items.
    const moveTo=(target,only)=>work.task(async()=>{
      const ids=only?[only]:pickedIds(),itemRefs=ids.map(id=>({kind:current,id}));
      const global=binding.globalEnabledPackIds||[],using=async id=>(await binding.rpc('getAssetPackDependencies',{packId:id})).cards||[];
      const inTarget=target.packId?new Set((await using(target.packId)).map(card=>card.path)):new Set();
      const cards=target.packId&&global.includes(target.packId)?[]:(await using(packId)).filter(card=>!inTarget.has(card.path));
      const first=packItems(pack,current).find(item=>item.id===ids[0]);
      setMoveAsk({target,count:ids.length,label:first?.name||ids[0],source:pack.manifest.name,cards,run:bindTo=>work.task(async()=>{
        const targetId=target.packId||(await binding.service.createPack({name:target.name,expectedRevision:null})).snapshot.manifest.id;
        for(const card of bindTo){
          const held=await binding.rpc('getCardAssetBindings',{path:card.path,metadataOnly:true}),bindings=held.extension.assetBindings;
          if(!bindings.boundPackIds.includes(targetId))await binding.rpc('saveCardAssetBindings',{path:card.path,expectedRevision:held.revision,patch:{assetBindings:{...bindings,boundPackIds:[...bindings.boundPackIds,targetId]}}});
        }
        const fresh=id=>binding.service.getPackSnapshot({packId:id}).then(snapshot=>snapshot.revision);
        const result=await binding.service.moveItems({sourcePackId:packId,sourceExpectedRevision:await fresh(packId),itemRefs,target:{packId:targetId,expectedRevision:await fresh(targetId)}});
        stopSelect();setSel(null);setDetail(false);
        setNotice({text:(globalThis.__dshTavernT?.("assetPackUi.84c342b7") ?? "已移动 ")+ids.length+(globalThis.__dshTavernT?.("assetPackUi.0a3196d3") ?? " 项到「")+target.name+'」'+(bindTo.length?(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.28018763", { p0: bindTo.length }) : ('，并绑到 '+bindTo.length+' 张卡上')):''),packId:result.packId});onPacksChanged?.();
      })});
    });
    // the figure page's ⋯ — 复制到… (copyItems) and 删除人物 (removeFigure, on the CAS queue).
    const figureActions=id=>({packs:packs||[],packId,copy:target=>copyTo(target,id),move:target=>moveTo(target,id),
      removeEmotion:emotionId=>enqueue(c=>binding.service.removeFigureEmotion({packId,expectedRevision:c.revision,figureId:id,emotionId})),
      // mark / unmark one outfit × 差分 as 「不需要（用默认图）」 on the CAS
      // queue. A conflict is not retried (the owner decides on what is current): the snapshot is reloaded and the error shown.
      // `use` names the 差分 that stands in (回退); none = the default 差分.
      setFallback:typeof binding.service.setFigureEmotionFallback==='function'?(outfitKey,emotionId,enabled,use)=>enqueue(async c=>{
        try{return await binding.service.setFigureEmotionFallback({packId,expectedRevision:c.revision,figureId:id,outfitKey,emotionId,enabled,...(enabled&&use?{use}:{})});}
        catch(error){if(error?.code==='REVISION_CONFLICT'){const fresh=await binding.service.getPackSnapshot({packId}).catch(()=>null);if(fresh){latest.current=fresh;state.setValue(fresh);}}throw error;}}):null,
      // the 模型 view's 「删除模型…」 — the outfit without its Live2D / Spine block, then the bundle
      // when no outfit of the pack uses it any more.
      removeModel:outfitKey=>enqueue(async c=>{
        const svc=binding.service,figure=c.figures[id],outfit=figure?.outfits.find(o=>o.key===outfitKey);if(!outfit)throw new Error((globalThis.__dshTavernT?.("assetPackUi.1ca58d83") ?? "服装已被删除，请重新载入"));
        const keys=[outfit.live2d?.bundleKey,outfit.spine?.bundleKey].filter(Boolean),next={...outfit};delete next.live2d;delete next.spine;
        try{
          c=(await svc.patchFigure({packId,expectedRevision:c.revision,figureId:id,patch:{outfits:figure.outfits.map(o=>o===outfit?next:o)}})).snapshot;
          const used=new Set(Object.values(c.figures).flatMap(f=>f.outfits.flatMap(o=>[o.live2d?.bundleKey,o.spine?.bundleKey])));
          for(const bundleKey of keys)if(!used.has(bundleKey))c=(await svc.removeBundle({packId,expectedRevision:c.revision,bundleKey})).snapshot;
          return {snapshot:c};
        } catch(error) { latest.current=c;state.setValue(c);throw error; }
      }),
      // 「一起删除」 deletes the record first, which may write this pack (the figure's name goes back into it): remove on the newest revision.
      remove:()=>work.task(async()=>{await enqueue(async c=>{try{return await binding.service.removeFigure({packId,expectedRevision:c.revision,figureId:id});}catch(error){if(error?.code!=='REVISION_CONFLICT')throw error;const fresh=await binding.service.getPackSnapshot({packId});latest.current=fresh;return binding.service.removeFigure({packId,expectedRevision:fresh.revision,figureId:id});}});setSel(null);setDetail(false);setNotice({text:(globalThis.__dshTavernT?.("assetPackUi.164a4bb0") ?? "已删除人物")});onPacksChanged?.();})});
    const automaticChanged=()=>{changed.current=true;setSel(null);setDetail(false);state.reload();onPacksChanged?.();};
    const actions=usePackActions(binding,{onRemoved:()=>{changed.current=true;close();},onChanged:()=>onPacksChanged?.()});
    const menu=pack&&h(Popover,{label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b2800f5b", { p0: name }) : (name+' 操作')),trigger:({toggle:t,open})=>h(IconButton,{icon:'more',label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.6b8c4d2e", { p0: name }) : ('更多操作 '+name)),'aria-expanded':open,disabled:actions.work.busy,onClick:t}),content:closeMenu=>h(React.Fragment,null,
      h(MenuItem,{onClick:()=>{closeMenu();audio.stop();setTagSheet(true);}},(globalThis.__dshTavernT?.("assetPackUi.1bdc0a34") ?? "标签图标")),
      // 画风: the same dialog for every pack with pictures (or none yet); a pack of audio only has nothing it would paint.
      !pack.privateConfig&&!(present.length&&present.every(k=>AUDIO_KINDS.includes(k)))&&h(MenuItem,{onClick:()=>{closeMenu();audio.stop();genStyle.openUses();}},(globalThis.__dshTavernT?.("assetPackStyleUi.9a534147") ?? "画风")),
      pack.automatic&&h(MenuItem,{onClick:()=>{closeMenu();setAutomaticReview(true);}},(globalThis.__dshTavernT?.("common.959a2335") ?? "自动变更…")),
      h(MenuItem,{disabled:actions.work.busy,onClick:()=>{closeMenu();actions.exportPack(pack);}},actions.exportingId?(globalThis.__dshTavernT?.("assetPackUi.5e0aa0b1") ?? "正在导出…"):(globalThis.__dshTavernT?.("common.18889679") ?? "导出")),
      h(MenuItem,{onClick:()=>{closeMenu();actions.copyPack(pack);}},(globalThis.__dshTavernT?.("common.4edd1d00") ?? "复制")),
      h(MenuItem,{danger:true,onClick:()=>{closeMenu();actions.askRemove(pack);}},(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除")))});
    // a single-figure pack is usually named after its figure; then the title would repeat the
    // heading beside it (大肥鱼 × 3), so it names the container instead.
    const title=current==='figures'&&selected&&selected.name===name?(globalThis.__dshTavernT?.("common.c0a5e799") ?? "素材包"):name;
    // a pack opened from a 基础设置 「›」 (BGM / 音效 / 环境音 / 模组) carries
    // `initial.back` ({label, open}); its head starts with the sub-page ‹ that closes the pack and returns there.
    const back=initial?.back&&typeof initial.back.open==='function'?initial.back:null;
    // the pack's name is its head, renamed in place like an entry's name. Only the display name changes: cards, chats,
    // exports and updates know the pack by its id. One CAS patchPack of manifest.name on the newest revision.
    const rename=value=>work.task(async()=>{
      const attempt=snapshot=>binding.service.patchPack({packId,expectedRevision:snapshot.revision,patch:{name:value}});
      await enqueue(async c=>{try{return await attempt(c);}catch(error){if(error?.code!=='REVISION_CONFLICT')throw error;const fresh=await binding.service.getPackSnapshot({packId});latest.current=fresh;return attempt(fresh);}});
      onPacksChanged?.();return true;});
    const head=h('header',{className:'ap-pack-head'+(back?' has-back':'')},back&&h(SubpageBack,{parent:back.label,onBack:()=>{close();back.open();}}),
      pack?h(PackTitle,{name,shown:title,onRename:rename}):h('h2',null,title),
      h('span',{className:'ap-pack-head-tools'},menu,h(IconButton,{icon:'close',label:(globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"),onClick:close})));
    // in 多选 a click toggles the row; Shift+click sets the rows between the
    // last clicked one and this one (in the shown order) to that row's state.
    const pickAnchor=React.useRef(null);
    const pick=(id,e)=>{setNaming(null);
      if(selecting){const ids=shown.map(a=>a.id),from=pickAnchor.current,a=ids.indexOf(from),b=ids.indexOf(id);
        if(e?.shiftKey&&from!==id&&a>=0&&b>=0){const range=ids.slice(Math.min(a,b),Math.max(a,b)+1),on=picked.has(from);
          setPicked(p=>{const n=new Set(p);for(const r of range)on?n.add(r):n.delete(r);return n;});}
        else toggle(id);
        pickAnchor.current=id;setSel(id);setFresh(null);return;}
      setSel(id);setFresh(null);if(narrow)setDetail(true);};
    // The lamp items read like LampMenu's own (dot + the same word: ENTRY_LAMPS).
    const filterMenu=filterModes.length>0&&h(Popover,{label:(globalThis.__dshTavernT?.("common.51543d15") ?? "筛选条目"),className:'ap-filter-anchor',trigger:({toggle:t,open})=>h(Button,{className:'ap-icon-button','data-on':activeFilter!=='all'||undefined,'aria-label':activeFilter==='all'?(globalThis.__dshTavernT?.("common.51543d15") ?? "筛选条目"):(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.d246e184", { p0: filterLabels[activeFilter] }) : ('筛选条目：'+filterLabels[activeFilter])),'aria-expanded':open,title:(globalThis.__dshTavernT?.("common.dcce9a14") ?? "筛选"),onClick:t},h(Glyph,{name:'filter'})),
      content:closeMenu=>['all',...filterModes].map(v=>h('button',{key:v,type:'button',role:'menuitemradio','aria-checked':activeFilter===v,className:'ap-menu-item ap-lamp-opt','data-mode':v,onClick:()=>{setFilter(v);closeMenu();}},
        h('span',{className:'ap-lamp-dot'}),h('span',{className:'ap-lamp-opt-name'},filterLabels[v]),activeFilter===v&&h('span',{className:'ap-state-check'},h(Glyph,{name:'check'}))))});
    // Selection works on all matching entries, not just the mounted window.
    const allState=pickedItems.length===0?false:pickedItems.length===shown.length?true:'mixed';
    const selectAll=()=>setPicked(new Set(shown.map(a=>a.id)));
    const pickAll=()=>allState===true?setPicked(new Set()):selectAll();
    const leftRef=React.useRef(null),wasSelecting=React.useRef(false);
    useOverlay(selecting,()=>[leftRef.current?.closest?.('.ap-modal')],stopSelect);
    React.useEffect(()=>{if(wasSelecting.current!==selecting){const at=leftRef.current;
      if(at&&(!document.activeElement||document.activeElement===document.body||at.contains(document.activeElement)||!document.activeElement.isConnected))
        at.querySelector(selecting?'.ap-select-bar button':'.ap-select-toggle')?.focus?.({preventScroll:true});}
      wasSelecting.current=selecting;if(!selecting)pickAnchor.current=null;},[selecting]);
    const selectKeys=e=>{if(!selecting||!(e.ctrlKey||e.metaKey)||e.altKey||e.shiftKey||String(e.key).toLowerCase()!=='a'||e.target?.closest?.('input,textarea,[contenteditable=true]'))return;
      e.preventDefault();selectAll();};
    const selbar=selecting&&h('div',{className:'ap-select-bar'},
      h('button',{type:'button',role:'checkbox',className:'ap-pack-check ap-select-all','aria-checked':allState,'aria-label':(globalThis.__dshTavernT?.("common.3e44b2a9") ?? "全选"),title:allState===true?(globalThis.__dshTavernT?.("assetPackUi.ba20eba2") ?? "全不选"):(globalThis.__dshTavernT?.("assetPackUi.f9320a2f") ?? "全选当前结果"),disabled:!shown.length,onClick:pickAll},
        h('span',{className:'ap-check-mark','aria-hidden':true},allState===true?h(Glyph,{name:'check'}):allState==='mixed'?h('i',{className:'ap-check-dash'}):null)),
      h('span',{className:'ap-select-count',role:'status'},(globalThis.__dshTavernT?.("common.17f3287f") ?? "已选 "),h('b',null,pickedItems.length)),
      (needle||category||activeFilter!=='all')&&h('span',{className:'ap-select-scope'},(globalThis.__dshTavernT?.("assetPackUi.b5259e71") ?? "当前结果")),
      h(Button,{className:'ap-manage',disabled:work.busy,onClick:stopSelect},(globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),
      h(Popover,{key:current,label:(globalThis.__dshTavernT?.("common.eae7c2c8") ?? "批量操作"),className:'ap-copy-anchor',float:true,trigger:({toggle:t,open})=>h(Button,{className:'ap-manage is-done','aria-label':(globalThis.__dshTavernT?.("common.eae7c2c8") ?? "批量操作"),'aria-haspopup':'menu','aria-expanded':open,disabled:!pickedItems.length||work.busy,onClick:t},(globalThis.__dshTavernT?.("common.f3ea6d34") ?? "操作"),h(Glyph,{name:'chevDown'})),
        content:closeMenu=>h(EntryActionsMenu,{packs:packs||[],packId,busy:work.busy,close:closeMenu,onCopy:stateless?null:copyTo,onMove:stateless?null:moveTo,changeEnabled:stateless?null:changePickedEnabled,
          remove:close=>h(MenuItem,{danger:true,onClick:()=>{close();askRemovePicked();}},(globalThis.__dshTavernT?.("common.fd45f58a") ?? "删除…"))})}));
    const left=pack&&h('aside',{ref:leftRef,className:'ap-pack-left','data-selecting':selecting||undefined},
      h(PackKindNav,{manifest:pack.manifest,present,current,onSwitch:switchKind,newBusy:work.busy,onNew:k=>createBlankEntry(k)}),
      selbar||h('div',{className:'ap-pack-tools'},h(PackSearchBox,{label:(globalThis.__dshTavernT?.("common.50cd128d") ?? "搜索条目"),placeholder:(globalThis.__dshTavernT?.("common.f0409080") ?? "搜索"),value:query,onChange:setQuery}),filterMenu,
        category&&h('span',{className:'ap-category-filter',role:'status'},h('span',null,(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.93966fd0", { p0: category }) : ('标签：'+category))),h('button',{type:'button','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.a9b5a171", { p0: category }) : ('清除标签筛选 '+category)),title:(globalThis.__dshTavernT?.("assetPackUi.129ac14e") ?? "清除标签筛选"),onClick:()=>setCategory('')},h(Glyph,{name:'close'}))),
        h(Button,{className:'ap-icon-button ap-select-toggle','aria-label':(globalThis.__dshTavernT?.("common.83c68005") ?? "多选"),title:(globalThis.__dshTavernT?.("common.83c68005") ?? "多选"),onClick:()=>setSelecting(true)},h(Glyph,{name:'select'}))),
      // the list starts with a centred ＋ (新建<种类>: a blank entry of this tab's kind; owner r1 q1), the same row height as an entry.
      // a long list mounts only what is near view (WindowedItems, shared with 设置向导).
      // the list and the opened entry each fail alone (PanelBoundary, §三.38).
      h(AssetPackPanelBoundary,{name:'entry-list',resetKey:current+'@'+pack.revision},
      shown.length?h(WindowedItems,{className:'ap-items',blockClassName:'ap-items-block',multi:selecting,label:kinds[current],items:shown,
          render:item=>h(EntryItem,{key:item.id,binding,pack,kind:current,item,focused:selected?.id===item.id,checked:selecting?picked.has(item.id):null,audio,ctx,onSelect:e=>pick(item.id,e),reorder:reorder.row(item.id),menu:selecting?null:rowMenu(item),
            onLamp:selecting?null:mode=>lampWork.task(()=>commit(current,item.id,c=>setEntryLamp(c,mode)))}),
          head:NEW_NAMES[current]&&!selecting&&h('li',{key:'@new',role:'none',className:'ap-item-add-row'},h('button',{type:'button',className:'ap-item-add ap-item-new','aria-label':newKindLabel(current),title:newKindLabel(current),disabled:work.busy,onClick:()=>createBlankEntry(current)},
            h('span',{className:'ap-item-add-mark'},h(Glyph,{name:'plus'}))))}):
        h(EmptyState,{noun:kinds[current],query,filter:activeFilter!=='all'?filterLabels[activeFilter]:category,onClear:()=>{setQuery('');setFilter('all');setCategory('');}})));
    const narrowBack=narrow?{parent:kinds[current],onBack:()=>setDetail(false)}:null;
    const right=pack&&h('section',{ref:rightRef,className:'ap-pack-right','aria-label':selected?.name||(globalThis.__dshTavernT?.("common.4e5f90ff") ?? "条目")},
      // on a phone a figure carries its own top bar (‹ + its name + 启用) instead of this row.
      // on a phone the opened entry starts with the shared sub-page ‹ 「返回<kind>」 —
      // in the name row of an entry / style / CG (its name is the page title; cg-editor redesign: a CG has a name row now).
      h(AssetPackPanelBoundary,{name:'entry-detail',lead:narrowBack&&h('div',{className:'ap-detail-title ap-subhead'},h(SubpageBack,narrowBack)),resetKey:current+'/'+(selected?.id||'')+'@'+pack.revision},
      current==='directions'&&selected?h(StyleDetail,{key:'directions/'+selected.id,pack,asset:selected,commit,remove:removeStyle,busy:work.busy,back:narrowBack}):
      !selected?null:current==='figures'?h(FigureDetail,{key:selected.id,binding,pack,figure:selected,commitFigure,assignFigureVoice,commitVoice,importFigureImage,importModel,importFigureSpine,figureActions:figureActions(selected.id),nav:tabNav,narrow,onBack:()=>setDetail(false),onClose:close,onChanged:automaticChanged,backLabel:kinds[current],
          gen,importSettei,removeFigureImage,identityBoard:{upload:importIdentitySettei,remove:removeIdentitySettei},tab:figureTab,setTab:setFigureTab}):
        current==='cg'?h(CgEntryEditor,{key:current+'/'+selected.id,binding,pack,packs:packs||[],asset:selected,save:saveCg,remove:removeEntry,card:ctx||scope?.ctx||null,back:narrowBack,fresh:fresh===selected.id}):
        h(EntryDetail,{key:current+'/'+selected.id,binding,pack,packs,asset:selected,commit,audio,gen,uploadBackground,uploadVariant,card:ctx||scope?.ctx||null,remove:removeEntry,busy:work.busy,back:narrowBack,fresh:fresh===selected.id,
          onCategory:path=>{stopSelect();setCategory(path);setSel(selected.id);if(narrow)setDetail(false);},
          onOpenPack:onOpenPack&&((id,k,item)=>{audio.stop();onPacksChanged?.();onOpenPack(id,k,item);})})));
    const empty=pack&&!present.length&&h(NewEntryChoices,{disabled:work.busy,onPick:k=>createBlankEntry(k)});
    // 新建 opens the entry with its name field focused and selected, ready to be renamed (TitleEdit nameKey).
    React.useEffect(()=>{if(!naming||selected?.id!==naming)return;setNaming(null);openTitleEdit(naming);},[naming,selected?.id]);
    const busy=work.busy&&h('p',{className:'ap-loading',role:'status'},h(Spinner),(globalThis.__dshTavernT?.("common.ce9fd54c") ?? "正在处理…"));
    const foot=(notice||work.error||lampWork.error||busy||actions.status||actions.work.error||scope?.error||pack?.diagnostics?.length)&&h('div',{className:'ap-pack-foot'},busy,actions.status,
      pack?.diagnostics?.map(row=>h('p',{key:JSON.stringify(row.ref),className:'ap-hint-line',role:'status'},h(Glyph,{name:'warning'}),(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.070d2750", { p0: row.name||row.ref.assetId, p1: row.message }) : ('模组「'+(row.name||row.ref.assetId)+'」不可用：'+row.message+'。请安装新格式发行包；其它素材继续可用。')))),
      notice&&h('p',{className:'ap-notice',role:'status'},h('span',null,notice.text),notice.packId&&onOpenPack&&h(Button,{className:'ap-hint-chip',onClick:()=>{audio.stop();onOpenPack(notice.packId);}},(globalThis.__dshTavernT?.("common.65fc81e1") ?? "打开"))),
      h(ErrorBox,{error:work.error}),h(ErrorBox,{error:lampWork.error}),h(ErrorBox,{error:actions.work.error}),h(ErrorBox,{error:scope?.error}));
    return h(React.Fragment,null,h(Modal,{title:name,onClose:close,className:'ap-pack-modal',head,foot,initialFocus:'dialog',frame:pack?{...packDrop,onKeyDown:selectKeys}:undefined},
      !pack?(state.error?h(ErrorBox,{error:state.error,reload:state.reload}):h(Loading,{lead:true,count:8,className:'ap-pack-loading'})):empty||h('div',{className:'ap-pack-cols','data-kind':current||undefined,'data-detail':narrow&&detail&&!selecting||undefined},left,right)),
      actions.dialogs,
      pack&&gen.sheet&&h(GenSheet,{key:gen.sheet.id,gen,binding,pack,importSettei}),
      pack&&gen.dialog&&h(GenDialog,{key:gen.dialog.id,gen,binding,pack,commitFigure,importSettei,saveStyle}),gen.dialogs,
      pack&&modelImport&&h(ModelImportSheet,{binding,pack,pending:modelImport.pending,fixed:modelImport.fixed,onClose:()=>setModelImport(null),onImport:importModelHere}),
      pack&&automaticReview&&h(AutomaticWriteReview,{binding,packId,onClose:()=>setAutomaticReview(false),onChanged:automaticChanged}),
      pack&&tagSheet&&h(TagIconsSheet,{binding,pack,save:saveTagIcons,upload:uploadTagIcon,onClose:()=>setTagSheet(false)}),
      confirm&&h(ConfirmDialog,{...confirm,onClose:()=>setConfirm(null)}),moveAsk&&h(MoveConfirm,{move:moveAsk,onClose:()=>setMoveAsk(null)}),
      pack&&h(PackGenStyleUses));
  }
  // 素材包 ⋯ › 标签图标. An 物品 without its own picture shows the icon of its deepest
  // tag from the same pack (assetTags.icon); the icons travel with the pack. The strip is one chip per icon (picture · tag)
  // and a dashed ＋ that picks an image first and names it after the pack's most used tag still without an icon; the
  // chosen chip's 标签 / 图标 rows sit under the strip; ⋯ › 删除… is the shared multi-select (§三.15).
  function packTagChoices(manifest) {
    const counts=new Map();
    for(const asset of manifest.assets||[])if(asset.kind!=='sfx')for(const tag of assetTags.ancestors(asset.category))counts.set(tag,(counts.get(tag)||0)+1);
    return [...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'zh')).map(([tag])=>tag);
  }
  function TagIconsSheet({binding,pack,save,upload,onClose}) {
    const packId=pack.manifest.id,icons=pack.manifest.tagIcons||[],[selected,setSelected]=React.useState(null),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
    const [confirm,setConfirm]=React.useState(null),pick=useSelection(),input=React.useRef(null),target=React.useRef(null);
    const row=icons.find(icon=>icon.tag===selected),free=packTagChoices(pack.manifest).filter(tag=>!icons.some(icon=>icon.tag===tag));
    const run=async job=>{setBusy(true);setError('');try{return await job();}catch(e){setError(errorText(e));return null;}finally{setBusy(false);}};
    const newTag=()=>{if(free[0])return free[0];let name=(globalThis.__dshTavernT?.("assetPackUi.4a9223d8") ?? "新标签"),n=2;while(icons.some(icon=>icon.tag===name))name=(globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.b42e30ef", { p0: n++ }) : ('新标签 '+n++));return name;};
    const choose=tag=>{target.current=tag;input.current?.click?.();};
    const onFile=file=>{const tag=target.current;target.current=null;run(async()=>{await upload(tag,file);setSelected(tag);});};
    const rename=value=>{const tag=assetTags.normalize([value])[0]||'';if(!tag||tag===row.tag)return;run(()=>save(list=>list.map(icon=>icon.tag===row.tag?{...icon,tag}:icon))).then(done=>{if(done)setSelected(tag);});};
    const tagProblem=value=>{const tag=assetTags.normalize([value])[0]||'';return !tag?(globalThis.__dshTavernT?.("assetPackUi.53c4b648") ?? "请填写标签"):[...tag].length>120?(globalThis.__dshTavernT?.("assetPackUi.d4b0cbc8") ?? "标签最多 120 字"):tag!==row?.tag&&icons.some(icon=>icon.tag===tag)?(globalThis.__dshTavernT?.("assetPackUi.61c456e0") ?? "这个标签已有图标"):'';};
    const action=pick.on?h(SelectBar,{count:pick.ids.size,action:(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),danger:true,busy,onCancel:pick.stop,
        onAction:()=>askDelete(setConfirm,'asset-tag-icon',{title:(globalThis.__dshTavernT?.("assetPackUi.516c5083") ?? "删除所选标签图标？"),body:(globalThis.__dshTavernT?.("assetPackUi.9765ec41") ?? "物品和它们的标签保留；没有自己图片的物品改用上一级标签的图标或只显示文字。"),confirmLabel:(globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),danger:true},
          async()=>{const gone=pick.ids;await run(()=>save(list=>list.filter(icon=>!gone.has(icon.tag))));pick.stop();setSelected(null);})}):
      h(Popover,{label:(globalThis.__dshTavernT?.("assetPackUi.476af43e") ?? "标签图标操作"),trigger:({toggle,open})=>h(IconButton,{icon:'more',label:(globalThis.__dshTavernT?.("assetPackUi.f36c33a3") ?? "标签图标更多操作"),'aria-expanded':open,onClick:toggle}),
        content:close=>h(MenuItem,{disabled:!icons.length||busy,onClick:()=>{close();setSelected(null);pick.start();}},(globalThis.__dshTavernT?.("common.fd45f58a") ?? "删除…"))});
    return h(CatSheet,{title:(globalThis.__dshTavernT?.("assetPackUi.1bdc0a34") ?? "标签图标"),className:'ap-tag-icons-sheet',onClose:()=>{if(pick.on)pick.stop();else onClose();},busy,headTools:action},
      h('div',{className:'ap-tag-icons',role:'group','aria-label':(globalThis.__dshTavernT?.("assetPackUi.1bdc0a34") ?? "标签图标"),onKeyDown:e=>{if(e.key==='Escape'&&pick.on){e.stopPropagation();pick.stop();}}},
        icons.map(icon=>h('button',{key:icon.tag,type:'button',className:'ap-mod-chip ap-tag-icon-chip',disabled:busy,'aria-pressed':pick.on?undefined:selected===icon.tag,
          role:pick.on?'checkbox':undefined,'aria-checked':pick.on?pick.has(icon.tag):undefined,title:icon.tag,
          onClick:()=>pick.on?pick.flip(icon.tag):setSelected(selected===icon.tag?null:icon.tag)},
          h(Thumb,{binding,packId,hash:icon.media,label:icon.tag,className:'ap-mod-chip-art'}),h('span',{className:'ap-tag-icon-name'},icon.tag))),
        !pick.on&&icons.length<256?h(CatAddTile,{label:(globalThis.__dshTavernT?.("assetPackUi.ad1b560a") ?? "添加标签图标"),className:'ap-mod-chip-add',onClick:()=>{if(!busy)choose(newTag());}}):null),
      !icons.length?h(EmptyState,{compact:true,text:(globalThis.__dshTavernT?.("assetPackUi.5151fd11") ?? "还没有标签图标")}):null,
      !pick.on&&row?h(InlineGrid,{key:row.tag,label:row.tag,columns:1,className:'ap-tag-icon-fields'},
        h(InlineField,{kind:'text',label:(globalThis.__dshTavernT?.("common.ae0a7afe") ?? "标签"),value:row.tag,maxLength:120,disabled:busy,validate:tagProblem,onCommit:rename}),
        h(InlineRow,{label:(globalThis.__dshTavernT?.("assetPackUi.1f24c1e5") ?? "图标")},h(Button,{className:'ap-inline-link',disabled:busy,onClick:()=>choose(row.tag)},h(Glyph,{name:'upload'}),(globalThis.__dshTavernT?.("assetPackUi.90dcbc9c") ?? "换图")))):null,
      busy?h('p',{className:'ap-loading',role:'status'},h(Spinner),(globalThis.__dshTavernT?.("common.9ca32f98") ?? "正在保存…")):null,
      h(ErrorBox,{error}),
      h('input',{ref:input,type:'file',hidden:true,tabIndex:-1,accept:IMAGE_ACCEPT,onChange:e=>{const file=e.target.files?.[0];e.target.value='';if(file)onFile(file);else target.current=null;}}),
      confirm?h(ConfirmDialog,{...confirm,onClose:()=>setConfirm(null)}):null);
  }
  // the kinds present in the pack as one underline tab strip, ended by one 「…」 (owner 12-19: no 「更多」, and 新建 goes in
  // there too). (figure-editor r6): names only — no superscript counts on the tabs or in the menu (the list itself shows how
  // many). Kinds that do not fit the column go into 「…」 above its 新建<种类> items; the current kind always shows (kept in
  // order, so a late kind takes the last slot). Every tab stays rendered so it can be measured; overflowed ones are
  // invisible. Arrow keys / Home / End walk all present kinds (automatic activation); the menu walks with ↑↓.
  const fitKinds=(present,current,box)=>{
    if(!box)return present;const w=k=>box.widths[k]||0;if(present.reduce((s,k)=>s+w(k),0)<=box.avail)return present;
    let used=w(current);const keep=new Set([current]);
    for(const k of present){if(k===current)continue;if(used+w(k)>box.avail)break;keep.add(k);used+=w(k);}
    return present.filter(k=>keep.has(k));
  };
  // 新建条目: 「…」 lists the kinds that can be made (the open tab's kind first); the list's own 「＋ 新建<种类>」 row stays the
  // one-press way for the open kind. The menu floats, so on a phone it opens upwards or scrolls instead of being cut off.
  function PackKindNav({present,current,onSwitch,onNew,newBusy=false}) {
    const ref=React.useRef(null),refocus=React.useRef(false),[box,setBox]=React.useState(null),label=k=>kinds[k];
    (React.useLayoutEffect||React.useEffect)(()=>{const el=ref.current;if(!el||typeof ResizeObserver==='undefined')return;
      const measure=()=>{const widths={};for(const t of el.querySelectorAll('[role=tab][data-kind]'))widths[t.dataset.kind]=t.offsetWidth;
        const next={avail:el.clientWidth-(el.querySelector('.ap-kind-more-anchor')?.offsetWidth||40),widths};setBox(b=>JSON.stringify(b)===JSON.stringify(next)?b:next);};
      measure();const ro=new ResizeObserver(measure);ro.observe(el);return()=>ro.disconnect();},[present.join()]);
    React.useEffect(()=>{if(refocus.current){refocus.current=false;ref.current?.querySelector('[role=tab][aria-selected=true]')?.focus();}},[current]);
    const go=k=>{refocus.current=true;onSwitch(k);};
    const keys=e=>{const i=present.indexOf(current),n=present.length,step={ArrowRight:1,ArrowLeft:-1,Home:-i,End:n-1-i}[e.key];if(step===undefined)return;e.preventDefault();go(present[(i+step+n)%n]);};
    const shown=fitKinds(present,current,box),hidden=present.filter(k=>!shown.includes(k));
    const makeable=onNew?[...NEW_KINDS.filter(k=>k===current),...NEW_KINDS.filter(k=>k!==current)]:[];
    // (新建条目) the strip shows from one kind on. An empty pack has none (its page is the kinds).
    if(!present.length)return null;
    const menuLabel=globalThis.__dshTavernT?.("assetPackUi.e7621462")??'分类与新建';
    return h('div',{ref,className:'ap-pack-kinds'},
      h('div',{role:'tablist','aria-label':(globalThis.__dshTavernT?.("assetPackUi.c7d30a46") ?? "素材分类"),className:'ap-kind-tabs-line',onKeyDown:keys},present.map(k=>h('button',{key:k,type:'button',role:'tab','data-kind':k,
        'data-overflow':hidden.includes(k)||undefined,'aria-selected':k===current,tabIndex:k===current?0:-1,'aria-label':label(k),onClick:()=>onSwitch(k)},h('span',null,kinds[k])))),
      (hidden.length>0||makeable.length>0)&&h(Popover,{label:menuLabel,className:'ap-kind-more-anchor',float:true,limit:420,
        trigger:({toggle,open})=>h(IconButton,{icon:'more',label:menuLabel,className:'ap-icon-button ap-kind-more','aria-haspopup':'menu','aria-expanded':open,onClick:toggle}),
        content:close=>h(KindMenu,{list:hidden,onPick:k=>{close();go(k);},make:makeable,makeBusy:newBusy,onMake:k=>{close();onNew(k);}})}));
  }
  // The strip's 「…」 menu: the kinds that did not fit (tabs), then — a line between — 新建<种类> for each kind that can be
  // made, each with its glyph. ↑↓ / Home / End walk the items.
  function KindMenu({list,onPick,make=[],makeBusy=false,onMake}) {
    const ref=React.useRef(null);
    React.useEffect(()=>{ref.current?.querySelector('button:not(:disabled)')?.focus();},[]);
    const move=e=>{const items=[...ref.current.querySelectorAll('button:not(:disabled)')],i=items.indexOf(document.activeElement),n=items.length,next={ArrowDown:i+1,ArrowUp:i-1,Home:0,End:n-1}[e.key];if(next===undefined||!n)return;e.preventDefault();items[(next+n)%n].focus();};
    return h('div',{ref,className:'ap-kind-menu',role:'menu',onKeyDown:move},
      list.map(k=>h('button',{key:k,type:'button',role:'menuitem','aria-label':kinds[k],className:'ap-menu-item ap-kind-option',onClick:()=>onPick(k)},h(KindIcon,{kind:k}),h('span',null,kinds[k]))),
      list.length>0&&make.length>0&&h('div',{className:'ap-menu-sep',role:'separator'}),
      make.map(k=>h('button',{key:'new-'+k,type:'button',role:'menuitem','aria-label':newKindLabel(k),disabled:makeBusy,className:'ap-menu-item ap-kind-option',onClick:()=>onMake(k)},
        h(Glyph,{name:'plus'}),h('span',null,newKindLabel(k)))));
  }  // Category glyphs for the pack navigation (the old 素材库 rail had one per kind).
  const kindGlyphs={timers:'M8 14a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM6.5 1.5h3M8 4V2M8 9V6.5M12 4.5l1-1',backgrounds:'M2.5 3.5h11v9h-11zM2.5 10.5l3-3 3 3 2-2 3 3',music:'M6 12.5V4l7-1.5V11M6 12.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zM13 11a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0z',sfx:'M3 8h1.5M6 5v6M8.5 3v10M11 5.5v5M13.5 7v2',ambience:'M2 6.5c2-1.5 4-1.5 6 0s4 1.5 6 0M2 10c2-1.5 4-1.5 6 0s4 1.5 6 0',looks:'M8 2.5l1.4 3.6 3.6 1.4-3.6 1.4L8 12.5l-1.4-3.6L3 7.5l3.6-1.4z',widgets:'M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z',figures:'M8 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM3.5 13.5c.6-2.6 2.3-4 4.5-4s3.9 1.4 4.5 4',
    // packs-v3: 舞台皮肤 (a screen with a dialogue box) and 演出 (a clapperboard) were missing.
    skins:'M3 2.5h10a.5.5 0 0 1 .5.5v10a.5.5 0 0 1-.5.5H3a.5.5 0 0 1-.5-.5V3a.5.5 0 0 1 .5-.5zM4.5 9h7v3h-7zM4.5 5h3',performances:'M2.5 7h11v6.5h-11zM2.5 7 3.6 3.4l9.6 1.2L12.8 7M6.3 3.8 5.4 7M9.8 4.2 9 7',
    // 演出风格 — the director's megaphone.
    directions:'M2.5 6.2h2.2l6.3-3.2v10l-6.3-3.2H2.5zM4.7 9.8l1 3.4M13 6.5v3',
    // 入场演出: a point of light inside the rings of a tunnel.
    entrances:'M8 9.2a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4zM8 12.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM8 1.5v1M8 13.5v1M1.5 8h1M13.5 8h1',
    // 视频: a film frame with a play triangle.
    videos:'M2 3.5h12v9H2zM2 5.5h12M2 10.5h12M6.8 6.6v2.8L9.2 8z',
    // 其他: a folder (the files a card's plugin reads for its own screens).
    other:'M1.5 3.5h4.5l1.5 1.5h7v7.5h-13zM1.5 6.5h13',
    // 物品: a parcel.
    props:'M2.5 5 8 2.5 13.5 5v6.5L8 14l-5.5-2.5zM2.5 5 8 7.5 13.5 5M8 7.5V14M5.2 3.8l5.5 2.5'};
  function KindIcon({kind}) { return h('svg',{className:'ap-kind-icon',width:16,height:16,viewBox:'0 0 16 16',fill:'none','aria-hidden':true},h('path',{d:kindGlyphs[kind==='cg'?'backgrounds':kind],stroke:'currentColor',strokeWidth:1.2,strokeLinecap:'round',strokeLinejoin:'round'})); }
  // @include asset-pack-widgets.js
  // @include widget-settings-ui.js
  // @include asset-pack-style-ui.js
  // @include asset-pack-entry-ui.js
  // @include asset-pack-cg-ui.js
  // @include asset-pack-figure-ui.js
  // @include asset-pack-spine-ui.js
  // @include asset-pack-import-ui.js
  // @include asset-pack-voice-ui.js
  // @include asset-pack-opening-ui.js
  // @include asset-pack-catalogue-ui.js
  // @include asset-pack-setup-ui.js
  // @include asset-pack-character-ui.js
  const prepareImage = prepareImageOverride || browserPrepareImage;
  // @include mod-library.js
  // The stage package's pages — asset-pack-{gen,card,engine}-ui.js and mod-manager.js of dsh-tavern-stage — are not in this
  // bundle (the stage is a plugin of its own). When the stage client mounts (gal-stage.js bindStageViews → entry.js
  // createStageAssetPackViews) it builds them over this closure's names (stageScope.names) and binds its own here (stageScope.bind):
  // the core pages below reach them by name once bound. 素材库, the 舞台 tab, the 设置 rows and the DSH card export hold the stage
  // client first (galStageHold) and wait on stageScope.use(); a card without the stage never loads them.
  let CandidateArt, CandidateImageView, FigureGenTab, GEN_ART_ROLE, GEN_CELL_WORDS, GEN_PROBLEMS, GEN_REASONS, GEN_REF_LIMIT, GenCellStatus, GenDialog, GenFaceCandidate, GenFaceMarks, GenGateNote, GenOutfitTool, GenRefChip, GenSheet, GenStageCandidate, GenStageWait, GenTileDecide, ManagedModSection, PackPreviews, StageAvatar, StageKindJump, genBasis, genCell, genFailText, genKey, genMenuKeys, genOutfitPlan, genOwnSprite, genPromptFor, genReadUpload, stageBytesText, stageFigure, stageFigureRows, stageKindPacks, stagePackBytes, stageSwitchTag, unbindPatch, useAssetGen, useElapsed, useGenNote, useManagedModControls, useStageWriter;
  const stageScope=(()=>{
    const listeners=new Set();let views=null,demand=null;
    const notify=()=>{for(const fn of [...listeners])fn();};
    const take=next=>{({CandidateArt, CandidateImageView, FigureGenTab, GEN_ART_ROLE, GEN_CELL_WORDS, GEN_PROBLEMS, GEN_REASONS, GEN_REF_LIMIT, GenCellStatus, GenDialog, GenFaceCandidate, GenFaceMarks, GenGateNote, GenOutfitTool, GenRefChip, GenSheet, GenStageCandidate, GenStageWait, GenTileDecide, ManagedModSection, PackPreviews, StageAvatar, StageKindJump, genBasis, genCell, genFailText, genKey, genMenuKeys, genOutfitPlan, genOwnSprite, genPromptFor, genReadUpload, stageBytesText, stageFigure, stageFigureRows, stageKindPacks, stagePackBytes, stageSwitchTag, unbindPatch, useAssetGen, useElapsed, useGenNote, useManagedModControls, useStageWriter}=next);};
    // The exact names the stage pages reference from this factory (its declarations and parameters) and from the core client.
    const names={useFigureLook, GenLookFields, CastVoiceList, useReadingPointers, useSystemVoicePacks, VoicePicker, VoiceRowPlay, VoiceAddDialog, VoiceLangChip, VoiceOptionPick, VoiceLoading, VoiceLoadError, defaultCastVoices, voiceErrorText, CommitInput, useVoicePreview, useVoiceReadiness, useVoiceWriter, figureVoiceSpec, voiceSourceId, figureVoiceLanguage, sampleText, voiceServiceName, voiceLanguageName, primaryLanguage, openVoiceSettings, voiceSourceUnset, React, Actions, BustArt, Button, CAST_FACE, CardCover, CardImportSheet, CatAddTile, CatBand, CatSheet, CatSub, ConfirmDialog, askDelete, hiddenConfirms, ErrorBox, FigureCastFace, Glyph, Help, HintLine, IconButton, ImageFramer, KIND_ORDER, KindSortTools, LampMenu, Loading, MOD_GLYPHS, MenuItem, ModEntries, Modal, NewFigurePage, PackImageView, PackList, PackModal, PackRow, PackSearchBox, Popover, RevealImg, STAGE_NAMES, Silhouette, StageModPage, StageModSection, StageOpenings, StageSection, StageSetupWizard, SubpageHead, SwitchRow, Thumb, UploadButton, VOICE_PROVIDERS, catBusyLabel, cellMenuTrigger, clone, downloadPackMedia, emotionMapped, emotionState, errorText, figureAvatar, figureEditorEmotions, figureOutfitView, globalFirst, glyphs, h, holdMedia, keywordProblem, kindGlyphs, kinds, loadPackDetail, loadPackRows, newResourceKey, openingMenuFocus, openingMenuKeys, orderPacks, outfitEmotionRows, outfitHead, outfitImageId, packCount, packFilter, packRowClick, splitKeywords, spriteSlotTakesStill, stageMissing, stageSetupCardPack, stageSetupReady, standInValue, stateBust, subpageKeys, switchRowClick, useLoad, usePackScope, usePackSort, useStageFold, useStageSetupAutoOpen, useVoiceLoad, useVoiceRefresh, validDraft, voiceIssueText, voiceNeedle, voiceMatches,
      EmptyState, DecisionModelField, InlineAdd, InlineField, InlineGrid, InlineRow, OverrideDot, ResetButton, ScopeSwitch, Segmented, Slider, Spinner, Switch, TextArea, browserSpeechVoiceList, directorCommands, playerErrorText, selectFigureAvatar, selectPackAvatar, GenStyleLine, genStyleFromText, CardGenStyleSection};
    return {names, get views(){return views;}, bound:()=>views!==null,
      request(){if(views===null)demand?.();},
      onDemand(fn){demand=fn;if(views===null&&listeners.size)fn?.();return()=>{if(demand===fn)demand=null;};},
      bind(next){views=next;take(next);live2dKit=next.live2dKit||live2dOption;notify();return()=>{if(views!==next)return;views=null;take({});live2dKit=live2dOption;notify();};},
      // whether the stage pages are bound (a React external store; re-renders the caller on bind / unbind).
      use(){return React.useSyncExternalStore(fn=>{listeners.add(fn);if(views===null)demand?.();return()=>listeners.delete(fn);},()=>views!==null);}};
  })();
  // The stage pages' names on the returned API read live from the bound views (undefined until the stage client mounts).
  const stageExposed=(target,list)=>{for(const name of list)Object.defineProperty(target,name,{enumerable:true,get:()=>{if(stageScope.views===null)stageScope.request();return stageScope.views?.[name];}});return target;};
  // 素材库 manages packs only; the per-card page lives in the Tavern 舞台 tab (StagePanel).
  // packs-v3: the tab is only the pack list; a pack opens the shared modal. A deep link from 舞台设置 or the character
  // window (props.nav.take()) opens the modal at that pack / kind / figure. No basic/advanced split.
  function App(props) {
    const [open,setOpen]=React.useState(null),[filter,setFilter]=React.useState(null),[available,setAvailable]=React.useState(true);
    const binding=props.binding;
    React.useEffect(()=>{setAvailable(true);if(props.enabled===true)return binding?.onUnavailable?.(()=>setAvailable(false));},[binding,props.enabled]);
    React.useEffect(()=>{if(props.enabled!==true||!props.nav)return;const consume=()=>{const next=props.nav.take();if(!next)return;setFilter({kind:next.kind||''});setOpen(next.packId?{...next,at:Date.now()}:null);};consume();return props.nav.subscribe(consume);},[props.nav,props.enabled]);
    if(props.enabled!==true)return null;
    if(!available||!binding?.service||binding.service.apiVersion!==2)return h('section',{className:'ap-ui',role:'status'},h('p',{className:'ap-empty'},(globalThis.__dshTavernT?.("assetPackUi.15c73d81") ?? "素材插件不可用")));
    return h('div',{className:'ap-ui ap-library'},
      h('header',{className:'ap-head'},h('h2',null,(globalThis.__dshTavernT?.("assetPackUi.cb53997e") ?? "舞台素材"))),
      h(Home,{binding,open,onOpen:setOpen,sessionId:props.sessionId,cardPath:props.cardPath,cardStamp:props.cardStamp,filter,nav:props.nav}));
  }
  // Modal, Button, IconButton: the house dialog for the host's own dialogs too (人物卡更新, card-update-dialog.js).
  // SwitchRow, Popover, MenuItem, HintLine, Glyph: the panel rows and menus 本局设置 shares (conversation-settings.js).
  // LampMenu, WindowedItems: the 世界书 page's entry lamps and its long entry lists.
  // ImageFramer: 人物卡库's 调整封面 (useTavernCardCover, card-library.js).
  const api=stageExposed({App,Home,StageSection,SubpageHead,CardGenStyleSection,Modal,Button,IconButton,ImageFramer,SwitchRow,Popover,MenuItem,useContextMenu,HintLine,Glyph,LampMenu,WindowedItems,PackPreviewList,KIND_ORDER,kinds,ModDetail,StageModSection,StageModPage,PackModal,PackRow,PackStateTag,SortMenu,PackSearchBox,EntryDetail,FigureDetail,applyEntryFields,splitKeywords,ConflictDialog,CardImportSheet,CardUrlSheet,
    // the stage pages' seam: names in (stageScope.names), bind / use (gal-stage.js, asset-launcher.js, settings.js).
    stageScope,
    // the manager and the card's mod section, for tests and the offline screenshot harness.
    mods:stageExposed({},['ModManager','ManagedModSection','modSwitchWord']),
    // the sheets, for tests and the offline screenshot harness.
    catalogue:{PackGetSheet,CatalogueSourcesSheet,CatalogueUpdateSheet,CatalogueJobSheet,startCatalogueDownload},
    // entering 舞台模式 opens 设置向导 once per card (stageSetupGate).
    stageSetup,
    stage:stageExposed({openingPatch,openingPreview,stageMissing,simpleSpriteImages,replaceOutfitSprite,emotionSlot,get RETURN_KEY(){if(stageScope.views===null)stageScope.request();return stageScope.views?.STAGE_RETURN_KEY;}},
      ['directorPromptRows','directorWire','directorPieceName','directorPromptRow','promptToolDefs','PromptOps','PromptPieces','PromptCatalogue','catalogueEntries','commandInfo','PromptTools','PromptAt','promptHeadClick','promptJson','promptJsonText','judgePromptRows','promptTokenEstimate','storyPromptRows','promptSources','promptPackScope','stagePrefs','stageActive','stagePatch','stageSwitchPatch','stageEnable','unbindPatch','writeStageReturn'])},
    // the 舞台 tab (StagePanel / StagePage / EnginePage), 读音词典 and the DSH card export sheet.
    ['ModManagerEntry','StagePanel','StagePage','EnginePage','ReadingsEditor','DshCardExportSheet']);
  return api;
}
