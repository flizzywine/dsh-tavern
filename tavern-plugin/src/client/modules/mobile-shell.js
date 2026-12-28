function preferTavernPhoneEntry(view) {
    try {
        const url = new URL(view.location.href);
        if (view.top !== view || url.pathname !== "/" || url.hash || [...url.searchParams.keys()].some(key=>key!=="token")) return false;
        return view.matchMedia("(max-width: 720px) and (pointer: coarse)").matches && view.sessionStorage.getItem("tavern.shell.full") !== "1";
    } catch { return false; }
}
// Only the opt-in entry observes registered pages. Keep the actual controllers,
// including plugin-owned state and the same session scope as Better Sidebar.
const mobileEnabled = typeof window !== "undefined" && typeof window.location?.search === "string"
    && new URLSearchParams(window.location.search).get("tavernShell") === "mobile";
// @include modules/workbench-pages.js
const mobilePages = createWorkbenchPages();
let mobileRoute = null;
function mobileAdapter(ctx) {
    const sessions = ctx.sessions;
    const compat = createSessionCompat(sessions, ctx.get("uiWorkspace"));
    return {
        rpc, removeChats:items=>deleteTavernChats(items,id=>ctx.workspaces.archiveSession(id)), groups: directoryGroups, directoryModes: () => loadDirectoryModes(rpc), preview: formatTavernHistoryPreview,
        current: () => tavernMainSessionId(sessions),
        select: id => compat.open(id),
        onSession(notify) {
            let previous = tavernMainSessionId(sessions);
            return sessions.list.subscribe(() => {
                const id = tavernMainSessionId(sessions);
                if (id && id !== previous) { previous = id; notify(id); }
            });
        },
        candidateTabs,
        allowPlugin: (owner, id) => tavernPluginAllowed(owner, id),
        fork: async (game, target) => {
            await tavernConversationForkRequests.request({ ...target, sessionId: game.sessionId });
        },
        StoryReader: TavernStoryReader,
        // main.js already owns the window listeners in the embedded shell.
        sendMotion: { arm: tavernSendMotion.arm, admit: tavernSendMotion.admit, cancel: tavernSendMotion.cancel },
        project: tavernStoryTranscriptRows,
        extensions: typeof tavernUiExtensions !== "undefined" ? {
            ...tavernUiExtensions,
            subscribe(listener) {
                const off = tavernUiExtensions.subscribe(listener);
                const unbind = tavernCardPluginScopes.subscribe(listener);
                return () => { off(); unbind(); };
            }
        } : undefined,
        platform: tavernModernUi.mobile.createPlatformBridge(),
        subscribePages: mobilePages.subscribe,
        pages() {
            const pages = mobilePages.pages();
            pages.push(
                {
                    id: "dsh-tavern:asset-packs", withoutSession: true, title: "素材包管理",
                    render: ({ scope }) => React.createElement(AssetLibraryTab, { scope })
                },
                {
                    id: "models", withoutSession: true, title: "模型与 API Key",
                    render: () => React.createElement(tavernModernUi.mobile.ModelProvidersPage)
                },
                {
                    id: "global", withoutSession: true, title: "全局设置",
                    render: () => React.createElement(TavernSettingsSection, { sessions, renderSlot: () => null })
                },
                {
                    id: "appearance", withoutSession: true, title: "外观与主题",
                    render: () => React.createElement(tavernModernUi.settings.AppearancePage)
                },
                {
                    id: "preferences", withoutSession: true, title: "通用偏好",
                    render: () => React.createElement(tavernModernUi.mobile.HostPreferencesPage, {
                        onExitFull() {
                            const url = new URL(window.location.href);
                            try { window.sessionStorage.setItem("tavern.shell.full", "1"); } catch {}
                            url.searchParams.delete("tavernShell");
                            window.location.replace(url.href);
                        }
                    })
                }
            );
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
            try { window.sessionStorage.setItem("tavern.shell.full", "1"); } catch {}
            url.searchParams.delete("tavernShell");
            window.location.replace(url.href);
        }
    };
}
