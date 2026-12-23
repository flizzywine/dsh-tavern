/** An observer may fail after the write. Only a positive receipt acknowledges it. */
export async function acknowledgeCommittedWrite(write, readReceipt) {
  try {
    return await write()
  } catch (error) {
    const receipt = await readReceipt(error)
    if (receipt === undefined) throw error
    return receipt
  }
}

/** Run the caller's verified undo while it still holds the writer lock. */
export async function rethrowAfterCompensation(error, restore, message) {
  try {
    await restore()
  } catch (rollbackError) {
    throw Object.assign(new AggregateError([error, rollbackError], message), { code: 'CROSS_STORAGE_COMPENSATION_FAILED' })
  }
  throw error
}
