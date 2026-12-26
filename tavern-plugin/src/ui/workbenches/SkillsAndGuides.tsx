import React, { useEffect, useId, useRef, useState } from 'react'
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Icon,
  Inline,
  PanelHeader,
  PanelSkeleton,
  Section,
  Stack,
  SubpageHeader,
  Switch,
  Text,
  Textarea,
} from '@dsh-tavern/ui'
import { getGlobalTavernBridge, TavernUiRoot } from '../bridge.tsx'
import { HostMarkdown } from '../host-rich.tsx'

const tGlobal = (key: string, fallback: string, params?: Record<string, any>) => {
  const fn = (globalThis as any).__dshTavernT
  if (typeof fn === 'function') {
    const res = fn(key, params)
    if (res !== undefined && res !== null) return String(res)
  }
  return fallback
}

const markdownLabels = {
  code: {
    copyLabel: tGlobal('common.4edd1d00', '复制'),
    copiedLabel: tGlobal('common.e381a576', '已复制'),
  },
  footnotes: tGlobal('common.49a132a7', '脚注'),
}

export function SkillsTabUi(props: { sessionId?: string; scope?: { sessionId?: string }; legacyHelpers?: any }) {
  const bridge = getGlobalTavernBridge()
  const helpers = props.legacyHelpers || {}
  const rpcFn = helpers.rpc || bridge?.rpc
  const sessionId = props.sessionId || props.scope?.sessionId
  const askConfirm = helpers.useTavernConfirm ? helpers.useTavernConfirm(sessionId) : (bridge?.askConfirm ?? (async () => false))
  const [skills, setSkills] = useState<any[]>([])
  const [opened, setOpened] = useState<any>(null)
  const [skillDraft, setSkillDraft] = useState<any>(null)
  const [skillPreview, setSkillPreview] = useState(false)
  const [dragging, setDragging] = useState<{ name: string; group: string } | null>(null)
  const [dropGroup, setDropGroup] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const importInput = useRef<HTMLInputElement>(null)
  const refreshVersion = useRef(0)
  const defaultSwitchId = useId()

  const roles: [string, string][] = [
    ['card', tGlobal('skills.90ff6e4b', '卡片 Agent')],
    ['foreground', tGlobal('common.89408f6d', '前台')],
    ['background', tGlobal('common.579e1d73', '后台')],
  ]

  async function refresh() {
    const version = ++refreshVersion.current
    const result = await rpcFn('listSkills', {}, sessionId)
    if (version === refreshVersion.current) setSkills(result.skills || [])
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
    } catch (err: any) {
      setError(String(err?.message || err))
    } finally {
      setBusy(false)
    }
  }

  async function importSkill(file: File | undefined) {
    if (!file) return
    const zip = /\.zip$/i.test(file.name)
    if (!zip && !/\.md$/i.test(file.name)) {
      throw new Error(tGlobal('skills.9eecbd41', '请选择 SKILL.md 或 Skill 文件夹的 .zip 压缩包'))
    }
    if (file.size > 50 * 1024 * 1024) {
      throw new Error(tGlobal('skills.f43c438d', '文件不能超过 50 MiB'))
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    const payload = zip
      ? { fileB64: helpers.bytesToBase64(bytes) }
      : { text: helpers.decodeTextResource(bytes.buffer) }
    let result = await rpcFn('importSkill', payload, sessionId)
    if (result.conflict) {
      const ok = await askConfirm(
        tGlobal('skills.1bed0c32', `已有同名 Skill「${result.name}」，用导入的版本覆盖？`, { p0: result.name }),
      )
      if (!ok) return
      result = await rpcFn('importSkill', { overwrite: true, ...payload }, sessionId)
    }
    await refresh()
    const skipped =
      Array.isArray(result.skipped) && result.skipped.length
        ? tGlobal(
            'skills.27151cb7',
            `；忽略了 ${result.skipped.length} 个非 references/*.md 文件`,
            { p0: result.skipped.length },
          )
        : ''
    setNotice(
      tGlobal('skills.c6a5fcc0', '已导入 Skill「') +
        result.skill.name +
        '」' +
        (result.skill.overwritten ? tGlobal('skills.8f666f9e', '（已覆盖）') : '') +
        skipped,
    )
  }

  function setWritingDefault(name: string, enabled: boolean) {
    return run(async () => {
      await rpcFn('setDefaultWritingSkill', { name, enabled }, sessionId)
      ++refreshVersion.current
      setSkills((items) => items.map((s) => (s.name === name ? { ...s, defaultEnabled: enabled } : s)))
      setNotice(tGlobal('skills.b9bf2393', '已保存，新游戏生效'))
    })
  }

  useEffect(() => {
    void run(refresh)
    const update = () => {
      refresh().catch((err: any) => setError(String(err?.message || err)))
    }
    window.addEventListener('focus', update)
    return () => {
      ++refreshVersion.current
      window.removeEventListener('focus', update)
    }
  }, [sessionId])

  if (opened) {
    const doc = skillDraft || opened
    return (
      <TavernUiRoot>
        <Stack gap={12} style={{ padding: 12 }}>
          <SubpageHeader
            title={opened.skill.name}
            backLabel={tGlobal('common.4968e7f6', '返回')}
            onBack={async () => {
              if (skillDraft && !(await askConfirm(tGlobal('common.a858e8aa', '放弃未保存的修改？')))) return
              setSkillDraft(null)
              setOpened(null)
            }}
            actions={
              skillDraft ? (
                <Inline gap={8}>
                  <Button size="sm" onClick={() => setSkillPreview(!skillPreview)}>
                    {skillPreview
                      ? tGlobal('skills.3a481bc7', '继续编辑')
                      : tGlobal('skills.de61aa8e', '预览')}
                  </Button>
                  <Button size="sm" disabled={busy} onClick={() => setSkillDraft(null)}>
                    {tGlobal('common.4d0b4688', '取消')}
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    loading={busy}
                    onClick={() =>
                      void run(async () => {
                        await rpcFn(
                          'editSkill',
                          {
                            name: opened.skill.name,
                            content: skillDraft.skill.content,
                            references: skillDraft.references,
                          },
                          sessionId,
                        )
                        setOpened(await rpcFn('getSkill', { name: opened.skill.name }, sessionId))
                        setSkillDraft(null)
                        await refresh()
                      })
                    }
                  >
                    {busy ? tGlobal('common.6644f061', '保存中…') : tGlobal('common.fadf24db', '保存')}
                  </Button>
                </Inline>
              ) : (
                <Button
                  size="sm"
                  onClick={() => {
                    setSkillPreview(false)
                    setSkillDraft(JSON.parse(JSON.stringify(opened)))
                  }}
                >
                  {tGlobal('common.a7f814c0', '编辑')}
                </Button>
              )
            }
          />
          {error && <Alert tone="error">{error}</Alert>}
          <Card padding="md">
            {skillDraft && !skillPreview ? (
              <Textarea
                aria-label={tGlobal('skills.5f4d8098', 'Skill 正文')}
                value={doc.skill.content}
                disabled={busy}
                rows={14}
                spellCheck={false}
                onChange={(e) =>
                  setSkillDraft({ ...skillDraft, skill: { ...skillDraft.skill, content: e.target.value } })
                }
              />
            ) : (
              <HostMarkdown
                text={String(doc.skill.content || '').replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')}
                labels={markdownLabels}
              />
            )}
          </Card>
          {(doc.references || []).map((ref: any) => (
            <Section key={ref.path} title={ref.path} collapsible defaultOpen={false}>
              <div style={{ padding: 12 }}>
                {skillDraft && !skillPreview ? (
                  <Textarea
                    aria-label={ref.path}
                    value={ref.content}
                    disabled={busy}
                    rows={10}
                    spellCheck={false}
                    onChange={(e) =>
                      setSkillDraft({
                        ...skillDraft,
                        references: skillDraft.references.map((item: any) =>
                          item.path === ref.path ? { ...item, content: e.target.value } : item,
                        ),
                      })
                    }
                  />
                ) : (
                  <HostMarkdown text={ref.content} labels={markdownLabels} />
                )}
              </div>
            </Section>
          ))}
        </Stack>
      </TavernUiRoot>
    )
  }

  return (
    <TavernUiRoot>
      <Stack gap={12} style={{ padding: 12 }}>
        <PanelHeader
          title={tGlobal('common.7b0eeec8', 'Skill 库')}
          description={tGlobal('skills.2c223f80', '拖动 Skill 调整用途，不需要的 Skill 可直接删除。')}
          divider
        >
          <input
            ref={importInput}
            type="file"
            accept=".md,.zip,text/markdown,application/zip"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              void run(() => importSkill(file))
            }}
          />
          <Button
            size="sm"
            disabled={busy}
            icon={<Icon name="upload" size={14} />}
            title={tGlobal('skills.8efc7d3d', '导入 SKILL.md，或包含 SKILL.md 与 references/ 的文件夹压缩包')}
            onClick={() => importInput.current?.click()}
          >
            {tGlobal('skills.b44d3227', '导入 Skill')}
          </Button>
          <Button size="sm" disabled={busy} icon={<Icon name="refresh" size={14} />} onClick={() => void run(refresh)}>
            {tGlobal('common.38108eaa', '刷新')}
          </Button>
        </PanelHeader>
        {error && <Alert tone="error">{error}</Alert>}
        {notice && <Alert tone="info">{notice}</Alert>}

        {roles.map(([group, title]) => {
          const items = skills.filter(
            (skill) =>
              skill.agents.includes(group) ||
              (!skill.agents.length &&
                group ===
                  (skill.purpose === 'writing'
                    ? 'foreground'
                    : skill.purpose === 'background' || skill.purpose === 'image'
                      ? 'background'
                      : 'card')),
          )
          return (
            <div
              key={group}
              style={{
                borderRadius: 'var(--dsh-ui-radius-lg)',
                outline: dropGroup === group ? '2px dashed var(--dsh-ui-accent)' : undefined,
              }}
              onDragOver={(event) => {
                if (!dragging || busy) return
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                setDropGroup(group)
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropGroup(null)
              }}
              onDrop={(event) => {
                event.preventDefault()
                setDropGroup(null)
                setDragging(null)
                if (!dragging || busy || dragging.group === group) return
                const skill = skills.find((item) => item.name === dragging.name)
                if (!skill) return
                const agents = Array.from(new Set(skill.agents.filter((r: string) => r !== dragging.group).concat(group)))
                void run(async () => {
                  await rpcFn('assignSkill', { name: skill.name, agents }, sessionId)
                  await refresh()
                })
              }}
            >
              <Section title={title} badge={<Badge size="sm">{items.length}</Badge>} variant="plain" collapsible defaultOpen>
                <Stack gap={8} style={{ paddingTop: 8 }}>
                  {items.length ? (
                    items.map((skill) => (
                      <Card
                        key={skill.name}
                        padding="sm"
                        draggable={!busy}
                        onDragStart={(event) => {
                          event.dataTransfer.setData('text/plain', skill.name)
                          event.dataTransfer.effectAllowed = 'move'
                          setDragging({ name: skill.name, group })
                        }}
                        onDragEnd={() => {
                          setDragging(null)
                          setDropGroup(null)
                        }}
                      >
                        <Stack gap={8}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, width: '100%' }}>
                            <Inline gap={4} align="center" style={{ minWidth: 0, flex: 1 }}>
                              <Icon name="drag" size={14} />
                              <Button
                                variant="ghost"
                                size="sm"
                                style={{ paddingInline: 4, fontWeight: 600 }}
                                disabled={busy}
                                onClick={() =>
                                  void run(async () =>
                                    setOpened(await rpcFn('getSkill', { name: skill.name }, sessionId)),
                                  )
                                }
                              >
                                {skill.name}
                              </Button>
                            </Inline>
                            <Inline gap={4} align="center" style={{ flex: 'none' }}>
                              <Badge size="sm">
                                {skill.source === 'builtin'
                                  ? tGlobal('common.09ceea76', '内置')
                                  : skill.source === 'plugin'
                                    ? tGlobal('common.76fcd732', '插件')
                                    : tGlobal('skills.b5f0bfe1', '自建')}
                              </Badge>
                              <Button
                                size="sm"
                                variant="ghost"
                                danger
                                disabled={busy}
                                onClick={async () => {
                                  const ok = await askConfirm(
                                    tGlobal('skills.7987f17f', 'Skill 和它的参考文件都会删除。'),
                                  {
                                    title: tGlobal('skills.aa494571', `删除 Skill “${skill.name}”？`, { p0: skill.name }),
                                    confirmText: tGlobal('common.3755f56f', '删除'),
                                    danger: true,
                                    hide: 'skill',
                                  },
                                )
                                if (ok) {
                                  void run(async () => {
                                    await rpcFn('deleteSkill', { name: skill.name }, sessionId)
                                    await refresh()
                                  })
                                }
                              }}
                            >
                              {tGlobal('common.3755f56f', '删除')}
                            </Button>
                            </Inline>
                          </div>
                          {skill.description && (
                            <div
                              style={{ cursor: 'pointer' }}
                              onClick={() =>
                                void run(async () =>
                                  setOpened(await rpcFn('getSkill', { name: skill.name }, sessionId)),
                                )
                              }
                            >
                              <Text variant="caption" tone="secondary">
                                {skill.description}
                              </Text>
                            </div>
                          )}
                          {group === 'foreground' && typeof skill.defaultEnabled === 'boolean' && (
                            <Inline gap={8} align="center" justify="between">
                              <Text variant="caption">{tGlobal('skills.55bf5cd8', '新游戏默认开启')}</Text>
                              <Switch
                                id={defaultSwitchId + skill.name}
                                label={tGlobal('skills.c6ec8d9f', `${skill.name}：新游戏默认开启`, { p0: skill.name })}
                                checked={skill.defaultEnabled}
                                disabled={busy}
                                onChange={(enabled) => void setWritingDefault(skill.name, enabled)}
                              />
                            </Inline>
                          )}
                          <details>
                            <summary style={{ cursor: 'pointer', fontSize: 'var(--dsh-ui-fs-xs)', color: 'var(--dsh-ui-text-secondary)' }}>
                              {tGlobal('skills.41392fa3', '调整用途')}
                            </summary>
                            <Inline gap={12} style={{ paddingTop: 6, flexWrap: 'wrap' }}>
                              {roles.map(([role, label]) => (
                                <Checkbox
                                  key={role}
                                  label={label}
                                  checked={skill.agents.includes(role)}
                                  disabled={busy || (skill.agents.length === 1 && skill.agents.includes(role))}
                                  onChange={(checked) => {
                                    const agents = checked
                                      ? skill.agents.concat(role)
                                      : skill.agents.filter((v: string) => v !== role)
                                    void run(async () => {
                                      await rpcFn('assignSkill', { name: skill.name, agents }, sessionId)
                                      await refresh()
                                    })
                                  }}
                                />
                              ))}
                            </Inline>
                          </details>
                        </Stack>
                      </Card>
                    ))
                  ) : (
                    <Text variant="caption" tone="tertiary">
                      {tGlobal('skills.53c2534a', '拖动 Skill 到这里')}
                    </Text>
                  )}
                </Stack>
              </Section>
            </div>
          )
        })}

        {!skills.length &&
          (busy ? (
            <PanelSkeleton label={tGlobal('skills.2cc6d812', '正在读取 Skill…')} />
          ) : (
            <EmptyState icon="sparkle" title="Skill" />
          ))}
      </Stack>
    </TavernUiRoot>
  )
}

