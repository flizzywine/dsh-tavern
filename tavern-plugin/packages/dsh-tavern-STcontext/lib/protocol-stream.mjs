import { generationError, modelFailure } from './errors.mjs';

const object = v => v && typeof v === 'object' && !Array.isArray(v);
const invalid = text => generationError('INVALID_RESPONSE', text, 'response');
const MAX_TOOL_CALLS = 128;

async function* sseEvents(bytes) {
  const decoder = new TextDecoder();
  let buffer = '', data = [], sawNonEmpty = false, sawField = false;
  const pushLine = line => {
    if (line === '') {
      if (!data.length) return null;
      const payload = data.join('\n');
      data = [];
      return payload;
    }
    sawNonEmpty = true;
    if (line[0] === ':') { sawField = true; return null; }
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    const value = colon < 0 ? '' : line[colon + 1] === ' ' ? line.slice(colon + 2) : line.slice(colon + 1);
    if (field === 'data') { sawField = true; data.push(value); }
    else if (field === 'event' || field === 'id' || field === 'retry') sawField = true;
    return null;
  };
  const drain = function* (final) {
    let start = 0;
    // Hold back a trailing CR so a CRLF split across chunks is not read as two lines.
    const limit = !final && buffer.endsWith('\r') ? buffer.length - 1 : buffer.length;
    for (let i = 0; i < limit; i++) {
      const ch = buffer[i];
      if (ch === '\n' || ch === '\r') {
        const event = pushLine(buffer.slice(start, i));
        if (event !== null) yield event;
        if (ch === '\r' && buffer[i + 1] === '\n') i++;
        start = i + 1;
      }
    }
    buffer = buffer.slice(start);
    if (final) {
      if (buffer.length) {
        const event = pushLine(buffer);
        buffer = '';
        if (event !== null) yield event;
      }
      if (data.length) {
        const payload = data.join('\n');
        data = [];
        yield payload;
      }
    }
  };
  for await (const chunk of bytes) {
    buffer += decoder.decode(chunk, { stream: true });
    yield* drain(false);
  }
  buffer += decoder.decode();
  yield* drain(true);
  if (sawNonEmpty && !sawField) {
    throw invalid('模型回包不是有效的 SSE 事件流，无法读取正文');
  }
}

