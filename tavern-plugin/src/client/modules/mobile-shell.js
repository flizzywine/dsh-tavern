// Only the opt-in entry observes registered pages. Keep the actual controllers,
// including plugin-owned state and the same session scope as Better Sidebar.
const mobileEnabled = typeof window !== "undefined" && typeof window.location?.search === "string"
    && new URLSearchParams(window.location.search).get("tavernShell") === "mobile";
const mobilePages = new Map();
let mobileRoute = null;
function mobileAdapter(ctx) {
    const sessions = ctx.sessions;
    const compat = createSessionCompat(sessions, ctx.get("uiWorkspace"));
    return {
        rpc,
        current: () => tavernMainSessionId(sessions),
        select: id => compat.open(id),
        onSession(notify) {
            let previous = tavernMainSessionId(sessions);
            return sessions.list.subscribe(() => {
                const id = tavernMainSessionId(sessions);
                if (id && id !== previous) { previous = id; notify(id); }
            });
        },
        formatChoice: item => candidateTabs.formatCandidateChoiceText(item),
        project: tavernStoryTranscriptRows,
        markdown: text => React.createElement(tavernModernUi.HostMarkdown, { text }),
        pages() {
            const pages = [];
            for (const entry of mobilePages.values()) {
                if (!entry.component || entry.hidden || !entry.title || typeof entry.title !== "string" || entry.id === "dsh-tavern:attachment-preview") continue;
                pages.push({
                    id: entry.id, title: entry.title,
                    render(sessionId, meta) {
                        const scope = { sessionId };
                        const tab = { id: entry.id, type: entry.id, scope, meta };
                        return React.createElement(entry.component, { scope, tab, meta, visible: true });
                    }
                });
            }
            pages.push({
                id: "global", title: "全局设置",
                render: () => React.createElement(TavernSettingsSection, { sessions, renderSlot: () => null })
            });
            return pages;
        },
        route(open) {
            mobileRoute = open;
            return () => { if (mobileRoute === open) mobileRoute = null; };
        },
        watch(id, update, refresh) {
            let bound, unbind = () => {};
            const follow = () => {
                const binding = sessions.binding?.(id);
                if (bound === binding) return;
                unbind();
                bound = binding;
                if (!binding) return;
                const chat = resolveConversationChatBinding(ctx.get("uiConversation") || ctx.get("conversation"), binding);
                const emit = () => {
                    const running = !!binding.session.getSnapshot()?.running;
                    const partial = running ? tavernStoryStreamContent(chat.getSnapshot()?.legacy?.partial).text : "";
                    update({ running, partial });
                };
                const offChat = chat.subscribe(emit);
                const offState = binding.session.subscribe(emit);
                unbind = () => { offChat(); offState(); };
                emit();
            };
            follow();
            const offList = sessions.list.subscribe(follow);
            const signals = ctx.tavernSessionSignals;
            const offStory = signals?.subscribe(id, "story-regenerated", refresh);
            const offState = signals?.subscribe(id, "tavern-state", signal => {
                if (signal?.snapshot?.storageRevision > 0) refresh();
            });
            return () => { offList(); unbind(); offStory?.(); offState?.(); };
        },
        exit() {
            const url = new URL(window.location.href);
            url.searchParams.delete("tavernShell");
            window.location.replace(url.href);
        }
    };
}
