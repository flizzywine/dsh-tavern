function sessionWorkbenchPages({ sessions, Settings, status, icon }) {
  return {
    settings: {
      id: 'dsh-tavern:conversation-settings',
      title: globalThis.__dshTavernT?.('common.4b2eeef3') ?? '本局设置',
      order: 8, single: true,
      component: ({ scope }) => React.createElement(Settings, { sessionId: scope.sessionId, sessions }),
    },
    status: {
      id: 'dsh-tavern:status',
      title: globalThis.__dshTavernT?.('common.26b6ba8d') ?? '酒馆状态',
      order: 7, single: true, icon, component: status,
    },
  }
}
