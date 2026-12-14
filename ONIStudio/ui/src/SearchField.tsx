import { Search } from 'lucide-react'
import './fields.css'

type Props = {
  placeholder: string
  value: string
  onChange: (value: string) => void
  disabled?: boolean
}

export function SearchField({placeholder, value, onChange, disabled}: Props) {
  return <label className="input-field search-field">
    <Search aria-hidden="true"/>
    <input type="search" aria-label={placeholder} placeholder={placeholder} disabled={disabled}
      value={value} onChange={event => onChange(event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) onChange('')
      }}/>
  </label>
}
