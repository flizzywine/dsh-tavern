// null requests a read-only snapshot; an obsolete receipt cannot roll state back.
// Untouched history remains shared. This function also runs inside script iframes.
function applyTavernVariableReceipt(previous, delta, updateMessages) {
    if (previous && delta && delta.version === 2) {
        if (delta.chatId !== previous.chatId || delta.lifecycleRevision < Number(previous.lifecycleRevision || 0)) return previous;
        if (delta.lifecycleRevision !== Number(previous.lifecycleRevision || 0)) return null;
        if (delta.kind === 'transaction') {
            if (previous.transaction?.eventId !== delta.eventId) return previous;
            if (delta.sequence <= previous.transaction.sequence) return previous;
            if (delta.baseSequence !== previous.transaction.sequence || delta.sequence !== delta.baseSequence + 1) return null;
        } else if (delta.kind === 'committed') {
            if (delta.stateRevision < previous.stateRevision) return previous;
            if (delta.baseRevision !== previous.stateRevision || previous.messagesPending) return null;
        } else if (delta.kind === 'dispatch') {
            // The committed view may arrive between claiming and dispatching.
            // Its exact target revision is also a valid base for this draft.
            if (previous.transaction || (delta.baseRevision !== previous.stateRevision && delta.stateRevision !== previous.stateRevision) || previous.messagesPending) return null;
            if (delta.stateRevision === previous.stateRevision && delta.messageCount !== (previous.messages || []).length) return null;
        } else return null;
        const context = Object.assign({}, previous, delta.header || {}, {
            stateRevision: delta.stateRevision,
            transaction: { eventId: delta.eventId, sequence: delta.kind === 'dispatch' ? 0 : delta.sequence }
        });
        if (delta.kind === 'committed') delete context.transaction;
        const api = applyTavernVariableReceipt.indexApi;
        const length = delta.kind === 'dispatch' ? delta.messageCount : delta.kind === 'committed' ? (delta.messageCount ?? (previous.messages || []).length) : (previous.messages || []).length;
        if (delta.kind === 'committed' && length < (previous.messages || []).length) return null;
        if (!Number.isInteger(length) || length < 0 || length > 0xffffffff) return null;
        const entries = [];
        for (const source of delta.messages || []) {
            const index = source.message_id;
            if (!Number.isInteger(index) || index < 0 || index >= length) return null;
            const message = JSON.parse(JSON.stringify(source));
            // Dispatch used to decorate every floor. A compact floor must keep
            // these aliases too: official MVU compares name with SillyTavern.name2.
            message.mes = message.message;
            message.is_user = message.role === 'user'; message.is_system = message.role === 'system';
            if (!message.name) message.name = message.is_user ? (context.playerName || (globalThis.__dshTavernT?.("common.5630b886") ?? "你")) : (context.characterName || context.character?.name || (globalThis.__dshTavernT?.("common.6b26695e") ?? "角色"));
            entries.push([index, message]);
        }
        context.messages = api.update(previous.messages || [], entries, length);
        const information=api.info(context.messages);
        if (!information.complete && !(context.historyAccess?.revision === context.stateRevision
            && context.historyAccess.messageCount === length
            && entries.every(([,row])=>!row.stub))) return null;
        if (context.historyAccess?.revision !== context.stateRevision) delete context.historyAccess;
        if (delta.turnMessageIdChanges?.length) {
            const fields = applyTavernVariableReceipt.turnFields;
            if (delta.kind !== 'dispatch' || !fields) return null;
            const source = fields.from(previous.turnMessageIds || {});
            const changes = delta.turnMessageIdChanges;
            if (!fields.has(source) || !changes.every(row => Array.isArray(row) && row.length === 2 && fields.validKey(row[0])
                && Number.isInteger(row[1]) && row[1] >= (delta.stateRevision === previous.stateRevision ? 0 : (previous.messages || []).length) && row[1] < length)) return null;
            context.turnMessageIds = fields.update(source, changes, []);
        }
        for (const key of ['chatVariables', 'scriptVariables', 'scriptPrompts']) if (Object.hasOwn(delta, key)) context[key] = JSON.parse(JSON.stringify(delta[key]));
        return context;
    }
    if (!previous || !delta || delta.version !== 1) return null;
    if (delta.chatId !== previous.chatId || delta.lifecycleRevision < Number(previous.lifecycleRevision || 0)) return previous;
    if (delta.lifecycleRevision !== Number(previous.lifecycleRevision || 0)) return null;
    if (delta.stateRevision <= Number(previous.stateRevision || 0)) return previous;
    if (delta.baseRevision !== previous.stateRevision) return null;
    if (previous.historyAccess && (delta.historyAccess?.revision !== delta.stateRevision
        || delta.historyAccess?.messageCount !== previous.messages?.length)) return null;
    function copy(value) { return JSON.parse(JSON.stringify(value)); }
    const context = Object.assign({}, previous, { stateRevision: delta.stateRevision });
    if (delta.historyAccess) context.historyAccess = delta.historyAccess;
    if (delta.message) {
        if (!Number.isInteger(delta.messageId) || delta.messageId < 0 || delta.messageId >= (previous.messages?.length ?? 0)) return null;
        const previousRow = previous.messages[delta.messageId];
        // An edit to an old floor advances its read capability without adding
        // that floor to the resident opening window.
        if (!previousRow && previous.historyAccess) return context;
        if (!previousRow) return null;

        const message = Object.assign({}, previousRow, copy(delta.message));
        // Retain the parent runtime's compatibility aliases without copying history.
        if (Object.prototype.hasOwnProperty.call(message, 'mes')) message.mes = message.message;
        context.messages = updateMessages ? updateMessages(previous.messages, delta.messageId, message)
            : applyTavernVariableReceipt.indexApi.update(previous.messages, [[delta.messageId, message]]);
    } else if (delta.chatVariables) context.chatVariables = copy(delta.chatVariables);
    else if (delta.scriptVariables) context.scriptVariables = copy(delta.scriptVariables);
    else return null;
    return context;
}
