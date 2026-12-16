import { createPortal } from 'react-dom'
import { Check, ChevronDown } from 'lucide-react'
import { usePopup } from './usePopup'

export type SeedSelectOption = { id: string; label: string }

/**
 * Shared dropdown used by the seed page. It replaces native selects so the
 * trigger and the open list follow the same theme as the rest of Studio.
 */
export function SeedSelect({ label, value, options, disabled = false, className = '', onChange }: {
  label: string
  value: string
  options: readonly SeedSelectOption[]
  disabled?: boolean
  className?: string
  onChange: (value: string) => void
}) {
  const { panel, show, trigger, popup, dismiss, navigate } = usePopup()
  const current = options.find(option => option.id === value)?.label ?? (value || '—')
  const unavailable = disabled || options.length === 0
  return <>
    <button type="button" ref={trigger} className={`input-field seed-choice${className ? ` ${className}` : ''}`}
      disabled={unavailable} aria-label={`${label}：${current}`} aria-haspopup="menu" aria-expanded={!!panel}
      data-tip={options.length === 0 ? '当前没有可选档位' : undefined}
      onClick={() => show(panel ? null : 'list')}
      onKeyDown={event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          show('list')
        }
      }}>
      <span>{current}</span><ChevronDown aria-hidden="true"/>
    </button>
    {panel && createPortal(
      <div ref={popup} className="color-popover seed-choices" role="menu" aria-label={label} onKeyDown={navigate}>
        {options.map(option => <button key={option.id} type="button" role="menuitemradio"
          aria-checked={option.id === value} onClick={() => { onChange(option.id); dismiss() }}>
          {option.label}{option.id === value && <Check aria-hidden="true"/>}
        </button>)}
      </div>, trigger.current?.closest('dialog') ?? document.body)}
  </>
}
