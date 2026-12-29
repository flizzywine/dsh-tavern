import React from 'react'
import { Badge, Button, Card, Dialog, Inline, Link, List, ListRow, Section, Segmented, Stack, Text } from '@dsh-tavern/ui'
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
  return (
    <Stack gap={12}>
      <Segmented
        fullWidth
        aria-label={p.en ? 'Language' : '语言切换'}
        value={p.en ? 'en' : 'zh'}
        options={[{ value: 'zh', label: '中文' }, { value: 'en', label: 'English' }]}
        onChange={value => { p.setLang(value); p.setCopied(false) }}
      />
      <Card>
        <Stack gap={8}>
          <Inline gap={8} align="center" wrap>
            <Text as="strong" variant="heading">DSH Tavern</Text>
            {p.resolvedVersionParts.map((part, i) => <Badge key={i}>{part}</Badge>)}
          </Inline>
          <Text as="p" variant="caption" tone="secondary">
            {p.en
              ? 'Licensed as a whole under GNU AGPL-3.0. Bundled modules and third-party components retain their original licenses. Complete Corresponding Source is available in the repository below.'
              : '本项目整体按 GNU AGPL-3.0 许可发布，所含各独立子模块与第三方组件分别保留其原有开源许可证。完整对应源码（Corresponding Source）可在下方开源仓库获取。'}
          </Text>
          <Inline gap={8} align="center" wrap>
            <Link href={p.repoUrl} external variant="pill">{p.en ? 'GitHub Repo ↗' : '项目仓库 ↗'}</Link>
            <Link href={p.licenseUrl} external variant="pill">{p.en ? 'AGPL-3.0 License ↗' : 'AGPL-3.0 协议 ↗'}</Link>
            <Link href={p.noticesUrl} external variant="pill">{p.en ? 'Third-Party Notices ↗' : '完整第三方清单 ↗'}</Link>
            {p.inline && <Button size="sm" variant="secondary" onClick={p.onCopy}>{p.copyLabel}</Button>}
          </Inline>
        </Stack>
      </Card>
      <Section title={p.en ? 'Project References & Open-Source Attributions' : '项目引用与开源致谢'} variant="settings">
        <List divided>
          {p.credits.map(credit => (
            <ListRow key={credit.name}>
              <Stack gap={4} style={{ paddingBlock: 10 }}>
                <Inline gap={8} align="center" wrap>
                  <Text variant="bodyStrong">{credit.name}</Text>
                  <Badge tone="accent" size="sm">{credit.license}</Badge>
                </Inline>
                <Text variant="caption" tone="secondary">{p.en ? credit.descEn : credit.descZh}</Text>
                {credit.url && <Link href={credit.url} external>{credit.url} ↗</Link>}
              </Stack>
            </ListRow>
          ))}
        </List>
      </Section>
      <Section title={p.en ? 'Disclaimer & Legal Obligations' : '免责声明与法律义务'} variant="settings">
        <List divided>
          {p.clauses.map(clause => (
            <ListRow key={clause.titleEn}>
              <Stack gap={4} style={{ paddingBlock: 10 }}>
                <Text variant="bodyStrong">{p.en ? clause.titleEn : clause.titleZh}</Text>
                <Text variant="caption" tone="secondary">{p.en ? clause.bodyEn : clause.bodyZh}</Text>
              </Stack>
            </ListRow>
          ))}
        </List>
      </Section>
    </Stack>
  )
}

export function TavernAboutSectionUi(props: Props) {
  return <TavernUiRoot><AboutBodyUi {...props} /></TavernUiRoot>
}

export function TavernAboutModalUi(props: Props & { open: boolean; onClose: () => void }) {
  return (
    <TavernUiRoot>
      <Dialog
        className="dt-dialog"
        open={props.open}
        onClose={props.onClose}
        size="lg"
        title={props.en ? 'About DSH Tavern' : '关于 DSH Tavern'}
        closeLabel={props.en ? 'Close' : '关闭'}
        footer={
          <Inline gap={8}>
            <Button size="sm" onClick={props.onCopy}>{props.copyLabel}</Button>
            <Button size="sm" variant="primary" onClick={props.onClose}>{props.en ? 'Close' : '关闭'}</Button>
          </Inline>
        }
      >
        <AboutBodyUi {...props} />
      </Dialog>
    </TavernUiRoot>
  )
}
