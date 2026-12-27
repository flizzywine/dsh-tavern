function registerTavernLibraries(input) {
  const ctx = input.ctx
  presetLibraryFeature.register(input)
  ctx.effect(
    () =>
      input.add({
        id: 'dsh-tavern:player-personas',
        title: globalThis.__dshTavernT?.('common.3a7693f9') ?? '人设管理',
        order: 5,
        single: true,
        component: (props) =>
          React.createElement(PlayerPersonaTab, {
            sessionId: props.scope.sessionId,
            invalidateView: liveTavernView.invalidate,
          }),
      }),
    'dsh-tavern: player personas tab',
  )
  resourcesLibraryFeature.register(input)
  ctx.effect(
    () =>
      input.add({
        id: 'dsh-tavern:guide-library',
        title: globalThis.__dshTavernT?.('common.75f5f0a8') ?? 'Guide 库',
        order: 9,
        single: true,
        component: GuideLibraryTab,
      }),
    'dsh-tavern: guide library',
  )
  ctx.effect(
    () =>
      input.add({
        id: 'dsh-tavern:skills',
        title: globalThis.__dshTavernT?.('common.7b0eeec8') ?? 'Skill 库',
        order: 8,
        single: true,
        component: (props) => React.createElement(TavernSkillsTab, { sessionId: props.scope.sessionId }),
      }),
    'dsh-tavern: Skill library',
  )
  ctx.effect(
    () =>
      input.add({
        id: 'dsh-tavern:card-memory',
        title: globalThis.__dshTavernT?.('common.d8bab27c') ?? '改卡记忆',
        order: 9,
        single: true,
        component: (props) => React.createElement(TavernCardMemoryTab, { sessionId: props.scope.sessionId }),
      }),
    'dsh-tavern: card memory',
  )
  ctx.effect(
    () =>
      input.add({
        id: 'dsh-tavern:regex-library',
        title: globalThis.__dshTavernT?.('common.195e738d') ?? '正则库',
        order: 9,
        single: true,
        component: RegexLibraryTab,
      }),
    'dsh-tavern: regex library',
  )
  worldBookLibraryFeature.register(input)
  cardLibraryFeature.register(input)
}
