// Use the model default by removing inherited values as well as task overrides.
export function backgroundRequestTemperature(request, input) {
  if (input.task === 'settlement' || input.task === 'stage-director' || input.task === 'candidate') {
    const { temperature: _temperature, ...withoutTemperature } = request
    return withoutTemperature
  }
  const temperature = input.temperature
  if (typeof temperature !== 'number' || input.selection?.provider === 'openai-codex') return request
  return { ...request, temperature }
}
