// Batch transient assistant stream chunks in `@deepseek-ai/dsh-api-session-controller`.
// A slow device can spend longer rendering one chunk than the interval between
// chunks; applying every chunk separately then keeps the main thread saturated.
// Keep the patch self-contained so read-only desktop hosts can reuse the function
// text if needed.
export const CHAT_STREAM_BATCH_MARKER = '/* dsh-tavern:stream-batch */'

const STREAM_BATCH_MS = 100

export function patchSessionStreamBatchSource(text) {
  if (typeof text !== 'string') return { status: 'unmatched', text: String(text ?? '') }
  if (text.includes(CHAT_STREAM_BATCH_MARKER)) return { status: 'patched', text }

  const acceptAnchor = 'acceptEventChange(change){switch(change.type){'
  const disposeAnchor = 'async dispose(){this.stopObservingInbox();'
  if (!text.includes(acceptAnchor) || !text.includes(disposeAnchor)) {
    return { status: 'unmatched', text }
  }

  const replacement = `${CHAT_STREAM_BATCH_MARKER}
tavernFlushAssistantChunks(){
 if(this.tavernAssistantTimer!==void 0){clearTimeout(this.tavernAssistantTimer);this.tavernAssistantTimer=void 0}
 const chunks=this.tavernAssistantChunks;
 if(chunks===void 0||chunks.length===0)return;
 this.tavernAssistantChunks=[];
 for(const frame of chunks){
  const result=this.assistantStream.acceptFrame(frame);
  this.publishAssistantEntry(result);
  if(result&&result.type===\`rebaseline\`)break;
 }
}
acceptEventChange(change){
 if(change.type!==\`assistant-stream\`||!change.frame||change.frame.type!==\`chunk\`)this.tavernFlushAssistantChunks();
 if(change.type===\`assistant-stream\`&&change.frame&&change.frame.type===\`chunk\`){
  (this.tavernAssistantChunks??=[]).push(change.frame);
  if(this.tavernAssistantTimer===void 0)this.tavernAssistantTimer=setTimeout(()=>{this.tavernAssistantTimer=void 0;this.tavernFlushAssistantChunks()},${STREAM_BATCH_MS});
  return;
 }
 switch(change.type){`

  let patched = text.replace(acceptAnchor, replacement)
  patched = patched.replace(
    disposeAnchor,
    `async dispose(){if(this.tavernAssistantTimer!==void 0){clearTimeout(this.tavernAssistantTimer);this.tavernAssistantTimer=void 0}this.tavernAssistantChunks=void 0;this.stopObservingInbox();`,
  )
  return { status: 'applied', text: patched }
}
