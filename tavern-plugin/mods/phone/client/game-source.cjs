'use strict';
// The card owns the messages. Only the display fields cross into the phone frame.
function gameSource(input) {
    if (!input) return null;
    const text = value => typeof value === 'string' && value.trim().length > 0;
    if (typeof input.onAction !== 'function' || !Array.isArray(input.contacts)) return null;
    const contacts = new Map();
    for (const row of input.contacts) {
        if (!text(row?.id) || row.id.length > 200 || contacts.has(row.id) || !text(row.name) || !(row.disabledReason === null || text(row.disabledReason)) || !Array.isArray(row.messages)) return null;
        const ids = new Set(), messages = [];
        for (const m of row.messages) {
            if (!text(m?.id) || ids.has(m.id) || !text(m.text) || !(m.side === 'in' || m.side === 'out' && ['queued','delivered','replied'].includes(m.status))) return null;
            ids.add(m.id);
            messages.push({id:m.id,side:m.side,text:m.text,sender:m.side === 'in' ? row.id : '$player',revealed:true,...(m.side === 'out' ? {status:m.status} : {})});
        }
        contacts.set(row.id,{id:row.id,name:row.name,kind:'direct',disabledReason:row.disabledReason,participants:[{id:row.id,name:row.name}],messages});
    }
    return {
        project(id) {
            const thread = contacts.get(id);
            return {game:true,threads:[...contacts.values()],threadKey:thread?.id ?? '',threadId:thread?.id ?? null,messages:thread?.messages ?? []};
        },
        act(action) {
            const thread = contacts.get(action.to);
            if (!thread || thread.disabledReason) return false;
            if (action.kind === 'send' && text(action.text)) return input.onAction({kind:'send',to:thread.id,text:action.text.trim()});
            if (action.kind === 'requestReply' && thread.messages.some(m => m.status === 'delivered')) return input.onAction({kind:'requestReply',to:thread.id});
            return false;
        },
    };
}
module.exports = {gameSource};
