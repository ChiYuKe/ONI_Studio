import {addBuildings} from './buildingSave.ts'
import {readScenery} from './scenery.ts'
import {readCluster,type Templates} from './cluster.ts'
import {writeGeysers,type GeyserChanges} from './geyserEdit.ts'
import {writePlanetClimate,type PlanetClimateChanges} from './climateEdit.ts'
import {readSummary} from './colony.ts'
import {readEntities,writeEntities,type EntityChanges} from './entities.ts'
import type {ParametersByCell} from './terrain'

// Scalar field widths from the save type codes; lists and user types carry a length prefix.
const SCALAR_SIZES=[0,1,1,1,2,2,4,4,8,8,4,8,0,4,8,8,12]
const LIST_CODES=[17,19,20,21,22]

// The JSON header only mirrors the cycle for the load screen; GameClock owns the real counter,
// so an edited cycle has to reach both. Walk the game objects up to the GameClock component.
function clockFields(data:Uint8Array,templates:Templates,tailStart:number) {
  const decoder = new TextDecoder()
  const view = new DataView(data.buffer,data.byteOffset,data.byteLength)
  const end = data.length
  function fieldOffset(start:number,length:number,type:string,name:string) {
    let pos = start
    const stop = start+length
    for (const field of templates.get(type) ?? []) {
      if (field.name===name && pos+4<=stop && pos+4<=end) return pos
      if (pos>=stop) return undefined
      if (LIST_CODES.includes(field.code)) {
        const size = view.getInt32(pos,true)
        pos += 8+Math.max(0,size)
      } else if (field.code===0 || field.code===12) {
        const size = view.getInt32(pos,true)
        pos += 4+Math.max(0,size)
      } else pos += SCALAR_SIZES[field.code] ?? 0
    }
    return undefined
  }
  let pos = tailStart+12
  const int = () => { const value = view.getInt32(pos,true); pos += 4; return value }
  const string = () => {
    const size = int()
    if (size<0 || pos+size>end) throw Error('存档对象损坏')
    const value = decoder.decode(data.subarray(pos,pos+size))
    pos += size
    return value
  }
  try {
    for (let groups=int(); groups>0; groups--) {
      const name = string()
      const count = int()
      const size = int()
      const objects = pos
      pos += size
      if (name!=='SaveGame' || count<1) continue
      let cursor = objects
      for (let n=0;n<count;n++) {
        cursor += 41
        if (cursor+4>objects+size) return undefined
        const components = view.getInt32(cursor,true)
        cursor += 4
        for (let c=0;c<components;c++) {
          const typeSize = view.getInt32(cursor,true)
          cursor += 4
          const type = decoder.decode(data.subarray(cursor,cursor+typeSize))
          cursor += typeSize
          const length = view.getInt32(cursor,true)
          cursor += 4
          if (type==='GameClock') {
            const cycle = fieldOffset(cursor,length,type,'cycle')
            const time = fieldOffset(cursor,length,type,'timeSinceStartOfCycle')
            const seconds = time===undefined ? 0 : view.getFloat32(time,true)
            return {cycle,seconds:seconds>=0 && seconds<600 ? seconds : 0}
          }
          cursor += length
        }
      }
    }
  } catch {}
  return undefined
}

// ONI Save Lab (oni-save-editor/src/lib/{template,save,sim}.ts) documents
// the directory encoding and SIMSAVE layout. Keep all unrelated bytes opaque.
function payloadOffset(bytes:Uint8Array,templates:Templates) {
  const decoder = new TextDecoder()
  const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.length)
  let pos = 16
  function count() {
    const n = view.getInt32(pos,true)
    pos += 4
    if (n<0 || n>bytes.length) throw Error('存档目录损坏')
    return n
  }
  function skip(n:number) {
    pos += n
    if (n<0 || pos>bytes.length) throw Error('存档长度无效')
  }
  function text() {
    const size = count()
    skip(size)
    return decoder.decode(bytes.subarray(pos-size,pos))
  }
  function type(depth:number) {
    if (depth>64) throw Error('存档类型嵌套过深')
    const flags = view.getUint8(pos++)
    const code = flags & 63
    let typeName:string|undefined
    if (code===17) type(depth+1)
    else {
      // User-defined and enum fields carry their type name, which nested decoding looks up.
      if (code===0 || (code===13 && !(flags&128))) typeName = text()
      if (flags&128) for (let n=view.getUint8(pos++);n;n--) type(depth+1)
    }
    return {code,typeName}
  }
  skip(view.getInt32(4,true))
  for (let n=count();n;n--) {
    const name = text()
    const fields = []
    for (let m=count()+count();m;m--) fields.push({name:text(),...type(0)})
    templates.set(name,fields)
  }
  return pos
}

async function transform(blob:Blob, codec:CompressionStream | DecompressionStream) {
  const reader = blob.stream().pipeThrough(codec).getReader()
  const parts:Uint8Array<ArrayBuffer>[] = []
  let size = 0
  for (;;) {
    const {done,value} = await reader.read()
    if (done) break
    size += value.length
    if (size>256*1024*1024) {
      await reader.cancel()
      throw Error('解压数据超过 256 MB')
    }
    parts.push(value)
  }
  return new Blob(parts)
}

