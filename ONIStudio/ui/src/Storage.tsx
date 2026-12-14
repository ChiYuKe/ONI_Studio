import { useEffect, useRef, useState } from 'react'
import { Archive, Eraser, FolderInput, FolderOpen, FolderOutput, RefreshCw, Timer } from 'lucide-react'
import { native } from './Shell'
import './storage.css'

const categories = [
  ['input', FolderInput, '输入文件', '供 MCP 使用的文件及旧版保留的副本'],
  ['output', FolderOutput, '输出文件', '转换结果、资源桥导出和另存的文件'],
  ['temp', Timer, '临时文件', '运行时使用，任务进行中请勿删除'],
  ['cache', Archive, '缓存与设置', '仅清理浏览器磁盘缓存，保留个人设置和工程文件']
] as const

type Usage = Record<typeof categories[number][0], number> & {
  root:string; total:number; free:number; partial:boolean
}
export type StorageState = { usage?:Usage; storageBusy?:boolean; storageProgress?:number; storageMessage?:string }

function size(bytes:number) {
  const units = ['B','KB','MB','GB','TB','PB']
  const i = Math.min(units.length - 1, Math.floor(Math.log2(Math.max(1, bytes)) / 10))
  return (bytes / 1024 ** i).toLocaleString('zh-CN', {maximumFractionDigits:2}) + ' ' + units[i]
}

function UsageChart({usage, progress}:{usage?:Usage; progress:number}) {
  const used = usage ? categories.reduce((n,[key]) => n + usage[key], 0) : 0
  const percent = usage ? 100 * used / usage.total : 0
  const occupied = usage ? 100 * (1 - usage.free / usage.total) : 0
  // Leave room for the rounded end without hiding the remaining disk space.
  const radius = 83.5
  const stroke = 31
  const cap = 100 * Math.asin(stroke / (2 * radius)) / (2 * Math.PI)
  const arc = Math.max(percent, occupied - cap)
  const [amount, unit] = usage ? size(used).split(' ') : [progress, '%']
  const share = percent > 0 && percent < 0.01 ? '< 0.01' : +percent.toFixed(2)
  return <div className="disk-chart">
    <div className="disk-ring" data-scanning={!usage}>
      <svg viewBox="0 0 200 200" aria-hidden="true" strokeLinecap="round" shapeRendering="geometricPrecision">
        <defs>
          <filter id="disk-edge" x="-15%" y="-15%" width="130%" height="130%" colorInterpolationFilters="sRGB">
            <feGaussianBlur stdDeviation="0.55"/>
          </filter>
          <radialGradient id="disk-track" gradientUnits="userSpaceOnUse" cx="100" cy="100" r="99">
            <stop offset=".69" stopColor="var(--rim)"/>
            <stop offset="1" stopColor="var(--track)"/>
          </radialGradient>
          <linearGradient id="disk-occupied">
            <stop stopColor="#de80f6"/>
            <stop offset="1" stopColor="var(--other)"/>
          </linearGradient>
        </defs>
        <circle r="69" cx="100" cy="100" fill="var(--track)"/>
        <g strokeWidth={stroke} transform="rotate(-90 100 100)" filter="url(#disk-edge)">
          <circle r={radius} cx="100" cy="100" stroke="url(#disk-track)"/>
          {occupied > 0 && <circle r={radius} cx="100" cy="100" stroke="url(#disk-occupied)" pathLength="100"
            className="disk-arc" strokeDasharray={arc + ' 100'}/>}
          {(!usage || used > 0) && <circle r={radius} cx="100" cy="100" stroke="var(--workspace)" pathLength="100"
            className="disk-arc" strokeDasharray={percent + ' 100'}/>}
        </g>
      </svg>
      <div className="disk-readout" key={usage ? 'result' : 'scan'} role="status">
        <div><strong>{amount}</strong> {unit}</div>
        <span>{usage ? `工作空间占磁盘 ${share}%` : '存储空间扫描中'}</span>
      </div>
    </div>
    {usage && <div className="disk-legend">
      <span data-tip={size(used)}><i/>工作空间</span>
      <span data-tip={size(Math.max(0,usage.total - usage.free - used))}><i/>其他已用空间</span>
      <span data-tip={size(usage.free)}><i/>磁盘可用空间</span>
    </div>}
  </div>
}

export function Storage({state,send,running}:{
  state:StorageState; send:(action:string,field?:string)=>void; running:boolean
}) {
  const {usage,storageBusy,storageProgress,storageMessage} = state
  const [opening, setOpening] = useState(!!native)
  const confirmation = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (!native) return
    native.postMessage({Action:'storage'})
    // Keep the initial marker visible even when a cached scan finishes immediately.
    const timer = window.setTimeout(() => setOpening(false), 350)
    return () => window.clearTimeout(timer)
  }, [])
  const scanning = opening || storageBusy
  return <div className="storage-page">
    <div className="storage-tools">
      {usage && <button onClick={() => send('openFolder','root')} data-tip={usage.root}>
        <FolderOpen/><span>{usage.root}</span>
      </button>}
      <button className="browse-path" disabled={storageBusy} onClick={() => send('storage')}>
        <RefreshCw/>{storageBusy ? '统计中' : '刷新'}
      </button>
    </div>
    <div role="status">{storageMessage || (usage?.partial && '部分文件无法读取，统计值可能偏小。')}</div>
    {(scanning || usage) && <UsageChart usage={scanning ? undefined : usage}
      progress={opening ? 0 : storageProgress ?? 0}/>}
    {usage && categories.map(([key,Icon,name,description]) =>
        <div key={key} className="storage-item">
          <Icon/>
          <div><strong>{name}</strong><p>{description}</p></div>
          <strong>{size(usage[key])}</strong>
          {key === 'cache'
            ? <button className="browse-path accent" disabled={running || storageBusy} aria-haspopup="dialog"
                onClick={() => confirmation.current?.showModal()}>清理</button>
            : <button className="browse-path" aria-label={'打开' + name + '目录'} onClick={() => send('openFolder',key)}>管理</button>}
        </div>)}
    <dialog ref={confirmation} className="cache-confirm" aria-labelledby="cache-title" aria-describedby="cache-detail"
      onKeyDown={event => event.stopPropagation()}>
      <div id="cache-title"><Eraser aria-hidden="true"/>清理缓存？</div>
      <p id="cache-detail">仅清理 WebView2 磁盘缓存。<br/>输入文件、转换结果和个人设置都会保留。</p>
      <div className="cache-actions">
        <button className="browse-path" onClick={() => confirmation.current?.close()}>取消</button>
        <button className="accent" disabled={running || storageBusy} onClick={() => {
          confirmation.current?.close()
          send('confirmClearCache')
        }}>清理缓存</button>
      </div>
    </dialog>
  </div>
}
