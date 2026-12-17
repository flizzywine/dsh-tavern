// Legacy Helper APIs return synchronously. Recent rows are already local; an
// explicit old-floor read uses a narrow, revision-pinned read-only capability.
// Never return a placeholder as if it were a real historical message.
function createTavernHistoryReader({context,install,request}) {
    const recent = new Map();
    let scope;
    function remote(args) {
        const xhr = new XMLHttpRequest();
        const url = new URL('/api/dsh-tavern/helper-history', document.baseURI);
        url.searchParams.set('cap',args.token);
        url.searchParams.set('from',String(args.from));
        url.searchParams.set('to',String(args.to));
        xhr.open('GET',url.href,false);
        xhr.send();
        if(xhr.status!==200)throw new Error((globalThis.__dshTavernT?.("helperHistory.0052f649") ?? "历史读取失败，请刷新会话后重试"));
        return JSON.parse(xhr.responseText);
    }
    return function read(id) {
        const state=context(), row=state.messages && state.messages[id];
        if (!Number.isInteger(id) || id < 0 || id >= (state.messages?.length || 0)) return row;
        if (row && !row.stub) return row;
        const access=state.historyAccess;
        if(!access && !row)return row;
        if(!access)throw new Error((globalThis.__dshTavernT?.("helperHistory.194c6a55") ?? "历史消息尚未加载"));
        const key = JSON.stringify([state.chatId, state.lifecycleRevision, state.stateRevision, access.token]);
        if (key !== scope) { scope = key; recent.clear(); }
        if (recent.has(id)) {
            const cached = recent.get(id);
            recent.delete(id);
            recent.set(id, cached);
            return cached;
        }
        const hostRead = window.__dshTavernReadHelperHistory;
        const result = typeof hostRead === 'function' && !request
            ? hostRead(access.token, id)
            : (request || remote)({token:access.token,revision:access.revision,from:id,to:id});
        const loaded=result.messages && result.messages[0];
        if(!Array.isArray(result?.messages) || result.revision!==access.revision || result.messages.length!==1 || loaded?.message_id!==id || loaded.stub)throw new Error((globalThis.__dshTavernT?.("helperHistory.fa731356") ?? "历史消息版本不匹配"));
        install?.(loaded);
        recent.set(id, loaded);
        if (recent.size > 32) recent.delete(recent.keys().next().value);
        return loaded;
    };
}

function tavernHelperWindowContext(view) {
    const {messageCount, from, to} = view.historyWindow;
    const helper = view.tavernHelper;
    const messages = helper.messages.length === messageCount ? helper.messages.slice(from, to + 1) : helper.messages;
    return {...helper, messages, messageWindowLength: messageCount};
}

function indexTavernHelperMessages(context, index) {
    const {messageWindowLength, messages = [], ...header} = context;
    return {...header, messages: messageWindowLength === undefined
        ? index.from(messages)
        : index.fromEntries(messages.filter(row => row && !row.stub).map(row => [row.message_id, row]), messageWindowLength)};
}
