/** Completion candidates for a checkpoint, newest phase first. The rollback baseline is separate. */
export function checkpointCompletionRevisions(timeline, checkpoint) {
  const operation = timeline.operations?.[String(checkpoint?.operationId ?? '')]
  const settled = Number(operation?.settledRevision)
  const foreground = Number(checkpoint?.afterRevision)
  const completed = []
  if (Number.isSafeInteger(settled) && settled > 0) completed.push(settled)
  if (Number.isSafeInteger(foreground) && foreground > 0 && foreground !== settled) completed.push(foreground)
  return completed
}
