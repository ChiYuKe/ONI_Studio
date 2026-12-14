import { useLayoutEffect, useState } from 'react'

const fonts = ['系统', '微软雅黑', '等线', '宋体', 'Segoe UI', 'Consolas']
export type Palette = Record<'background'|'foreground'|'accent'|'muted'|'line', string> & {font: string}
export type Scheme = 'dark' | 'light'
const presets = {
  light: {
    'ONI Studio': ['#FFFFFF','#24272B','#2C67C5','#656B72','#E9EBED'],
  },
  dark: {
    'ONI Studio': ['#151517','#EDEDEF','#7AAAFF','#B0B0B6','#3B3B3C'],
    '暮蓝': ['#282C34','#DCDDE1','#61AFEF','#ABB2BF','#3E4249']
  }
}
export function preset(scheme: Scheme, name = 'ONI Studio'): Palette {
  const options: Record<string,string[]> = presets[scheme]
  const [background,foreground,accent,muted,line] = options[name]
  return {background,foreground,accent,muted,line,font:fonts[0]}
}

function read(scheme: Scheme) {
  const result = preset(scheme)
  try {
    const saved = JSON.parse(localStorage.getItem('studio.appearance.' + scheme) || '{}')
    // Earlier versions saved the entire default palette, even without user edits.
    const oldDefault = scheme === 'dark' && saved.background === '#171819' &&
      saved.foreground === '#E1E2E3' && saved.accent === '#3279D7' &&
      saved.muted === '#A3A7AB' && saved.line === '#303234'
    for (const key of Object.keys(result) as (keyof Palette)[]) {
      if (oldDefault && key !== 'font') continue
      if (typeof saved[key] !== 'string') continue
      if (key === 'font' ? /^[^"\\\r\n]{1,128}$/.test(saved[key]) : /^#[\da-f]{6}$/i.test(saved[key])) result[key] = saved[key]
    }
  } catch { return result }
  return result
}

function buttonText(hex: string) {
  const [r,g,b] = [1,3,5].map(start => {
    const c = parseInt(hex.slice(start,start + 2),16) / 255
    return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4
  })
  return .2126 * r + .7152 * g + .0722 * b > .179 ? '#000' : '#fff'
}

export function useAppearance(scheme: Scheme, installed?: string[]) {
  const [colors, setColors] = useState(() => ({light:read('light'), dark:read('dark')}))
  const palette = colors[scheme]
  const studioFrame = useWindowPalette(scheme, palette)
  function apply(values: Partial<Palette>) {
    setColors(old => ({...old, [scheme]:{...old[scheme], ...values}}))
  }
  useLayoutEffect(() => {
    localStorage.setItem('studio.appearance.' + scheme, JSON.stringify(palette))
  }, [scheme, palette])
  return {scheme, palette, apply, studioFrame, names:Object.keys(presets[scheme]), installed:installed?.length ? installed : fonts}
}

export function useWindowPalette(scheme: Scheme, palette: Palette) {
  const studioFrame = scheme === 'dark' && palette.background === presets.dark['暮蓝'][0]
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.theme = scheme
    root.toggleAttribute('data-studio-frame', studioFrame)
    const defaults = preset(scheme)
    const custom = palette.accent !== defaults.accent
    root.toggleAttribute('data-custom-accent', custom)
    root.style.setProperty('--button-text', buttonText(palette.accent))
    root.toggleAttribute('data-custom-paper', palette.background !== defaults.background)
    for (const key of ['background','foreground','muted','line','accent'] as const) {
      root.style.setProperty('--user-' + key, palette[key])
    }
    root.style.fontFamily = palette.font === fonts[0] ? '' : '"' + palette.font + '", "Microsoft YaHei UI", sans-serif'
  }, [scheme, palette, studioFrame])
  return studioFrame
}
