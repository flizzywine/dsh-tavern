import assert from 'node:assert/strict'
import { chromium, devices } from 'playwright'
import { openBenchmarkCardPicker } from '../../scripts/mobile-bench-web.mjs'

async function renderShell(page, { open = false, notice = false } = {}) {
  await page.setContent(`
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>
      [data-sidebar-collapsed] aside { transform: translateX(-110%); }
      [role="presentation"], .mask { position: fixed; inset: 0; }
      [role="dialog"] { position: relative; margin: 30vh auto; width: max-content; }
    </style>
    <div id="root" data-sidebar-drawer ${open ? '' : 'data-sidebar-collapsed'}>
      <button data-sidebar-opener ${notice ? 'disabled' : ''}>打开侧边栏</button>
      <aside></aside>
    </div>
    <script type="module">
      window.clicks = [];
      const root = document.querySelector('#root');
      const opener = document.querySelector('[data-sidebar-opener]');
      const drawer = document.querySelector('aside');
      function renderPick() {
        drawer.innerHTML = '<button>选择人物卡 · 新开游玩</button>';
        drawer.firstChild.onclick = event => {
          clicks.push(['pick', event.isTrusted]);
          drawer.insertAdjacentHTML('beforeend', '<div class="dsh-tavern-card-picker">雾港酒馆</div>');
        };
      }
      // A restored drawer can be open before the Tavern controls finish mounting.
      setTimeout(renderPick, 200);
      opener.onclick = event => {
        clicks.push(['opener', event.isTrusted]);
        root.toggleAttribute('data-sidebar-collapsed');
      };
      if (${notice}) setTimeout(() => {
        const overlay = document.createElement('div');
        overlay.setAttribute('role', 'presentation');
        overlay.innerHTML = '<div class="mask" aria-hidden="true"></div>'
          + '<section role="dialog" aria-modal="true" aria-label="预览版说明"><button>继续</button></section>';
        document.body.append(overlay);
        root.inert = true;
        opener.disabled = false;
        overlay.querySelector('button').onclick = event => {
          clicks.push(['continue', event.isTrusted]);
          setTimeout(() => { overlay.remove(); root.inert = false; }, 200);
        };
      }, 1800);
    </script>
  `)
}

const browser = await chromium.launch()
try {
  const { defaultBrowserType, ...device } = devices['iPhone 13']
  const page = await browser.newPage({ ...device, locale: 'zh-CN' })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })

  await renderShell(page, { notice: true })
  const proceed = page.getByRole('button', { name: '继续', exact: true })
  await assert.rejects(proceed.waitFor({ timeout: 1500 }), /Timeout/)
  await page.getByRole('dialog', { name: '预览版说明' }).waitFor()
  await assert.rejects(page.locator('[data-sidebar-opener]').click({ timeout: 500 }), /intercepts pointer events/)
  assert.deepEqual(await page.evaluate(() => window.clicks), [])

  for (const [scenario, expected] of [
    [{ notice: true }, ['continue', 'opener', 'pick']],
    [{ open: true }, ['pick']],
    [{}, ['opener', 'pick']],
  ]) {
    await renderShell(page, scenario)
    await openBenchmarkCardPicker(page)
    await page.locator('.dsh-tavern-card-picker').waitFor()
    assert.deepEqual(await page.evaluate(() => window.clicks), expected.map(action => [action, true]))
  }
  console.log('PASS Chromium at 4x CPU: late preview notice, already-open drawer, and closed drawer')
} finally {
  await browser.close()
}
