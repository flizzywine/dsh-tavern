export const NS = 'dshWebMobileNav'

export const zh = {
  'open': '打开目录',
  'back': '返回',
  'backToConversation': '返回会话',
  'files': '文件浏览',
  'fileUpload': '添加文件',
  'fileUploadImage': '上传图片',
  'fileUploadAttachment': '上传附件',
  'previewFullscreen': '全屏预览',
  'previewExitFullscreen': '退出全屏',
  'questionExpand': '展开回答',
  'questionCollapse': '收起回答',
  'chatJumpLabel': '会话内跳转',
  'chatJumpTop': '跳到第一条提问',
  'chatJumpPrev': '上一条提问',
  'chatJumpNext': '下一条提问',
  'chatJumpBottom': '回到最新回复',
} as const

export const en: Record<MobileNavKey, string> = {
  'open': 'Open directory',
  'back': 'Back',
  'backToConversation': 'Back to conversation',
  'files': 'Files',
  'fileUpload': 'Add files',
  'fileUploadImage': 'Upload image',
  'fileUploadAttachment': 'Upload attachment',
  'previewFullscreen': 'Fullscreen preview',
  'previewExitFullscreen': 'Exit fullscreen',
  'questionExpand': 'Expand answer',
  'questionCollapse': 'Collapse answer',
  'chatJumpLabel': 'Jump within the conversation',
  'chatJumpTop': 'First message',
  'chatJumpPrev': 'Previous message',
  'chatJumpNext': 'Next message',
  'chatJumpBottom': 'Back to the latest reply',
}

export type MobileNavKey = keyof typeof zh
