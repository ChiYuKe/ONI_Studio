// Minimal block-style YAML reader for Oxygen Not Included data files.
// ONI writes templates and worldgen config with plain maps, lists and scalars;
// this reader covers that subset and rejects syntax it cannot represent instead
// of guessing. Anchors, tags and multi-document streams are intentionally absent.
export type YamlValue = string | number | boolean | null | YamlValue[] | {[key:string]:YamlValue}

type Line = {indent:number, text:string, at:number}

export function parseYaml(source:string):YamlValue {
  const lines:Line[] = []
  source.replace(/^\uFEFF/,'').split(/\r?\n/).forEach((raw,index)=>{
    if (!raw.trim()) return
    const indent = raw.length - raw.trimStart().length
    if (raw.slice(0,indent).includes('\t')) throw Error(`第 ${index+1} 行用制表符缩进`)
    const text = stripComment(raw.slice(indent)).trimEnd()
    if (!text || text==='---' || text==='...') return
    lines.push({indent,text,at:index+1})
  })
  if (!lines.length) return null
  const [value,end] = block(lines,0,lines[0].indent)
  if (end<lines.length) throw Error(`第 ${lines[end].at} 行缩进与上文不一致`)
  return value
}

function block(lines:Line[],start:number,indent:number):[YamlValue,number] {
  return sequence(lines[start]) ? sequenceBlock(lines,start,indent) : mappingBlock(lines,start,indent)
}

function mappingBlock(lines:Line[],start:number,indent:number):[{[key:string]:YamlValue},number] {
  const value:{[key:string]:YamlValue} = {}
  let i = start
  while (i<lines.length && lines[i].indent===indent && !sequence(lines[i])) {
    const line = lines[i]
    const pair = splitPair(line.text)
    if (!pair) throw Error(`第 ${line.at} 行缺少「键: 值」`)
    i++
    if (pair.rest==='') {
      // A block sequence may sit at the same indent as the key that owns it.
      if (i<lines.length && (lines[i].indent>indent || (lines[i].indent===indent && sequence(lines[i])))) {
        const [child,end] = block(lines,i,lines[i].indent)
        value[pair.key] = child
        i = end
      } else value[pair.key] = null
    } else if (pair.rest==='|' || pair.rest==='>') {
      const parts:string[] = []
      while (i<lines.length && lines[i].indent>indent) parts.push(lines[i++].text)
      value[pair.key] = parts.join(pair.rest==='>'?' ':'\n')
    } else value[pair.key] = scalar(pair.rest)
  }
  return [value,i]
}

function sequenceBlock(lines:Line[],start:number,indent:number):[YamlValue[],number] {
  const items:YamlValue[] = []
  let i = start
  while (i<lines.length && lines[i].indent===indent && sequence(lines[i])) {
    const line = lines[i]
    const rest = line.text==='-' ? '' : line.text.slice(2).trim()
    if (!rest) {
      i++
      if (i<lines.length && lines[i].indent>indent) {
        const [child,end] = block(lines,i,lines[i].indent)
        items.push(child)
        i = end
      } else items.push(null)
      continue
    }
    const pair = rest[0]==='[' || rest[0]==='{' ? undefined : splitPair(rest)
    if (!pair) {
      items.push(scalar(rest))
      i++
      continue
    }
    // Continuation keys line up after the dash unless the first pair opens a
    // nested block, in which case the canonical indent keeps the child deeper.
    const next = lines[i+1]
    const mapIndent = pair.rest==='' || !next || next.indent<=indent ? indent+2 : next.indent
    lines[i] = {indent:mapIndent,text:rest,at:line.at}
    const [child,end] = mappingBlock(lines,i,mapIndent)
    items.push(child)
    i = end
  }
  return [items,i]
}

function sequence(line:Line) {
  return line.text==='-' || line.text.startsWith('- ')
}

// Split "key: value" at the first colon that is followed by a space or ends the
// line, ignoring quoted keys. Values keep their original quotes for scalar().
function splitPair(text:string):{key:string,rest:string}|undefined {
  let quote = ''
  for (let i=0;i<text.length;i++) {
    const ch = text[i]
    if (quote) {
      if (quote==='\'' && ch==='\'' && text[i+1]==='\'') { i++; continue }
      if (ch===quote && text[i-1]!=='\\') quote = ''
      continue
    }
    if (ch==='\'' || ch==='"') { quote = ch; continue }
    if (ch===':' && (i===text.length-1 || text[i+1]===' ')) {
      return {key:unquote(text.slice(0,i).trim()),rest:text.slice(i+1).trim()}
    }
  }
  return undefined
}

function scalar(text:string):YamlValue {
  const value = text.trim()
  if (!value || value==='~' || value==='null' || value==='Null' || value==='NULL') return null
  if (value==='true' || value==='True' || value==='TRUE') return true
  if (value==='false' || value==='False' || value==='FALSE') return false
  if (value[0]==='"' || value[0]==='\'') return unquote(value)
  if (value[0]==='[' || value[0]==='{') return flow(value)
  if (/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(value)) return Number(value)
  if (/^[-+]?\.(?:inf|Inf|INF)$/.test(value)) return value[0]==='-'?-Infinity:Infinity
  if (/^\.(?:nan|NaN|NAN)$/.test(value)) return NaN
  return value
}

function flow(text:string):YamlValue {
  const closed = text[0]==='[' ? ']' : '}'
  if (!text.endsWith(closed)) throw Error(`内联集合缺少「${closed}」`)
  const body = text.slice(1,-1)
  const parts = body.trim() ? splitFlow(body) : []
  if (text[0]==='[') return parts.map(scalar)
  const value:{[key:string]:YamlValue} = {}
  for (const part of parts) {
    if (!part.trim()) continue
    const pair = splitPair(part.trim())
    if (!pair) throw Error('内联映射缺少「:」')
    value[pair.key] = scalar(pair.rest)
  }
  return value
}

function splitFlow(text:string) {
  const parts:string[] = []
  let start = 0, depth = 0, quote = ''
  for (let i=0;i<text.length;i++) {
    const ch = text[i]
    if (quote) {
      if (quote==='\'' && ch==='\'' && text[i+1]==='\'') { i++; continue }
      if (ch===quote && text[i-1]!=='\\') quote = ''
      continue
    }
    if (ch==='\'' || ch==='"') quote = ch
    else if (ch==='[' || ch==='{') depth++
    else if (ch===']' || ch==='}') depth--
    else if (ch===',' && !depth) { parts.push(text.slice(start,i)); start = i+1 }
  }
  parts.push(text.slice(start))
  return parts
}

function unquote(text:string) {
  if (text.length>=2 && text[0]==='"' && text[text.length-1]==='"') {
    try { return JSON.parse(text) as string }
    catch { throw Error('双引号字符串转义不正确') }
  }
  if (text.length>=2 && text[0]==='\'' && text[text.length-1]==='\'') return text.slice(1,-1).replace(/''/g,'\'')
  return text
}

function stripComment(text:string) {
  let quote = ''
  for (let i=0;i<text.length;i++) {
    const ch = text[i]
    if (quote) {
      if (quote==='\'' && ch==='\'' && text[i+1]==='\'') { i++; continue }
      if (ch===quote && text[i-1]!=='\\') quote = ''
      continue
    }
    if (ch==='\'' || ch==='"') { quote = ch; continue }
    if (ch==='#' && (!i || /\s/.test(text[i-1]))) return text.slice(0,i)
  }
  return text
}
