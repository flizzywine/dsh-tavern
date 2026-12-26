import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

// Use the runtime selected by bin/test-tavern.mjs. Never substitute a mock
// palette if the installed host changes its stylesheet layout.
export async function installDesktopTheme(page) {
  const host = createRequire(process.env.DSH_BOOT_MODULE)
  const theme = path.dirname(host.resolve('@deepseek-ai/dsh-client-ui-theme/package.json'))
  const files = ['base', 'corner-shape', 'design-platform', 'focus', 'onboarding', 'scrollbar', 'gradient-shadow-text', 'shiki']
  const styles = await Promise.all(files.map(name => readFile(path.join(theme, 'src/styles', name + '.css'), 'utf8')))
  // Shell defaults from the desktop window. The theme sheets are unlayered.
  await page.addStyleTag({ content: `
    html, body { height:100%; margin:0 }
    body { font-family:var(--dsw-font-family); -webkit-font-smoothing:antialiased;
      color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-base); text-autospace:normal }
    button, input, select, textarea { font-family:inherit }
    ${styles.join('\n')}
  ` })
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--dsh-hairline-width', 1 / devicePixelRatio + 'px')
    document.body.classList.add('dsh-tavern-shell-active')
  })
}

export async function setDesktopDark(page, dark) {
  await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' })
  await page.evaluate(enabled => {
    document.body.toggleAttribute('data-ds-dark-theme', enabled)
    document.documentElement.style.colorScheme = enabled ? 'dark' : 'light'
  }, dark)
}
