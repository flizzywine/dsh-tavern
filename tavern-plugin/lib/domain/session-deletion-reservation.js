// The backend owns the write lease and deletion. A caller can revalidate
// its cleanup plan after acquiring the lease, before committing deletion.
export async function deleteReservedSession(persistence, sessionId, stillOwned = () => true) {
  if (typeof persistence?.reserveDeletion !== 'function') throw new Error('宿主存储不提供会话删除预约')
  if ('capabilities' in persistence && (typeof persistence.capabilities !== 'function' || persistence.capabilities()?.delete !== true)) {
    throw new Error('宿主存储不支持删除会话')
  }
  const reservation = await persistence.reserveDeletion(sessionId)
  if (typeof reservation?.release !== 'function') throw new Error('宿主未返回可释放的会话删除预约')
  try {
    if (typeof reservation.delete !== 'function') throw new Error('宿主未返回可执行的会话删除预约')
    if (!await stillOwned()) return false
    await reservation.delete()
    return true
  } finally {
    await reservation.release()
  }
}
