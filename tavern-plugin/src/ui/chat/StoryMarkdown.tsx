import React from 'react'
import { Lexer, type Token } from 'marked'
import { resolveMediaUrl } from '../mobile/platform'

// Only render known tokens as React elements. Raw HTML stays text, including in code.
function safeUrl(value: string, image = false) {
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return
  if (/^https?:\/\/|^\/(?!\/)|^\.\.?\//i.test(value)) return value
  if (image && /^data:image\/(?:png|gif|jpe?g|webp|avif);base64,[a-z0-9+/]+=*$/i.test(value)) return value
}

function dialogue(text: string) {
  const fragments = text.split(
    /(“[^“”\n]+”|「[^「」\n]+」|『[^『』\n]+』|‘[^‘’\n]+’|"[^"\n]+"|(?<!\w)'[^'\n]+'(?!\w))/g,
  )
  return fragments.length === 1
    ? text
    : fragments.map((part, i) =>
        i % 2 ? (
          <span key={i} className="dt-chat-dialogue">
            {part}
          </span>
        ) : (
          part
        ),
      )
}

function renderTokens(tokens: Token[] = []): React.ReactNode {
  return tokens.map((token, key) => {
    switch (token.type) {
      case 'space':
      case 'def':
        return null
      case 'hr':
        return <hr key={key} />
      case 'br':
        return <br key={key} />
      case 'code':
        return (
          <pre key={key}>
            <code>{token.text}</code>
          </pre>
        )
      case 'codespan':
        return <code key={key}>{token.text}</code>
      case 'heading':
        return React.createElement('h' + token.depth, { key }, renderTokens(token.tokens))
      case 'paragraph':
        return <p key={key}>{renderTokens(token.tokens)}</p>
      case 'strong':
      case 'em':
      case 'del':
      case 'blockquote':
        return React.createElement(token.type, { key }, renderTokens(token.tokens))
      case 'list':
        return token.ordered ? (
          <ol key={key} start={token.start || undefined}>
            {renderTokens(token.items)}
          </ol>
        ) : (
          <ul key={key}>{renderTokens(token.items)}</ul>
        )
      case 'list_item':
        return <li key={key}>{renderTokens(token.tokens)}</li>
      case 'image': {
        const src = safeUrl(token.href, true)
        return src ? (
          <img key={key} src={resolveMediaUrl(src)} alt={token.text || '配图'} loading="lazy" />
        ) : (
          token.text
        )
      }
      case 'link': {
        const href = safeUrl(token.href)
        const content = renderTokens(token.tokens)
        return href ? (
          <a key={key} href={href} target="_blank" rel="noopener noreferrer">
            {content}
          </a>
        ) : (
          content
        )
      }
      case 'escape':
        return token.text
      case 'text':
        return token.tokens ? renderTokens(token.tokens) : dialogue(token.text)
      default:
        return token.raw
    }
  })
}

export function renderStoryMarkdown(text: string) {
  try {
    return renderTokens(Lexer.lex(text, { gfm: true }))
  } catch {
    // A malformed or deeply nested document must not take down the whole transcript.
    return text
  }
}
