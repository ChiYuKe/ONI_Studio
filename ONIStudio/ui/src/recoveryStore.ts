export type RecoveryKind = 'scml' | 'project'
export type Recovery = {id:string; kind:RecoveryKind; name:string; time:number; data:Blob}

// Resolve only after commit. An individual request may succeed before a quota failure.
async function transact<T>(mode:IDBTransactionMode,run:(store:IDBObjectStore)=>IDBRequest<T>) {
  const db = await new Promise<IDBDatabase>((resolve,reject)=>{
    const request = indexedDB.open('oni-studio-recovery',1)
    request.onupgradeneeded = ()=>request.result.createObjectStore('records',{keyPath:'id'})
    request.onsuccess = ()=>resolve(request.result)
    request.onerror = ()=>reject(request.error)
  })
  try {
    return await new Promise<T>((resolve,reject)=>{
      const tx = db.transaction('records',mode,{durability:'strict'})
      tx.onabort = ()=>reject(tx.error ?? Error('恢复存储不可用'))
      const request = run(tx.objectStore('records'))
      tx.oncomplete = ()=>resolve(request.result)
    })
  } finally { db.close() }
}

export async function recoveries() {
  const rows:Recovery[] = await transact('readonly',store=>store.getAll())
  // Ignore legacy map records without modifying them.
  return rows.filter(row=>row.kind==='scml' || row.kind==='project').sort((a,b)=>b.time-a.time)
}

export function forgetDraft(id:string) {
  return transact('readwrite',store=>store.delete(id))
}

export async function storeRecovery(row:Recovery) {
  if (!row.data.size) throw Error('恢复数据为空')
  await transact('readwrite',store=>store.put(row))
  await transact('readwrite',store=>{
    const request = store.getAll()
    request.onsuccess = ()=>{
      const rows:Recovery[] = request.result
      const group = rows.filter(r=>r.kind===row.kind)
      group.sort((a,b)=>b.time-a.time)
      for (const old of group.slice(10)) store.delete(old.id)
    }
    return request
  })
}