export function GuideLibraryTabUi(props: { scope?: { sessionId?: string }; legacyHelpers?: any }) {
  const bridge = getGlobalTavernBridge()
  const helpers = props.legacyHelpers || {}
  const rpcFn = helpers.rpc || bridge?.rpc
  const sessionId = props.scope?.sessionId
  const askConfirm = helpers.useTavernConfirm ? helpers.useTavernConfirm(sessionId) : (bridge?.askConfirm ?? (async () => false))
  const [editing, setEditing] = useState<any>(null)
  const [drafts, setDrafts] = useState<string[]>([])
  const [items, setItems] = useState<any[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  async function refresh() {
    setError('')
    try {
      setItems((await rpcFn('listGuideLibrary', {}, sessionId)).items)
    } catch (err: any) {
      setError(String(err?.message || err))
    }
  }

  useEffect(() => {
    void refresh()
    const onData = (event: any) => {
      if (helpers.tavernDataChangeAffects?.(event, ['guide-library'], 'guide-library')) void refresh()
    }
    window.addEventListener('dsh-tavern-data-changed', onData)
    return () => window.removeEventListener('dsh-tavern-data-changed', onData)
  }, [sessionId])

  async function load(id: string) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await rpcFn('loadGuideLibrary', { id }, sessionId)
      helpers.liveTavernView?.invalidate(sessionId)
      setNotice(tGlobal('guideLibrary.0bff5128', '已加载到本局，保留已有指导并跳过重复内容。'))
    } catch (err: any) {
      setError(String(err?.message || err))
    } finally {
      setBusy(false)
    }
  }

  async function update(item: any, patch: Record<string, any>) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await rpcFn('updateGuideLibrary', { id: item.id, expected: item, ...patch }, sessionId)
      setEditing(null)
      await refresh();
      (helpers.notifyTavernDataChanged || bridge?.notifyDataChanged)?.(['guide-library'], 'guide-library')
      setNotice(tGlobal('guideLibrary.8274135e', '已保存到 Guide 库，已加载到游戏的指导不变。'))
    } catch (err: any) {
      setError(String(err?.message || err))
    } finally {
      setBusy(false)
    }
  }

  async function remove(item: any) {
    const ok = await askConfirm(tGlobal('guideLibrary.72b9c65f', '已加载到游戏的指导不受影响。'), {
      title: tGlobal('guideLibrary.c2e4ac7f', `删除 Guide 方案“${item.name}”？`, { p0: item.name }),
      confirmText: tGlobal('common.3755f56f', '删除'),
      danger: true,
      hide: 'guide',
    })
    if (!ok) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await rpcFn('deleteGuideLibrary', { id: item.id, expected: item }, sessionId)
      await refresh();
      (helpers.notifyTavernDataChanged || bridge?.notifyDataChanged)?.(['guide-library'], 'guide-library')
      setNotice(tGlobal('guideLibrary.66b7adac', '已从 Guide 库删除该方案。'))
    } catch (err: any) {
      setError(String(err?.message || err))
    } finally {
      setBusy(false)
    }
  }

  async function rename(item: any) {
    const name = await helpers.askTavernText?.({
      title: tGlobal('guideLibrary.7bedd1e3', '重命名 Guide 方案'),
      initialValue: item.name,
      maxLength: 80,
    })
    if (name && name !== item.name) await update(item, { name })
  }

  return (
    <TavernUiRoot>
      <Stack gap={12} style={{ padding: 12 }}>
        <PanelHeader
          title={tGlobal('common.75f5f0a8', 'Guide 库')}
          description={tGlobal(
            'guideLibrary.b4f6aaa8',
            'Guide 会注入模型上下文，用来引导剧情走向和文风。在酒馆状态中保存本局 Guide，在这里选择方案加载。加载会追加到本局，不替换已有指导。',
          )}
        >
          <Button size="sm" disabled={busy} icon={<Icon name="refresh" size={14} />} onClick={() => void refresh()}>
            {tGlobal('common.38108eaa', '刷新')}
          </Button>
        </PanelHeader>
        {error && <Alert tone="error">{error}</Alert>}
        {notice && <Alert tone="info">{notice}</Alert>}
        {items === null ? (
          <PanelSkeleton label={tGlobal('guideLibrary.a503a5b6', '正在读取 Guide 库…')} />
        ) : !items.length ? (
          <EmptyState icon="book" title={tGlobal('guideLibrary.0fee25f0', '方案')} />
        ) : (
          items.map((item) => (
            <Card key={item.id}>
              <Stack gap={12}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <Text as="strong" style={{ fontSize: 'var(--dsh-ui-fs-md)', fontWeight: 600 }}>{item.name}</Text>
                  <Button size="sm" variant="ghost" disabled={busy || Boolean(editing)} onClick={() => void rename(item)}>
                    {tGlobal('common.1cd80fd7', '重命名')}
                  </Button>
                </div>
                {editing?.id !== item.id ? (
                  <>
                    <details>
                      <summary style={{ cursor: 'pointer', fontSize: 'var(--dsh-ui-fs-sm)' }}>
                        {tGlobal('guideLibrary.174cc731', `查看指导（${item.guides.length} 条）`, {
                          p0: item.guides.length,
                        })}
                      </summary>
                      <Stack gap={8} style={{ paddingTop: 8 }}>
                        {item.guides.map((text: string, idx: number) => (
                          <Text key={idx} variant="body" tone="secondary">
                            {text}
                          </Text>
                        ))}
                      </Stack>
                    </details>
                    <Inline gap={8} style={{ flexWrap: 'wrap' }}>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busy || Boolean(editing) || !sessionId}
                        onClick={() => void load(item.id)}
                      >
                        {tGlobal('guideLibrary.3c11bc8d', '加载到本局')}
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy || Boolean(editing)}
                        onClick={() => {
                          setEditing(item)
                          setDrafts([...item.guides])
                          setError('')
                          setNotice('')
                        }}
                      >
                        {tGlobal('common.c9c77517', '修改')}
                      </Button>
                      <Button size="sm" danger disabled={busy || Boolean(editing)} onClick={() => void remove(item)}>
                        {tGlobal('guideLibrary.5ce5cf57', '删除方案')}
                      </Button>
                    </Inline>
                  </>
                ) : (
                  <Stack gap={12}>
                    <Text variant="caption" tone="secondary">
                      {tGlobal('guideLibrary.0302fbfd', '可增加、删除或修改 Guide，点击保存修改后生效。')}
                    </Text>
                    {drafts.map((text, idx) => (
                      <Stack key={idx} gap={8}>
                        <Inline justify="between" align="center">
                          <Text variant="bodyStrong">Guide {idx + 1}</Text>
                          <Button
                            size="sm"
                            variant="ghost"
                            danger
                            disabled={busy}
                            onClick={() => setDrafts(drafts.filter((_, n) => n !== idx))}
                          >
                            {tGlobal('guideLibrary.444e1c76', '删除这条 Guide')}
                          </Button>
                        </Inline>
                        <Textarea
                          rows={3}
                          value={text}
                          maxLength={2000}
                          disabled={busy}
                          onChange={(e) => setDrafts(drafts.map((v, n) => (n === idx ? e.target.value : v)))}
                        />
                      </Stack>
                    ))}
                    <Inline gap={8} style={{ flexWrap: 'wrap' }}>
                      <Button
                        size="sm"
                        disabled={busy || drafts.length >= 20}
                        onClick={() => setDrafts([...drafts, ''])}
                      >
                        {tGlobal('guideLibrary.b908ba7a', '添加 Guide')}
                      </Button>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busy || !drafts.length || drafts.some((txt) => !txt.trim())}
                        onClick={() => void update(editing, { guides: drafts })}
                      >
                        {tGlobal('common.60b4ae90', '保存修改')}
                      </Button>
                      <Button size="sm" disabled={busy} onClick={() => setEditing(null)}>
                        {tGlobal('common.4d0b4688', '取消')}
                      </Button>
                    </Inline>
                  </Stack>
                )}
              </Stack>
            </Card>
          ))
        )}
      </Stack>
    </TavernUiRoot>
  )
}

export const SkillsAndGuides = { SkillsTabUi, GuideLibraryTabUi }
