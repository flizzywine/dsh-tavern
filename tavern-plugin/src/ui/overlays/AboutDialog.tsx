import React from 'react'
import { Badge, Button, Card, Dialog, Inline, Section, Segmented, Stack, Text } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge'

type Credit = { name: string; license: string; url: string | null; descZh: string; descEn: string }
type Clause = { titleZh: string; titleEn: string; bodyZh: string; bodyEn: string }
type Props = {
  en: boolean; setLang: (lang: string) => void; setCopied: (copied: boolean) => void
  resolvedVersionParts: string[]; credits: Credit[]; clauses: Clause[]
  repoUrl: string; licenseUrl: string; noticesUrl: string
  copyLabel: string; onCopy: () => void; inline: boolean
}

const linkStyle: React.CSSProperties = {
  color: 'var(--dsh-ui-accent)',
  textDecoration: 'none',
  fontSize: 'var(--dsh-ui-fs-xs)',
  lineHeight: 1.4,
  wordBreak: 'break-all',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
}

const pillLinkStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  padding: '4px 10px',
  borderRadius: 'var(--dsh-ui-radius-sm)',
  background: 'var(--dsh-ui-accent-soft)',
  color: 'var(--dsh-ui-accent)',
  textDecoration: 'none',
  fontSize: 'var(--dsh-ui-fs-xs)',
  fontWeight: 500,
  lineHeight: 1.4,
}

export function AboutBodyUi(p: Props) {
  return <Stack gap={12}>
    <Segmented
      fullWidth
      aria-label={p.en ? 'Language' : '语言切换'}
      value={p.en ? 'en' : 'zh'}
      options={[{ value: 'zh', label: '中文' }, { value: 'en', label: 'English' }]}
      onChange={value => { p.setLang(value); p.setCopied(false) }}
    />
    <Card>
      <Stack gap={8}>
        <Inline gap={8} align="center" style={{ flexWrap: 'wrap' }}>
          <Text as="strong" variant="heading">DSH Tavern</Text>
          {p.resolvedVersionParts.map((part, i) => <Badge key={i}>{part}</Badge>)}
        </Inline>
        <Text as="p" tone="secondary" style={{ margin: 0, fontSize: 'var(--dsh-ui-fs-sm)', lineHeight: 1.55 }}>
          {p.en
            ? 'Licensed as a whole under GNU AGPL-3.0. Bundled modules and third-party components retain their original licenses. Complete Corresponding Source is available in the repository below.'
            : '本项目整体按 GNU AGPL-3.0 许可发布，所含各独立子模块与第三方组件分别保留其原有开源许可证。完整对应源码（Corresponding Source）可在下方开源仓库获取。'}
        </Text>
        <Inline gap={8} align="center" style={{ flexWrap: 'wrap', marginTop: 2 }}>
          <a href={p.repoUrl} target="_blank" rel="noopener noreferrer" style={pillLinkStyle}>{p.en ? 'GitHub Repo ↗' : '项目仓库 ↗'}</a>
          <a href={p.licenseUrl} target="_blank" rel="noopener noreferrer" style={pillLinkStyle}>{p.en ? 'AGPL-3.0 License ↗' : 'AGPL-3.0 协议 ↗'}</a>
          <a href={p.noticesUrl} target="_blank" rel="noopener noreferrer" style={pillLinkStyle}>{p.en ? 'Third-Party Notices ↗' : '完整第三方清单 ↗'}</a>
          {p.inline && <Button size="sm" variant="outline" onClick={p.onCopy}>{p.copyLabel}</Button>}
        </Inline>
      </Stack>
    </Card>
    <Section title={p.en ? 'Project References & Open-Source Attributions' : '项目引用与开源致谢'} variant="settings">
      {p.credits.map(credit => (
        <div key={credit.name} style={{ padding: '10px 0', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <Inline gap={8} align="center" style={{ flexWrap: 'wrap' }}>
            <Text as="strong" style={{ fontSize: 'var(--dsh-ui-fs-sm)' }}>{credit.name}</Text>
            <Badge tone="accent">{credit.license}</Badge>
          </Inline>
          <Text as="p" tone="secondary" style={{ margin: 0, fontSize: 'var(--dsh-ui-fs-xs)', lineHeight: 1.5 }}>
            {p.en ? credit.descEn : credit.descZh}
          </Text>
          {credit.url && (
            <a href={credit.url} target="_blank" rel="noopener noreferrer" style={linkStyle}>{credit.url} ↗</a>
          )}
        </div>
      ))}
    </Section>
    <Section title={p.en ? 'Disclaimer & Legal Obligations' : '免责声明与法律义务'} variant="settings">
      {p.clauses.map(clause => (
        <div key={clause.titleEn} style={{ padding: '10px 0', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <Text as="strong" style={{ fontSize: 'var(--dsh-ui-fs-sm)' }}>{p.en ? clause.titleEn : clause.titleZh}</Text>
          <Text as="p" tone="secondary" style={{ margin: 0, fontSize: 'var(--dsh-ui-fs-xs)', lineHeight: 1.55 }}>
            {p.en ? clause.bodyEn : clause.bodyZh}
          </Text>
        </div>
      ))}
    </Section>
  </Stack>
}

export function TavernAboutSectionUi(props: Props) {
  return <TavernUiRoot><div className="dsh-tavern-settings-section dsh-tavern-about-section"><AboutBodyUi {...props} /></div></TavernUiRoot>
}

export function TavernAboutModalUi(props: Props & { open: boolean; onClose: () => void }) {
  return <TavernUiRoot><Dialog open={props.open} onClose={props.onClose} size="lg" title={props.en ? 'About DSH Tavern' : '关于 DSH Tavern'} closeLabel={props.en ? 'Close' : '关闭'} footer={<Inline gap={8}><Button size="sm" onClick={props.onCopy}>{props.copyLabel}</Button><Button size="sm" variant="primary" onClick={props.onClose}>{props.en ? 'Close' : '关闭'}</Button></Inline>}><AboutBodyUi {...props} /></Dialog></TavernUiRoot>
}
