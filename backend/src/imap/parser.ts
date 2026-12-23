// IMAP command tokenizer for the imap-server module.
//
// Framing (CRLF, synchronizing / non-synchronizing literals) lives in server.ts;
// this file turns one command fragment (a line without CRLF, plus any literals
// appended as tokens by the framer) into a flat token list. It handles the
// subset of RFC 3501 grammar a real client sends: atoms, quoted strings,
// parenthesized lists, and FETCH body sections carried on an atom
// (`BODY.PEEK[HEADER.FIELDS (FROM SUBJECT)]<0.100>` stays one atom).

export type Token =
  | { type: 'atom'; value: string }
  | { type: 'string'; value: string }
  | { type: 'literal'; value: Buffer }
  | { type: 'lparen' }
  | { type: 'rparen' }

/** If a line ends with an IMAP literal marker `{n}` / `{n+}`, split it off. */
export function literalMarker(line: string): { head: string; size: number; plus: boolean } | null {
  const m = /\{(\d+)(\+)?\}$/.exec(line)
  if (!m) return null
  const size = Number(m[1])
  if (!Number.isSafeInteger(size) || size < 0) return null
  return { head: line.slice(0, m.index), size, plus: m[2] === '+' }
}

/** Tokenize a command fragment (no CRLF). Literals are added by the caller. */
export function tokenizeFragment(input: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  const n = input.length
  while (i < n) {
    const ch = input[i]!
    if (ch === ' ' || ch === '\t') {
      i++
      continue
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen' })
      i++
      continue
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' })
      i++
      continue
    }
    if (ch === '"') {
      let value = ''
      i++
      while (i < n) {
        const c = input[i]!
        if (c === '\\' && i + 1 < n) {
          value += input[i + 1]!
          i += 2
          continue
        }
        if (c === '"') {
          i++
          break
        }
        value += c
        i++
      }
      tokens.push({ type: 'string', value })
      continue
    }
    // Atom, possibly carrying a `[section]` (which may contain spaces, parens,
    // and quoted strings) and a `<partial>` suffix.
    let value = ''
    while (i < n) {
      const c = input[i]!
      if (c === ' ' || c === '\t' || c === '(' || c === ')' || c === '"') break
      if (c === '[') {
        const consumed = captureBracket(input, i)
        value += consumed.text
        i = consumed.next
        continue
      }
      if (c === '<') {
        const consumed = captureAngle(input, i)
        value += consumed.text
        i = consumed.next
        continue
      }
      value += c
      i++
    }
    if (value.length > 0) tokens.push({ type: 'atom', value })
  }
  return tokens
}

/** Capture `[...]` with embedded quoted strings / parens intact. */
function captureBracket(input: string, start: number): { text: string; next: number } {
  let i = start + 1
  let text = '['
  const n = input.length
  let inQuote = false
  while (i < n) {
    const c = input[i]!
    if (inQuote) {
      if (c === '\\' && i + 1 < n) {
        text += c + input[i + 1]!
        i += 2
        continue
      }
      if (c === '"') inQuote = false
      text += c
      i++
      continue
    }
    if (c === '"') {
      inQuote = true
      text += c
      i++
      continue
    }
    text += c
    i++
    if (c === ']') break
  }
  return { text, next: i }
}

function captureAngle(input: string, start: number): { text: string; next: number } {
  let i = start + 1
  let text = '<'
  const n = input.length
  while (i < n) {
    const c = input[i]!
    text += c
    i++
    if (c === '>') break
  }
  return { text, next: i }
}

/** Arg cursor over a token list. */
export class TokenCursor {
  constructor(public readonly tokens: Token[], public i = 0) {}

  peek(): Token | undefined {
    return this.tokens[this.i]
  }

  next(): Token | undefined {
    return this.tokens[this.i++]
  }

  atEnd(): boolean {
    return this.i >= this.tokens.length
  }

  /** Next token as a string (atom / quoted string / literal decoded as UTF-8). */
  string(): string | null {
    const t = this.next()
    if (!t) return null
    if (t.type === 'atom' || t.type === 'string') return t.value
    if (t.type === 'literal') return t.value.toString('utf8')
    return null
  }

  atom(): string | null {
    const t = this.next()
    return t && t.type === 'atom' ? t.value : null
  }

  /** Consume a parenthesized list of tokens; returns null if not a list. */
  list(): Token[] | null {
    const t = this.peek()
    if (!t || t.type !== 'lparen') return null
    this.i++
    const out: Token[] = []
    let depth = 1
    while (this.i < this.tokens.length) {
      const tok = this.tokens[this.i++]!
      if (tok.type === 'lparen') depth++
      else if (tok.type === 'rparen') {
        depth--
        if (depth === 0) return out
      }
      out.push(tok)
    }
    return out
  }

  /** Skip one full token (including a parenthesized list). */
  skip(): void {
    const t = this.peek()
    if (!t) return
    if (t.type === 'lparen') {
      this.list()
      return
    }
    this.i++
  }
}
