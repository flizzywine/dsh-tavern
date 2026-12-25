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

export function AboutBodyUi(p: Props) {
  const link = (url: string, label: string) => <Button size="sm" onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}>{label}</Button>
  return <Stack gap={16}>
    <Segmented aria-label={p.en ? 'Language' : '语言切换'} value={p.en ? 'en' : 'zh'} options={[{ value: 'zh', label: '中文' }, { value: 'en', label: 'English' }]} onChange={value => { p.setLang(value); p.setCopied(false) }} />
    <Card><Stack gap={12}>
      <Inline gap={8} align="center"><Text as="strong" variant="heading">DSH Tavern</Text>{p.resolvedVersionParts.map((part, i) => <Badge key={i}>{part}</Badge>)}</Inline>
      <Text as="p">{p.en ? 'Licensed as a whole under GNU AGPL-3.0. Bundled modules and third-party components retain their original licenses. Complete Corresponding Source is available in the repository below.' : '本项目整体按 GNU AGPL-3.0 许可发布，所含各独立子模块与第三方组件分别保留其原有开源许可证。完整对应源码（Corresponding Source）可在下方开源仓库获取。'}</Text>
      <Inline gap={8} style={{ flexWrap: 'wrap' }}>
        {link(p.repoUrl, p.en ? 'GitHub Repo ↗' : '项目仓库 ↗')}
        {link(p.licenseUrl, p.en ? 'AGPL-3.0 License ↗' : 'AGPL-3.0 协议 ↗')}
        {link(p.noticesUrl, p.en ? 'Third-Party Notices ↗' : '完整第三方清单 ↗')}
        {p.inline && <Button size="sm" onClick={p.onCopy}>{p.copyLabel}</Button>}
      </Inline>
    </Stack></Card>
    <Section title={p.en ? 'Project References & Open-Source Attributions' : '项目引用与开源致谢'}><Stack gap={12}>{p.credits.map(credit => <Card key={credit.name}><Stack gap={8}>
      <Inline gap={8} align="center" style={{ flexWrap: 'wrap' }}><Text as="strong">{credit.name}</Text><Badge>{credit.license}</Badge></Inline>
      <Text as="p">{p.en ? credit.descEn : credit.descZh}</Text>
      {credit.url && link(credit.url, credit.url + ' ↗')}
    </Stack></Card>)}</Stack></Section>
    <Section title={p.en ? 'Disclaimer & Legal Obligations' : '免责声明与法律义务'}><Stack gap={12}>{p.clauses.map(clause => <Card key={clause.titleEn}><Stack gap={8}>
      <Text as="strong">{p.en ? clause.titleEn : clause.titleZh}</Text><Text as="p">{p.en ? clause.bodyEn : clause.bodyZh}</Text>
    </Stack></Card>)}</Stack></Section>
  </Stack>
}

export function TavernAboutSectionUi(props: Props) {
  return <TavernUiRoot><div className="dsh-tavern-settings-section dsh-tavern-about-section"><AboutBodyUi {...props} /></div></TavernUiRoot>
}

export function TavernAboutModalUi(props: Props & { open: boolean; onClose: () => void }) {
  return <TavernUiRoot><Dialog open={props.open} onClose={props.onClose} size="lg" title={props.en ? 'About DSH Tavern' : '关于 DSH Tavern'} closeLabel={props.en ? 'Close' : '关闭'} footer={<Inline gap={8}><Button onClick={props.onCopy}>{props.copyLabel}</Button><Button variant="primary" onClick={props.onClose}>{props.en ? 'Close' : '关闭'}</Button></Inline>}><AboutBodyUi {...props} /></Dialog></TavernUiRoot>
}