export async function openSave(file:Blob, ids:number[]) {
  if (!file.size) throw Error('存档为空（0 字节），请打开备份或自动存档')
  if (file.size<20) throw Error('存档头不完整')
  if (file.size>128*1024*1024) throw Error('文件超过 128 MB')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const templates:Templates = new Map()
  let start:number
  try { start = payloadOffset(bytes,templates) }
  catch (error) {
    if (error instanceof RangeError) throw Error('存档目录不完整')
    throw error
  }
  // Keep the header independent of the disk file, which may change after opening.
  const prefix = new Blob([bytes.subarray(0,start)])
  const headerSize = new DataView(bytes.buffer).getInt32(4,true)
  const header = headerSize ? JSON.parse(new TextDecoder().decode(bytes.subarray(16,16+headerSize))) : {}
  const info = {
    name: typeof header?.baseName==='string' ? header.baseName : '',
    cluster: typeof header?.clusterId==='string' ? header.clusterId : '',
    cycles: Number.isInteger(header?.numberOfCycles) ? Number(header.numberOfCycles) : null,
    duplicants: Number.isInteger(header?.numberOfDuplicants) ? Number(header.numberOfDuplicants) : null,
  }
  const compression = new DataView(bytes.buffer).getInt32(12,true)
  if (![0,1].includes(compression)) throw Error('未知压缩格式')
  const body = new Blob([bytes.subarray(start)])
  const raw = compression ? await transform(body,new DecompressionStream('deflate')) : body
  const data = new Uint8Array(await raw.arrayBuffer())
  const view = new DataView(data.buffer)
  const magic = new TextEncoder().encode('SIMSAVE\0')
  if (data.length<9 || view.getInt32(0,true)!==5 || new TextDecoder().decode(data.subarray(4,9))!=='world')
    throw Error('无法识别世界数据')
  let base = -1
  for (let i=9;i<=data.length-29;i++) {
    if (data[i]!==83 || !magic.every((v,j)=>data[i+j]===v)) continue
    if (base!==-1) throw Error('存档包含多个模拟区块')
    base = i
  }
  if (base<0) throw Error('找不到 SIMSAVE')
  const length = view.getInt32(base-4,true)
  const version = view.getUint32(base+8,true)
  const stride = view.getUint32(base+12,true)
  const rows = view.getUint32(base+16,true)
  if (![14,15].includes(version) || stride<3 || rows<3 || stride*rows>2000000 ||
      length<29+stride*rows*(version===14?28:36) || base+length>data.length)
    throw Error('暂不支持该模拟区块版本或尺寸：v'+version)
  const width = stride-2, height = rows-2
  // Exclude the simulation border and flip from bottom-left to canvas coordinates.
  const offset = (i:number) => base+29+16*((height-Math.floor(i/width))*stride+1+i%width)
  const lookup = new Map(ids.map((id,i)=>[id,i]))
  const original = Array.from({length:width*height},(_,i)=>lookup.get(view.getInt32(offset(i),true)) ?? ids.length)
  const {cycle:clock,seconds:cycleSeconds} = clockFields(data,templates,base+length) ?? {seconds:0}
  function inspect(i:number) {
    const p = offset(i)
    return {id:view.getInt32(p,true),temperature:view.getFloat32(p+4,true),mass:view.getFloat32(p+8,true)}
  }
  let entities:ReturnType<typeof readEntities>|undefined
  const getEntities=()=>entities??=readEntities(data.subarray(base+length),templates)
  function writeTerrain(target:DataView,cells:number[],defaults:(index:number)=>number[],parameters?:ParametersByCell) {
    cells.forEach((id,i)=>{
      const t = parameters?.temperature?.[i] ?? NaN
      const m = parameters?.mass?.[i] ?? NaN
      const changed = id!==original[i]
      if (!changed && Number.isNaN(t) && Number.isNaN(m)) return
      if (t<0 || m<0 || t===Infinity || m===Infinity) throw Error('参数超出范围')
      if (original[i]===ids.length || !Number.isInteger(ids[id])) throw Error('未知材料')
      const [temperature,mass] = defaults(id)
      const p = offset(i)-base
      if (changed) target.setInt32(p,ids[id],true)
      if (changed || !Number.isNaN(t)) target.setFloat32(p+4,Number.isNaN(t)?temperature:t,true)
      if (changed || !Number.isNaN(m)) target.setFloat32(p+8,Number.isNaN(m)?mass:m,true)
    })
  }
  function sceneryData() {
    const scenery=readScenery(data.subarray(base+length),templates,width,height)
    // SIMSAVE stores disease records between the foreground and natural backwall arrays.
    const wallStart=base+29+stride*rows*24
    const wallSize=version===14?4:12
    const walls=new Uint8Array(width*height)
    const byHash=new Map(ids.map((id,i)=>[id&65535,i]))
    for(let i=0;i<walls.length;i++){
      const index=(height-Math.floor(i/width))*stride+1+i%width
      walls[i]=byHash.get(view.getUint16(wallStart+index*wallSize,true))??0
    }
    return {...scenery,walls}
  }
  let scenery:ReturnType<typeof sceneryData>|undefined
  const readWorld=()=>scenery??=sceneryData()
  async function encode(cells:number[], defaults:(index:number)=>number[], parameters?:ParametersByCell, options?:{cycle?:number,entities?:EntityChanges,geysers?:GeyserChanges,climate?:PlanetClimateChanges,buildings?:{tag:string,i:number,element?:number,orientation?:number}[]}) {
    if (cells.length!==original.length) throw Error('地图尺寸不匹配')
    const cycle = options?.cycle
    if (cycle!==undefined) {
      if (!Number.isInteger(cycle) || cycle<0 || cycle>0x7fffffff) throw Error('周期需为不小于 0 的整数')
      if (!headerSize) throw Error('存档缺少摘要，无法修改周期')
      if (clock===undefined) throw Error('定位不到游戏时钟，无法修改周期')
    }
    const output = data.slice()
    const target = new DataView(output.buffer)
    writeTerrain(new DataView(output.buffer,base,length),cells,defaults,parameters)
    if (cycle!==undefined) target.setInt32(clock!,cycle,true)
    if (options?.entities?.size) writeEntities(target,getEntities().items,options.entities)
    if (options?.geysers?.size) writeGeysers(target,cluster,options.geysers)
    // Climate trait names resize their WorldContainer component, so build a new
    // buffer instead of patching offsets in place.
    const edited = options?.climate?.size ? writePlanetClimate(output,cluster,options.climate) : output
    const payload = new Blob([options?.buildings?.length ? addBuildings(edited,base,base+length,templates,width,height,options.buildings) : edited])
    const body = compression ? await transform(payload,new CompressionStream('deflate')) : payload
    if (cycle===undefined) return new Blob([prefix,body])
    // The summary header is plain JSON ahead of the template directory, so it can be rebuilt.
    const json = new TextEncoder().encode(JSON.stringify({...header,numberOfCycles:cycle}))
    const directory = bytes.subarray(16+headerSize,start)
    const head = new Uint8Array(16+json.length+directory.length)
    head.set(bytes.subarray(0,4))
    new DataView(head.buffer).setInt32(4,json.length,true)
    head.set(bytes.subarray(8,16),8)
    head.set(json,16)
    head.set(directory,16+json.length)
    return new Blob([head,body])
  }
  const cluster = readCluster(data.subarray(base+length),templates)
  let summary:ReturnType<typeof readSummary>|undefined
  const getSummary=()=>summary??=readSummary(data.subarray(base+length),templates)
  let baseline = new Blob([prefix,body])
  async function overwrite(handle:FileSystemFileHandle,blob:Blob) {
    if (!await matches(handle,baseline)) throw Error('文件已变更，已停止覆盖。请保存副本或重新打开存档')
    await writeVerified(handle,blob,baseline)
    baseline = blob
  }
  return {info,cycleSeconds,cluster,readWorld,writeTerrain,getSummary,getEntities,map:{version:1 as const,width,height,cells:original},inspect,encode,overwrite}
}

