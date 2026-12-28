function conversationExportItems({ sessionId, sessions, title = "" }, setBusy) {
  function decodeBase64Bytes(base64) {
      if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(base64);
      const raw = atob(base64);
      const bytes = new Uint8Array(raw.length);
      for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
      return bytes;
  }
  async function exportConversationFile(format) {
      setBusy(true);
      try {
          const snapshot = sessions?.list.getSnapshot();
          const summary = snapshot?.byId && snapshot.byId[sessionId];
          const isJsonl = format === "jsonl";
          const result = await rpc("exportConversation", { title: summary && summary.displayTitle || title, ...(isJsonl ? { format: "jsonl" } : {}) }, sessionId);
          // With illustrations the Markdown and its pictures arrive together as a zip.
          const blob = result.base64
              ? new Blob([decodeBase64Bytes(result.base64)], { type: "application/zip" })
              : new Blob([result.text], { type: isJsonl ? "application/x-ndjson;charset=utf-8" : "text/markdown;charset=utf-8" });
          downloadTavernBlob(blob, result.filename || (isJsonl ? (globalThis.__dshTavernT?.("playControls.aa1bebc8") ?? "对话记录.jsonl") : (globalThis.__dshTavernT?.("playControls.febe7256") ?? "对话记录.md")));
      } catch (err) { tavernErrorHub.report(format === "jsonl" ? (globalThis.__dshTavernT?.("playControls.347b03d0") ?? "导出 SillyTavern 记录") : (globalThis.__dshTavernT?.("playControls.4ca8d248") ?? "导出故事正文"), err); }
      finally { setBusy(false); }
  }
  async function exportSave() {
      setBusy(true);
      try {
          const result = await rpc("exportGameSave", { images: true, delivery: "url" }, sessionId);
          if (result && result.downloadUrl) {
              downloadTavernUrl(result.downloadUrl, result.filename);
          } else {
              const bytes = decodeBase64Bytes(result.base64);
              downloadTavernBlob(new Blob([bytes], { type: "application/zip" }), result.filename);
          }
      } catch (err) { tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.66e46ff1") ?? "导出存档"), err); }
      finally { setBusy(false); }
  }
  async function exportLogs() {
      setBusy(true);
      try {
          const result = await rpc("exportTavernLogs", { delivery: "url" }, sessionId);
          if (result && result.downloadUrl) {
              downloadTavernUrl(result.downloadUrl, result.filename);
          } else {
              const bytes = decodeBase64Bytes(result.base64);
              downloadTavernBlob(new Blob([bytes], { type: "application/zip" }), result.filename);
          }
      } catch (err) { tavernErrorHub.report((globalThis.__dshTavernT?.("playControls.252fed94") ?? "导出日志"), err); }
      finally { setBusy(false); }
  }
  return [
    { id: "save", run: exportSave,
      label: (globalThis.__dshTavernT?.("playControls.40e191bd") ?? "存档"),
      description: (globalThis.__dshTavernT?.("playControls.a8e0686b") ?? "导出这一局的存档，可在其他电脑的酒馆里导入继续玩") },
    { id: "logs", run: exportLogs,
      label: (globalThis.__dshTavernT?.("playControls.318a8833") ?? "日志（用于排查错误）"),
      description: (globalThis.__dshTavernT?.("playControls.c55b250b") ?? "下载 Session、MVU、生图与更新日志；含私人剧情，分享前请检查隐私") },
    { id: "text", run: () => exportConversationFile("markdown"),
      label: (globalThis.__dshTavernT?.("playControls.87f2f841") ?? "故事正文"),
      description: (globalThis.__dshTavernT?.("playControls.28ecca37") ?? "导出玩家与角色正文的 Markdown；有配图时连同图片打包为 zip") },
    { id: "jsonl", run: () => exportConversationFile("jsonl"),
      label: (globalThis.__dshTavernT?.("playControls.965735dd") ?? "SillyTavern 聊天记录（.jsonl）"),
      description: (globalThis.__dshTavernT?.("playControls.140ec3fc") ?? "导出为 SillyTavern 兼容的 .jsonl 聊天记录（含时间戳与 MVU 变量）") },
  ];
}
function TavernShellExport({ sessionId, title }) {
  const [busy, setBusy] = React.useState(false);
  const { Dropdown, Icon } = tavernModernUi.UI;
  const h = React.createElement;
  const items = conversationExportItems({ sessionId, title }, setBusy);
  return h(Dropdown, {
    label: globalThis.__dshTavernT?.("common.18889679") ?? "导出",
    icon: h(Icon, { name: "more", size: 18 }), iconOnly: true, variant: "ghost",
    disabled: busy, align: "end",
    items,
    onSelect: id => items.find(item => item.id === id)?.run(),
  });
}
