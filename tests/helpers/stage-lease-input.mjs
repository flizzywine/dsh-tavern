import {readFile} from 'node:fs/promises'

const inline = await readFile(new URL('../../tavern-plugin/src/client/inline-field.js', import.meta.url), 'utf8')
const from = inline.indexOf('function TextArea(props) {'), to = inline.indexOf('\n}\n', from) + 3
const coreTextArea = ';window.coreTextArea=(()=>{' + inline.slice(from, to) + 'return TextArea})();'
export const extra = coreTextArea + `;(()=>{
  const leases=new Map(),watchers=new Set(),notify=()=>watchers.forEach(fn=>fn());
  window.stageLeasesFixture={publish(id,lease){leases.set(id,Object.freeze(lease));notify()},release(id,owner){if(leases.get(id)?.owner===owner){leases.delete(id);notify()}},
    get:id=>leases.get(id)||null,subscribe:(id,fn)=>{watchers.add(fn);return()=>watchers.delete(fn)},attach:()=>()=>{}};
  window.stageShellOptions=host=>{
    const base=host.options();
    const TextArea=window.coreTextArea;
    return {performances:{...base.performances,read:async()=>({kinds:[]})},choices:{...base.choices,TextArea},
      sourceWidgets:{...base.sourceWidgets,figureResolution:{resolveFigureName:(...args)=>base.speaker.resolve(...args)}}};
  };
})();`