async function matches(handle:FileSystemFileHandle,expected:Blob) {
  const file = await handle.getFile()
  if (file.size!==expected.size) return false
  const actual = new Uint8Array(await file.arrayBuffer())
  return new Uint8Array(await expected.arrayBuffer()).every((v,i)=>v===actual[i])
}

async function writeVerified(handle:FileSystemFileHandle,blob:Blob,expected:Blob) {
  if (!blob.size) throw Error('不能保存空存档')
  const stream = await handle.createWritable()
  try {
    // Writes are staged until close. Check the disk version just before committing.
    await stream.write(blob)
    if (!await matches(handle,expected)) throw Error('文件已变更，已停止覆盖。请保存副本或重新打开存档')
    await stream.close()
  } catch (error) {
    await stream.abort().catch(()=>{})
    throw error
  }
  if (!await matches(handle,blob)) throw Error(handle.name+' 写入校验失败，请另存副本')
}

// A save picker may truncate an existing file before returning its handle.
// Pick only the directory and create a fresh name after encoding succeeds.
export async function writeSaveCopy(directory:FileSystemDirectoryHandle,sourceName:string,blob:Blob) {
  if (!blob.size) throw Error('不能保存空存档')
  const stem = sourceName.replace(/\.sav$/i,'')+'-edited'
  for (let n=1;n<=1000;n++) {
    const name = stem+(n===1?'':'-'+n)+'.sav'
    try {
      await directory.getFileHandle(name)
      continue
    } catch (error) {
      if ((error as Error).name!=='NotFoundError') throw error
    }
    const handle = await directory.getFileHandle(name,{create:true})
    await writeVerified(handle,blob,new Blob())
    return name
  }
  throw Error('同名副本过多，请选择其他目录')
}
