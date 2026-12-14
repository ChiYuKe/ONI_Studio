import { useRef, useState } from 'react'
import { usePopup } from './usePopup'
import { createPortal } from 'react-dom'
import { HexColorPicker } from 'react-colorful'
import { Check, ChevronDown, Copy, Download, X } from 'lucide-react'
import { preset, type Palette, type useAppearance } from './appearance'

export type Appearance = ReturnType<typeof useAppearance>

function parseTheme(text:string): Partial<Palette> | null {
  try {
    const data = JSON.parse(text.trim().replace(/^oni-theme-v1:/, ''))
    const source = data.theme ?? data
    const values: Partial<Palette> = {}
    for (const key of ['accent','background','foreground','line','muted','font'] as const) {
      const value = source[key]
      if (value === undefined) continue
      const format = key === 'font' ? /^[^"\\\r\n]{1,128}$/ : /^#[\da-f]{6}$/i
      if (typeof value !== 'string' || !format.test(value)) return null
      values[key] = value
    }
    return Object.keys(values).length ? values : null
  } catch { return null }
}

function ThemeImport({apply}: Pick<Appearance,'apply'>) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [text, setText] = useState('')
  const values = parseTheme(text)
  return <>
    <button aria-label="导入主题" onClick={() => dialog.current?.showModal()}><Download/></button>
    <dialog ref={dialog} className="theme-import" aria-labelledby="import-title" onClose={() => setText('')}>
      <form method="dialog" onSubmit={event => {
        if (!values) return event.preventDefault()
        apply(values)
      }}>
        <div id="import-title">导入主题</div>
        <input autoFocus aria-label="主题代码" spellCheck={false} value={text}
          placeholder={'oni-theme-v1:{"themeId":"oni","theme":{"accent":"#3a83f7"}}'}
          onChange={event => setText(event.target.value)}/>
        {text.trim() && !values && <div role="alert">无法识别主题，请粘贴完整的主题代码或主题 JSON。</div>}
        <button type="button" className="import-close" aria-label="关闭" onClick={() => dialog.current?.close()}><X/></button>
        <div className="import-actions">
          <button type="button" onClick={() => dialog.current?.close()}>取消</button>
          <button className="accent" disabled={!values}>导入主题</button>
        </div>
      </form>
    </dialog>
  </>
}

export function ThemeSelect({scheme, palette, apply, names}: Appearance) {
  const {panel, show, trigger, popup, dismiss, navigate} = usePopup()
  const [message, report] = useState('')
  const json = JSON.stringify({scheme, ...palette}, null, 2)
  const name = names.find(name => {
    const base = preset(scheme, name)
    return (Object.keys(base) as (keyof Palette)[]).every(key => base[key] === palette[key])
  })
  async function copy() {
    try {
      await navigator.clipboard.writeText(json)
      report('已复制主题')
    } catch { report('复制失败') }
    window.setTimeout(() => report(''), 2000)
  }
  function download() {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([json], {type:'application/json'}))
    link.download = 'ONIStudio-' + scheme + '.json'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  }
  function badge(colors:Palette) {
    return <span className="theme-badge" aria-hidden="true" style={{background:colors.background,color:colors.accent}}>Aa</span>
  }
  function option(key:string) {
    const colors = preset(scheme,key)
    return <button key={key} role="menuitemradio" aria-checked={name === key}
      onClick={() => { apply(colors); dismiss() }}>
      {badge(colors)}{key}{name === key && <Check/>}
    </button>
  }
  return <div className="theme-actions">
    <ThemeImport apply={apply}/>
    <button aria-label={message || '复制主题 JSON'} onClick={copy}>
      {message ? message === '复制失败' ? <X/> : <Check/> : <Copy/>}
    </button>
    <button ref={trigger} className="appearance-select preset-select" aria-haspopup="menu" aria-expanded={!!panel}
      aria-label="主题" onClick={() => show(panel ? null : 'themes')}>
      {badge(palette)}{name ?? '自定义'}<ChevronDown/>
    </button>
    {panel && createPortal(<div ref={popup} className="color-popover color-list theme-list" role="menu"
      aria-label="主题预设" onKeyDown={navigate}>
      {names.map(option)}
      <button role="menuitem" onClick={() => { dismiss(); download() }}>导出主题 JSON<Download/></button>
    </div>,document.body)}
  </div>
}

export function FontSelect({palette, apply, installed}: Appearance) {
  const {panel, show, trigger, popup, dismiss, navigate} = usePopup()
  const fonts = new Set(['系统', ...installed, palette.font])
  return <>
    <button ref={trigger} className="appearance-select font-select" aria-label="字体" aria-haspopup="menu"
      aria-expanded={!!panel} onClick={() => show(panel ? null : 'fonts')}>
      <span>{palette.font}</span><ChevronDown/>
    </button>
    {panel && createPortal(<div ref={popup} className="color-popover color-list font-list" role="menu"
      aria-label="可用字体" onKeyDown={navigate}>
      {Array.from(fonts, font => <button role="menuitemradio" key={font} aria-checked={palette.font === font}
        onClick={() => { apply({font}); dismiss() }}>
        <span>{font}</span>{palette.font === font && <Check/>}
      </button>)}
    </div>,document.body)}
  </>
}

const swatches = [
  ['蓝色','#2867C7'], ['绿色','#439F49'], ['黄色','#DCA531'], ['粉色','#EF77AF'],
  ['橙色','#D65C21'], ['紫色','#7846D2'], ['白色','#FFFFFF']
]

function ColorField({name, value, defaultAccent, change}: {
  name:string; value:string; defaultAccent?:string; change:(hex:string) => void
}) {
  const {panel, show, trigger, popup, dismiss, navigate} = usePopup()
  const choices = defaultAccent ? [['默认',defaultAccent], ...swatches, ['自定义','']] : []
  const label = choices.find(([,hex]) => hex === value)?.[0] ?? '自定义'

  return <>
    <button className="color-pill" aria-label={name} aria-expanded={!!panel} ref={trigger}
      onClick={() => show(panel ? null : defaultAccent ? 'list' : 'picker')}>
      <span style={{background:value}}/>{defaultAccent ? label : value}{defaultAccent && <ChevronDown/>}
    </button>
    {panel && createPortal(<div ref={popup} className={'color-popover color-' + panel}
      role={panel === 'list' ? 'menu' : 'dialog'} aria-label={name}
      onKeyDown={navigate}>
      {panel === 'list' ? choices.map(([title,hex]) =>
        <button key={title} role="menuitemradio" aria-checked={label === title} onClick={() => {
          if (!hex) return show('picker')
          change(hex)
          dismiss()
        }}>
          {hex && <span style={{background:hex}}/>}{title}{label === title && <Check/>}
        </button>) :
        <HexColorPicker color={value} onChange={hex => change(hex.toUpperCase())}/>}
    </div>, document.body)}
  </>
}

export function colorRow({scheme, palette, apply}: Appearance, key: Exclude<keyof Palette,'font'>, name:string, detail:string) {
  return {name, detail, control:<ColorField name={name} value={palette[key]}
    defaultAccent={key === 'accent' ? preset(scheme).accent : undefined} change={hex => apply({[key]:hex})}/>}
}
