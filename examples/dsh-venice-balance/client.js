window.__ModuleLoader__.load({
  id: 'dsh-venice-balance',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const name = 'dsh-venice-balance'
    const title = 'Venice 余额'
    const labels = {
      USD: 'USD',
      DIEM: 'DIEM',
      BUNDLED_CREDITS: '套餐额度',
      EARNED_CREDITS: '奖励额度'
    }
    const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 8 })
    const time = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' })

    return {
      name,
      inject: ['tavernUi', 'betterSidebar', 'slots'],
      apply(ctx) {
        function BalancePanel({ visible }) {
          const [result, setResult] = React.useState(null)
          const [loading, setLoading] = React.useState(false)
          const pending = React.useRef(null)

          const load = React.useCallback((refresh = false) => {
            if (pending.current) return
            setLoading(true)
            const request = ctx.tavernUi.callHost(name + '/balance', { refresh })
            pending.current = request
            request.then(setResult, () => {
              setResult(previous => ({
                snapshot: previous?.snapshot,
                error: '无法读取余额。请确认插件已加载，再试一次。'
              }))
            }).finally(() => {
              pending.current = null
              setLoading(false)
            })
          }, [])

          React.useEffect(() => {
            if (!visible) return
            const refreshVisible = () => {
              if (!document.hidden) load()
            }
            refreshVisible()
            const interval = window.setInterval(refreshVisible, 5 * 60_000)
            document.addEventListener('visibilitychange', refreshVisible)
            return () => {
              window.clearInterval(interval)
              document.removeEventListener('visibilitychange', refreshVisible)
            }
          }, [visible, load])

          const snapshot = result?.snapshot
          return h('section', {
            'aria-label': title,
            style: { padding: 16, display: 'grid', gap: 12, color: 'var(--dsh-ui-text, inherit)' }
          },
          h('header', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
            h('strong', null, title),
            h('button', { type: 'button', disabled: loading, onClick: () => load(true) }, loading ? '查询中…' : '刷新')),
          result?.error && h('div', { role: 'status', style: { overflowWrap: 'anywhere' } }, result.error),
          snapshot && h('dl', { style: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: '8px 12px', margin: 0 } },
            Object.entries(snapshot.balance).map(([currency, amount]) => h(React.Fragment, { key: currency },
              h('dt', null, labels[currency]),
              h('dd', { style: { margin: 0, textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, number.format(amount))))),
          snapshot?.currency && h('small', null, '当前扣费单位：' + (labels[snapshot.currency] || snapshot.currency)),
          snapshot?.canConsume === false && h('small', null, 'Venice 当前报告该账户不可调用。'),
          snapshot && h('small', null, (result.error ? '上次成功查询：' : '更新于 ') + time.format(snapshot.fetchedAt)))
        }

        const id = name + ':balance'
        ctx.effect(() => ctx.betterSidebar.registerTab({
          id, title, single: true, keepMounted: true, component: BalancePanel
        }))
        ctx.tavernUi.registerStartGroup({ title: '插件', tabs: [id] })
        ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: name, label: () => title, order: 114
        }, () => h(BalancePanel, { visible: true }))))
      }
    }
  }
})
