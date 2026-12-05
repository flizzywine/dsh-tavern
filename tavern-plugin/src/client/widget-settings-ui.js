// one declaration-driven renderer for a widget's shared pack defaults (its only appearance settings).
// Galgame panel language: hairline rows, no boxes inside the dialog, no grey notes —
// explanations live in 「?」 tips, states that need attention are ⚠ chips beside the field they belong to.
function WidgetSettingRange({field,value,onCommit,label}) {
  const [draft,setDraft]=React.useState(value),dragging=React.useRef(false);
  React.useEffect(()=>{if(!dragging.current)setDraft(value);},[value]);
  const clamp=n=>Math.max(field.min,Math.min(field.max,Number((field.min+Math.round((n-field.min)/field.step)*field.step).toFixed(3))));
  const move=e=>{const r=e.currentTarget.getBoundingClientRect();const next=clamp(field.min+(e.clientX-r.left)/r.width*(field.max-field.min));setDraft(next);return next;};
  const ratio=Math.max(0,Math.min(1,(draft-field.min)/(field.max-field.min)));
  return h('div',{className:'ap-widget-range'},h('div',{className:'ap-widget-slider',role:'slider',tabIndex:0,'aria-label':label,'aria-valuemin':field.min,'aria-valuemax':field.max,'aria-valuenow':draft,'aria-valuetext':draft+(field.unit||''),style:{'--ratio':ratio},
    onPointerDown:e=>{dragging.current=true;e.currentTarget.setPointerCapture(e.pointerId);move(e);},onPointerMove:e=>{if(dragging.current)move(e);},onPointerUp:e=>{if(dragging.current){const next=move(e);dragging.current=false;onCommit(next);}},onPointerCancel:()=>{dragging.current=false;setDraft(value);},
    onKeyDown:e=>{const n=({ArrowLeft:draft-field.step,ArrowDown:draft-field.step,ArrowRight:draft+field.step,ArrowUp:draft+field.step,Home:field.min,End:field.max})[e.key];if(n!==undefined){e.preventDefault();const next=clamp(n);setDraft(next);onCommit(next);}}},
    h('span',{className:'ap-widget-slider-fill'}),h('span',{className:'ap-widget-slider-thumb'})),
    // the exact value is an inline number beside the slider (no box).
    h(InlineField,{kind:'number',label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("widgetSettingsUi.849df2b0", { p0: label }) : (label+' 数值')),hideLabel:true,className:'ap-widget-number',unit:field.unit||undefined,min:field.min,max:field.max,step:field.step,value,
      validate:n=>stageWidgetSettingValue(field,n)?'':(globalThis.__dshTavernT?.("widgetSettingsUi.34bcd2ba") ?? "数值不符合范围或步长"),onCommit:onCommit}));
}
const widgetSettingStatus={ready:(globalThis.__dshTavernT?.("widgetSettingsUi.b166c863") ?? "已解析"),truncated:(globalThis.__dshTavernT?.("widgetSettingsUi.bf37b3c0") ?? "文字过长，已截断"),missing:(globalThis.__dshTavernT?.("widgetSettingsUi.8540a6da") ?? "变量路径没有值"),unavailable:(globalThis.__dshTavernT?.("widgetSettingsUi.8338708e") ?? "此阅读点没有可用快照"),'type-mismatch':(globalThis.__dshTavernT?.("widgetSettingsUi.d1b18d0f") ?? "变量类型不符，使用固定默认值"),'invalid-setting':(globalThis.__dshTavernT?.("widgetSettingsUi.5f79f3c8") ?? "保存值已不适用"),'invalid-binding':(globalThis.__dshTavernT?.("widgetSettingsUi.55ae7894") ?? "绑定已不适用"),'asset-unavailable':(globalThis.__dshTavernT?.("widgetSettingsUi.e9285007") ?? "图片未授权、已停用或缺失"),'image-format':(globalThis.__dshTavernT?.("widgetSettingsUi.7f07cc6e") ?? "图片格式不支持"),'image-bytes':(globalThis.__dshTavernT?.("widgetSettingsUi.1f4e1805") ?? "图片超过 8 MiB 限额"),'image-pixels':(globalThis.__dshTavernT?.("widgetSettingsUi.f8dee9b5") ?? "图片尺寸或像素超过限额"),'image-projection':(globalThis.__dshTavernT?.("widgetSettingsUi.5434928e") ?? "图片压缩后仍超过限额"),'image-decode':(globalThis.__dshTavernT?.("widgetSettingsUi.c30b2ee7") ?? "图片解码失败"),loading:(globalThis.__dshTavernT?.("widgetSettingsUi.62e51561") ?? "正在读取"),suspended:(globalThis.__dshTavernT?.("widgetSettingsUi.4856653c") ?? "模组暂停，未读取"),revoked:(globalThis.__dshTavernT?.("widgetSettingsUi.92caa669") ?? "模组授权已失效"),'position-changed':(globalThis.__dshTavernT?.("widgetSettingsUi.4a2cc028") ?? "阅读位置已变化")};
const widgetSnapshotLabels={exact:(globalThis.__dshTavernT?.("widgetSettingsUi.837f265f") ?? "本轮已保存"),inherited:(globalThis.__dshTavernT?.("widgetSettingsUi.4935378b") ?? "前轮已保存"),'saved-unverified':(globalThis.__dshTavernT?.("widgetSettingsUi.47f7e12f") ?? "已保存但未验证"),'live-only':(globalThis.__dshTavernT?.("widgetSettingsUi.9fcd21b9") ?? "仅当前会话"),unavailable:(globalThis.__dshTavernT?.("widgetSettingsUi.b6c11ae2") ?? "无可用快照")};
// Ready values read as plain information; anything else is a ⚠ chip. A loading read shows the shared spinner (150ms).
function WidgetSettingFeedback({feedback}) {
  const shown=feedback.value===null?(globalThis.__dshTavernT?.("widgetSettingsUi.7184c3df") ?? "模组默认"):typeof feedback.value==='object'?(globalThis.__dshTavernT?.("widgetSettingsUi.95dd9690") ?? "素材图片"):String(feedback.value);
  const snapshot=feedback.snapshot&&(widgetSnapshotLabels[feedback.snapshot.kind]+(feedback.snapshot.turn==null?'':(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.7fc0ecfd", { p0: feedback.snapshot.turn }) : ('（第 '+feedback.snapshot.turn+' 轮）'))));
  const ok=feedback.status==='ready',loading=feedback.status==='loading';
  return h('p',{className:'ap-widget-feedback'+(ok?' is-ready':loading?' is-loading':' is-warning'),role:'status','data-setting-status':feedback.status},
    loading?h(Spinner,{key:'loading'}):!ok&&h('span',{className:'ap-hint-mark','aria-hidden':true},h(Glyph,{name:'warning'})),
    h('span',null,(widgetSettingStatus[feedback.status] || (globalThis.__dshTavernT?.("widgetSettingsUi.bd15b2e1") ?? "当前不可用"))+(globalThis.__dshTavernT?.("widgetSettingsUi.bfbcade6") ?? "；当前显示：")+shown),
    snapshot&&h('span',{className:'ap-widget-snapshot','data-kind':feedback.snapshot.kind},snapshot));
}
// appearance lives only in the pack (settingsDefaults). A field that
// uses the widget's own default shows nothing; a field the pack changed shows a quiet 「已修改」 and its reset. Which card
// variable a slot reads is the card's 变量对照 (舞台设置), never this form.
function WidgetSettingField({document:declaration,field,value,changed,binding,packs,boundPackIds=[],feedback,stageColor,onChange,onReset}) {
  const label=stageWidgetSettingLabel(declaration,field.label),help=field.help&&stageWidgetSettingLabel(declaration,field.help);
  const validate=next=>stageWidgetSettingValue(field,next)?'':(globalThis.__dshTavernT?.("widgetSettingsUi.c9d24266") ?? "值不符合模组声明");
  const choices=(rows,current,change,groupLabel=label)=>h('div',{className:'ap-segmented',role:'group','aria-label':groupLabel,onKeyDown:e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key))return;const nodes=[...e.currentTarget.querySelectorAll('button')],at=nodes.indexOf(document.activeElement);e.preventDefault();nodes[(at+(e.key==='ArrowRight'?1:nodes.length-1))%nodes.length]?.focus();}},rows.map(([key,text])=>h(Button,{key,'aria-pressed':current===key,onClick:()=>change(key)},text)));
  const marker=changed&&h('span',{className:'ap-widget-modified'},(globalThis.__dshTavernT?.("common.c920e429") ?? "已修改"));
  const reset=changed&&h(Button,{className:'ap-icon-button ap-widget-reset','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("widgetSettingsUi.6aa8bb05", { p0: label }) : ('恢复默认 '+label)),title:(globalThis.__dshTavernT?.("common.a191935b") ?? "恢复默认"),onClick:onReset},h(Glyph,{name:'reset'}));
  let control=null;
  if(field.type==='toggle')control=h(Button,{className:'ap-widget-switch',role:'switch','aria-label':label,'aria-checked':value,onClick:()=>onChange(!value)},h('span',{className:'ap-widget-knob','aria-hidden':true}),h('span',{className:'ap-widget-switch-text'},value?(globalThis.__dshTavernT?.("common.256783b7") ?? "开启"):(globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭")));
  else if(field.type==='choice')control=choices(field.choices.map(item=>[item.value,stageWidgetSettingLabel(declaration,item.label)]),value,onChange);
  else if(field.type==='range')control=h(WidgetSettingRange,{field,value,onCommit:onChange,label});
  else if(field.type==='pack-asset'){
    // One control showing the current choice; it opens the shared background picker (the opening editor's: search,
    // pack groups, lazy thumbnails). Groups: 全局启用 → 本卡使用 → other installed packs; 「模组默认」 comes first.
    // 全局 (blue) before 本卡 (green), like every global / card list.
    const usable=packs.filter(pack=>!pack.error&&pack.manifest.assets.some(asset=>asset.kind===field.kind&&asset.enabled&&asset.media));
    const rank=pack=>binding?.globalEnabledPackIds?.includes(pack.manifest.id)?0:boundPackIds.includes(pack.manifest.id)?1:2;
    const ordered=usable.map((pack,i)=>[rank(pack),i,pack]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]).map(row=>row[2]);
    const options=[{value:'',label:(globalThis.__dshTavernT?.("widgetSettingsUi.7184c3df") ?? "模组默认")},...ordered.flatMap(pack=>pack.manifest.assets.filter(asset=>asset.kind===field.kind&&asset.enabled&&asset.media)
      .map(asset=>({value:openingRefKey({packId:pack.manifest.id,assetId:asset.id}),label:asset.name,group:pack.manifest.name,packId:pack.manifest.id,hash:asset.media})))];
    const current=openingRefKey(value);
    if(value&&!options.some(o=>o.value===current))options.splice(1,0,{value:current,label:(globalThis.__dshTavernT?.("widgetSettingsUi.1fa36620") ?? "所选图片不可用")});
    control=h(OpeningPicker,{label,value:current,options,
      art:o=>o.hash?h(Thumb,{binding,packId:o.packId,hash:o.hash,label:o.label,className:'ap-thumb ap-picker-art'}):h('span',{className:'ap-picker-art','data-default':!o.value||undefined,'aria-hidden':true},!o.value&&h(Glyph,{name:'palette'})),
      onChange:key=>{const [packId,assetId]=key.split('/');onChange(key?{packId,kind:field.kind,assetId}:null);}});
  }
  const selectedPack=field.type==='pack-asset'&&value&&packs.find(pack=>pack.manifest.id===value.packId),selectedImage=selectedPack?.manifest?.assets.find(asset=>asset.kind==='backgrounds'&&asset.id===value.assetId);
  // every field is one 「label value」 row — a text / colour / long choice
  // is a InlineField (value read as text, edited in place; the colour's palette and hex in its popup, 自动 = 跟随舞台),
  // a switch, a short choice, a slider or the picture picker sits in the same row (InlineRow). 已修改 and the reset follow
  // the value.
  const trail=changed?h(React.Fragment,null,marker,reset):null,helpTip=help?h(Help,{text:help,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: label }) : (label+' 说明'))}):null;
  const hexDefault=typeof field.default==='string'&&/^#[0-9a-f]{6}$/i.test(field.default)?field.default:undefined;
  const row=field.type==='colour'?h(InlineField,{kind:'color',label,help:helpTip,trail,auto:stageColor||hexDefault,value:value==='stage'?'':value||'',
      onCommit:next=>next?onChange(next.toLowerCase()):field.stageToken?onChange('stage'):onReset()}):
    field.type==='choice'&&field.choices.length>4?h(InlineField,{kind:'menu',label,help:helpTip,trail,value,options:field.choices.map(item=>({value:item.value,label:stageWidgetSettingLabel(declaration,item.label)})),onCommit:onChange}):
    control?h(InlineRow,{label,help:helpTip},control,trail):
    h(InlineField,{kind:'text',label,help:helpTip,trail,value:value??'',placeholder:(globalThis.__dshTavernT?.("common.287a1d10") ?? "未填写"),trim:false,validate,onCommit:onChange});
  return h('section',{className:'ap-widget-setting','data-type':field.type,'data-changed':changed||undefined},row,
    feedback&&h(WidgetSettingFeedback,{feedback}),
    field.type==='pack-asset'&&value&&(!selectedImage?.enabled||!selectedImage.media?
      h(HintLine,{text:(globalThis.__dshTavernT?.("widgetSettingsUi.94c6566b") ?? "所选图片不可用；保留选择，运行时使用模组默认"),action:(globalThis.__dshTavernT?.("widgetSettingsUi.9063844b") ?? "改用模组默认"),onAction:()=>onChange(null)}):
      h('p',{className:'ap-widget-dependency',role:'status'},h(Glyph,{name:'stage'}),h('span',null,(globalThis.__dshTavernT ? globalThis.__dshTavernT("widgetSettingsUi.e32c18a2", { p0: selectedPack.manifest.name }) : ('图片来自「'+selectedPack.manifest.name+'」'))),h(Help,{text:(globalThis.__dshTavernT?.("widgetSettingsUi.088a74ea") ?? "跨包引用不会随本包导出；目标卡未使用此素材包时显示模组默认。"),label:(globalThis.__dshTavernT?.("widgetSettingsUi.7e00a8cb") ?? "图片依赖 说明")}))));
}
// The pack's shared look of a widget: one heading (外观 + 「?」), the declared fields, 全部恢复默认 once anything changed.
// the list rows are summaries; the picture picker reads entries, so the packs that hold
// pictures of a picker's kind are read in full (useFullPacksOfKinds); the picker lists nothing until they arrive.
const useWidgetPickerPacks=(binding,packs,kinds)=>useFullPacksOfKinds(binding,packs,kinds)||[];
function WidgetSettingsForm({declaration,defaults={},binding,packs:rows=[],boundPackIds=[],feedback,themeFeedback,onChange,onReset}) {
  const resetLabel=(globalThis.__dshTavernT?.("common.3eb6aa0f") ?? "全部恢复默认");
  const packs=useWidgetPickerPacks(binding,rows,[...new Set((declaration?.settingsSchema?.fields||[]).filter(field=>field.type==='pack-asset').map(field=>field.kind))]);
  if(!declaration?.settingsSchema?.fields.length)return h(EmptyState,{compact:true,text:(globalThis.__dshTavernT?.("widgetSettingsUi.3a7e5a7b") ?? "此模组没有可调设置")});
  const nativeItems=declaration.runtime==='items';
  const head=h('div',{className:'ap-widget-settings-head'},h('strong',{className:'ap-widget-settings-title'},nativeItems?(globalThis.__dshTavernT?.("common.7debf9cb") ?? "设置"):(globalThis.__dshTavernT?.("widgetSettingsUi.09b58aa3") ?? "外观")),
    h(Help,{text:nativeItems?(globalThis.__dshTavernT?.("widgetSettingsUi.dbd85233") ?? "所有用到这个模组的卡共享这里的设置；只改当前卡时，先复制到本卡素材包。库存映射使用卡片的变量对照。"):(globalThis.__dshTavernT?.("widgetSettingsUi.363aec4e") ?? "所有用到这个模组的卡都按这里显示。想让某张卡换个样子：打开那张卡，在 ⋯ 里选「复制到本卡素材包」，再改副本。"),label:nativeItems?(globalThis.__dshTavernT?.("widgetSettingsUi.4532ea57") ?? "设置 说明"):(globalThis.__dshTavernT?.("widgetSettingsUi.0b94f33f") ?? "外观 说明")}));
  let effective;
  try {effective=stageWidgetResolveSettings(declaration,defaults);}
  catch {return h('div',{className:'ap-widget-settings'},head,h(HintLine,{text:(globalThis.__dshTavernT?.("widgetSettingsUi.80bd3dec") ?? "模组设置合并后超出预算，此模组不可用；其它舞台功能不受影响"),action:resetLabel,onAction:onReset}));}
  const stageTheme=themeFeedback?.theme || {};
  const changedCount=declaration.settingsSchema.fields.filter(field=>effective.sources[field.key]==='shared').length;
  return h('div',{className:'ap-widget-settings'},head,
    themeFeedback?.corrected?.length>0&&h('p',{className:'ap-hint-line',role:'status','data-theme-correction':true},h('span',{className:'ap-hint-mark','aria-hidden':true},h(Glyph,{name:'warning'})),
      h('span',null,(globalThis.__dshTavernT?.("widgetSettingsUi.cc94a398") ?? "舞台文字对比度已修正：")+themeFeedback.corrected.map(key=>({surfaceText:(globalThis.__dshTavernT?.("widgetSettingsUi.4cc341a3") ?? "正文颜色"),muted:(globalThis.__dshTavernT?.("widgetSettingsUi.a9fcf20b") ?? "次要文字"),accentText:(globalThis.__dshTavernT?.("widgetSettingsUi.a57cadcd") ?? "强调色上的文字")})[key]).join('、')),h(Help,{text:(globalThis.__dshTavernT?.("widgetSettingsUi.c5cdb547") ?? "只改变显示，不改写设置或素材包。"),label:(globalThis.__dshTavernT?.("widgetSettingsUi.1f84ec79") ?? "对比度修正 说明")})),
    Object.values(effective.diagnostics).some(status=>/^invalid-/.test(status))&&h(HintLine,{text:(globalThis.__dshTavernT?.("widgetSettingsUi.8096c135") ?? "有设置已不适用，当前使用合法默认值"),action:resetLabel,onAction:onReset}),
    h('div',{className:'ap-widget-fields'},declaration.settingsSchema.fields.map(field=>h(WidgetSettingField,{key:field.key,document:declaration,field,value:effective.settings[field.key],changed:effective.sources[field.key]==='shared',binding,packs,boundPackIds,
      stageColor:field.stageToken?stageTheme[field.stageToken]:null,feedback:feedback?.fields?.[field.key] || (effective.diagnostics[field.key]?{value:effective.settings[field.key],status:effective.diagnostics[field.key]}:null),
      onChange:value=>onChange(field.key,'settings',value),onReset:()=>onChange(field.key,null)}))),
    changedCount>0&&h('div',{className:'ap-inline-actions ap-widget-reset-all'},h(Button,{className:'ap-link',onClick:onReset},h(Glyph,{name:'reset'}),resetLabel)));
}
function BackgroundStageTheme({asset,onCommit}) {
  const [fonts,setFonts]=React.useState([]);
  React.useEffect(()=>{let live=true;globalThis.tavernFonts?.list().then(rows=>{if(live)setFonts(rows);}).catch(()=>{});return()=>{live=false;};},[]);
  const labels={accent:(globalThis.__dshTavernT?.("widgetSettingsUi.6f67371e") ?? "强调色"),accentText:(globalThis.__dshTavernT?.("widgetSettingsUi.a57cadcd") ?? "强调色上的文字"),surface:(globalThis.__dshTavernT?.("widgetSettingsUi.d5e7aa3a") ?? "内容底色"),surfaceText:(globalThis.__dshTavernT?.("widgetSettingsUi.4cc341a3") ?? "正文颜色"),muted:(globalThis.__dshTavernT?.("widgetSettingsUi.a9fcf20b") ?? "次要文字"),border:(globalThis.__dshTavernT?.("widgetSettingsUi.84b640c8") ?? "边框颜色"),radius:(globalThis.__dshTavernT?.("widgetSettingsUi.465404bf") ?? "面板圆角"),fontFamily:(globalThis.__dshTavernT?.("widgetSettingsUi.f7bf6073") ?? "正文字体"),headingFont:(globalThis.__dshTavernT?.("widgetSettingsUi.71bdf22f") ?? "标题字体")};
  const values=asset.stageTheme || {};
  const commit=(key,value)=>onCommit(current=>{const stageTheme={...current.stageTheme};if(value===undefined)delete stageTheme[key];else stageTheme[key]=value;const next={...current};if(Object.keys(stageTheme).length)next.stageTheme=stageTheme;else delete next.stageTheme;return next;});
  return h('details',{className:'ap-widget-settings ap-stage-theme'},h('summary',null,(globalThis.__dshTavernT?.("widgetSettingsUi.831e837f") ?? "舞台配色（可选）"),h(Help,{text:(globalThis.__dshTavernT?.("widgetSettingsUi.b7a70f32") ?? "未指定的值由活动皮肤、背景自动配色和内置主题依次提供。文字对比度不足时仅修正显示，不改写本包。"),label:(globalThis.__dshTavernT?.("widgetSettingsUi.5e9792fa") ?? "舞台配色 说明")})),
    // one inline row per value — colours (自动 = 跟随舞台), the radius as a
    // number in px, the fonts as menus whose first item is 跟随舞台.
    h('div',{className:'ap-widget-fields ap-stage-theme-fields'},Object.entries(labels).map(([key,label])=>{const set=values[key]!==undefined;
      // A colour returns to the stage with its popup's 自动; the radius and the fonts have a reset beside the value.
      const reset=set&&['radius','fontFamily','headingFont'].includes(key)&&h(Button,{className:'ap-icon-button ap-widget-reset','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("widgetSettingsUi.750a3163", { p0: label }) : ('恢复跟随 '+label)),title:(globalThis.__dshTavernT?.("widgetSettingsUi.ca08a3d8") ?? "恢复跟随"),onClick:()=>commit(key,undefined)},h(Glyph,{name:'reset'}));
      const field=key==='fontFamily'||key==='headingFont'?h(InlineField,{kind:'menu',label,controlLabel:(globalThis.__dshTavernT ? globalThis.__dshTavernT("widgetSettingsUi.df34a671", { p0: label }) : ('舞台'+label)),trail:reset,value:values[key]||'',
          options:[{value:'',label:(globalThis.__dshTavernT?.("widgetSettingsUi.a01158f1") ?? "跟随舞台")},...(values[key]&&!fonts.some(font=>font.id===values[key])?[{value:values[key],label:(globalThis.__dshTavernT?.("widgetSettingsUi.d6c9147b") ?? "字体不可用")}]:[]),...fonts.map(font=>({value:font.id,label:font.family}))],onCommit:v=>commit(key,v||undefined)}):
        key==='radius'?h(InlineField,{kind:'number',label,controlLabel:(globalThis.__dshTavernT ? globalThis.__dshTavernT("widgetSettingsUi.df34a671", { p0: label }) : ('舞台'+label)),trail:reset,unit:'px',integer:false,min:0,max:40,optional:true,placeholder:(globalThis.__dshTavernT?.("widgetSettingsUi.a01158f1") ?? "跟随舞台"),value:values[key]??null,onCommit:v=>commit(key,v===null?undefined:v)}):
        h(InlineField,{kind:'color',label,controlLabel:(globalThis.__dshTavernT ? globalThis.__dshTavernT("widgetSettingsUi.df34a671", { p0: label }) : ('舞台'+label)),value:values[key]||'',onCommit:v=>commit(key,v?v.toLowerCase():undefined)});
      return h(React.Fragment,{key},field);})));
}
