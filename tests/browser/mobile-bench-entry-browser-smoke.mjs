import assert from 'node:assert/strict'
import { chromium, devices } from 'playwright'
import { openBenchmarkCardPicker } from '../../scripts/mobile-bench-web.mjs'

async function renderShell(page, { open = false, notice = false, picker = '' } = {}) {
  await page.setContent(`
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>
      [data-sidebar-collapsed] aside { transform: translateX(-110%); }
      [role="presentation"], .mask, .dsh-tavern-picker-overlay { position: fixed; inset: 0; }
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
      function showPicker(revealDelay = 0) {
        const overlay = document.createElement('div');
        overlay.className = 'dsh-tavern-picker-overlay';
        overlay.innerHTML = '<section class="dsh-tavern-card-picker" role="dialog" aria-modal="true" aria-label="选择人物卡开始游玩" hidden>'
          + '<button class="dsh-tavern-card-grid-open" aria-label="雾港酒馆">雾港酒馆</button></section>';
        const dialog = overlay.firstElementChild;
        dialog.firstElementChild.onclick = event => {
          clicks.push(['card', event.isTrusted]);
          overlay.remove();
        };
        document.body.append(overlay);
        if (revealDelay) setTimeout(() => { dialog.hidden = false; }, revealDelay);
        else dialog.hidden = false;
      }
      function renderPick() {
        drawer.innerHTML = '<button>选择人物卡 · 新开游玩</button>';
        drawer.firstChild.onclick = event => {
          clicks.push(['pick', event.isTrusted]);
          if ('${picker}' === 'after-pick') setTimeout(showPicker, 1200);
          else showPicker();
        };
      }
      // A restored drawer can be open before the Tavern controls finish mounting.
      setTimeout(renderPick, 200);
      opener.onclick = event => {
        clicks.push(['opener', event.isTrusted]);
        root.toggleAttribute('data-sidebar-collapsed');
        if ('${picker}' === 'after-sidebar') showPicker(1200);
      };
      if ('${picker}' === 'already-open') showPicker();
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

  await renderShell(page, { open: true, picker: 'already-open' })
  const pick = page.getByRole('button', { name: '选择人物卡 · 新开游玩' })
  await assert.rejects(pick.click({ timeout: 1000 }), /dsh-tavern-picker-overlay.*intercepts pointer events/)
  assert.deepEqual(await page.evaluate(() => window.clicks), [])

  for (const [scenario, expected] of [
    [{ open: true, picker: 'already-open' }, []],
    [{ picker: 'after-sidebar' }, ['opener']],
    [{ open: true, picker: 'after-pick' }, ['pick']],
    [{ notice: true }, ['continue', 'opener', 'pick']],
    [{ open: true }, ['pick']],
    [{}, ['opener', 'pick']],
  ]) {
    await renderShell(page, scenario)
    const dialog = await openBenchmarkCardPicker(page)
    assert.equal(await dialog.isVisible(), true)
    await dialog.getByRole('button', { name: '雾港酒馆', exact: true }).click()
    assert.deepEqual(await page.evaluate(() => window.clicks), [...expected, 'card'].map(action => [action, true]))
  }
  console.log('PASS Chromium at 4x CPU: open and delayed card pickers, late preview notice, and open and closed drawers')
} finally {
  await browser.close()
}