export async function* streamProtocolChunks(api, bytes) {
  let finishReason, usage, refused = false, lastToolSlot = -1, geminiTools = 0;
  for await (const payload of sseEvents(bytes)) {
    const trimmed = payload.trim();
    if (!trimmed) continue;
    if (trimmed === '[DONE]') break;
    let value;
    try { value = JSON.parse(trimmed); }
    catch { throw invalid('模型流式回包不是完整 JSON，无法读取正文'); }
    if (!object(value)) throw invalid('模型回包不是有效的响应对象');
    if (value.error) throw modelFailure(value.error);
    if (api === 'openai-completions') {
      if (object(value.usage)) usage = value.usage;
      if (value.choices == null) continue;
      if (!Array.isArray(value.choices) || value.choices.length > 1) {
        throw invalid('模型回包缺少唯一的完整候选，服务商未提供具体原因');
      }
      if (!value.choices.length) continue;
      const choice = value.choices[0];
      if (!object(choice)) throw invalid('模型回包候选格式无效');
      // Provider failure takes precedence over malformed or partial delta blocks.
      if (choice.finish_reason != null && choice.finish_reason !== '') {
        if (!['stop', 'tool_calls'].includes(choice.finish_reason)) {
          throw modelFailure(undefined, { finishReason: choice.finish_reason, fallback: 'GENERATION_INCOMPLETE' });
        }
        finishReason = choice.finish_reason;
      }
      const delta = choice.delta;
      if (delta == null) continue;
      if (!object(delta)) throw invalid('模型未返回有效消息，服务商未提供具体原因');
      if (typeof delta.refusal === 'string' && delta.refusal) refused = true;
      else if (delta.refusal != null && delta.refusal !== '') throw invalid('模型返回不支持的正文格式');
      if (delta.reasoning_content || delta.reasoning) yield { type: 'reasoning-delta', text: ' ' };
      if (typeof delta.content === 'string') {
        if (delta.content) yield { type: 'text-delta', index: 0, text: delta.content };
      } else if (delta.content != null) {
        throw invalid('模型返回不支持的正文格式');
      }
      if (delta.tool_calls != null) {
        if (!Array.isArray(delta.tool_calls)) throw invalid('模型返回无效工具列表');
        for (const call of delta.tool_calls) {
          if (!object(call)) throw generationError('TOOL_PROTOCOL', '模型返回无效工具调用', 'tool-validation');
          if (call.type !== undefined && call.type !== '' && call.type !== 'function') {
            throw generationError('TOOL_PROTOCOL', '模型返回无效工具调用', 'tool-validation');
          }
          if (call.id != null && typeof call.id !== 'string') {
            throw generationError('TOOL_PROTOCOL', '模型返回无效工具调用', 'tool-validation');
          }
          if (call.function != null && !object(call.function)) {
            throw generationError('TOOL_PROTOCOL', '模型返回无效工具调用', 'tool-validation');
          }
          let slot;
          if (call.index !== undefined) {
            if (!Number.isSafeInteger(call.index) || call.index < 0 || call.index >= MAX_TOOL_CALLS) {
              throw generationError('TOOL_PROTOCOL', '模型返回无效工具调用', 'tool-validation');
            }
            slot = call.index;
          } else {
            slot = call.id || lastToolSlot < 0 ? lastToolSlot + 1 : lastToolSlot;
            if (slot >= MAX_TOOL_CALLS) throw generationError('TOOL_PROTOCOL', '模型返回无效工具调用', 'tool-validation');
          }
          lastToolSlot = slot;
          const fn = call.function;
          if (fn?.name != null && typeof fn.name !== 'string') {
            throw generationError('TOOL_PROTOCOL', '模型返回无效工具调用', 'tool-validation');
          }
          if (fn?.arguments != null && typeof fn.arguments !== 'string') {
            throw generationError('TOOL_PROTOCOL', '模型返回无效工具调用', 'tool-validation');
          }
          // Reserve block index 0 for text so tool calls never collide with prose.
          yield {
            type: 'tool-call-delta',
            index: slot + 1,
            id: call.id || undefined,
            name: fn?.name || undefined,
            argumentsDelta: fn?.arguments || '',
          };
        }
      }
    } else {
      if (value.promptFeedback?.blockReason) {
        throw modelFailure(undefined, { finishReason: value.promptFeedback.blockReason });
      }
      if (object(value.usageMetadata)) usage = value.usageMetadata;
      if (value.candidates == null) continue;
      if (!Array.isArray(value.candidates) || value.candidates.length > 1) {
        throw invalid('模型回包缺少唯一的完整候选，服务商未提供具体原因');
      }
      if (!value.candidates.length) continue;
      const candidate = value.candidates[0];
      if (!object(candidate)) throw invalid('模型回包候选格式无效');
      if (candidate.finishReason != null && candidate.finishReason !== '' && candidate.finishReason !== 'FINISH_REASON_UNSPECIFIED') {
        if (candidate.finishReason !== 'STOP') {
          throw modelFailure(undefined, { finishReason: candidate.finishReason, fallback: 'GENERATION_INCOMPLETE' });
        }
        finishReason = 'STOP';
      }
      if (candidate.content != null && !object(candidate.content)) throw invalid('模型返回不支持的正文格式');
      if (candidate.content?.parts !== undefined && !Array.isArray(candidate.content.parts)) {
        throw invalid('模型返回不支持的正文格式');
      }
      for (const part of candidate.content?.parts || []) {
        if (!object(part)) throw invalid('模型返回不支持的正文格式');
        if (part.thought === true) { yield { type: 'reasoning-delta', text: ' ' }; continue; }
        if (typeof part.text === 'string') {
          if (part.text) yield { type: 'text-delta', index: 0, text: part.text };
        } else if (object(part.functionCall)) {
          yield {
            type: 'block-end',
            index: ++geminiTools,
            block: { type: 'tool-call', id: part.functionCall.id, name: part.functionCall.name, arguments: part.functionCall.args },
          };
        } else {
          throw invalid('模型返回不支持的正文格式');
        }
      }
    }
  }
  if (!finishReason) throw generationError('STREAM_INTERRUPTED', '模型响应未收到结束回执，未采用不完整正文', 'response');
  if (refused) throw modelFailure(undefined, { refusal: true });
  // Provider usage is informational. Host settlement remains outside this call.
  if (usage) yield { type: 'usage', usage };
  const kind = api === 'openai-completions'
    ? (finishReason === 'stop' ? 'stop' : 'tool-calls')
    : (geminiTools > 0 ? 'tool-calls' : 'stop');
  yield { type: 'finish', reason: { kind } };
}
