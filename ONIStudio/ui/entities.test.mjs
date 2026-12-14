import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import test from 'node:test'
import {openSave} from './src/oniSave.ts'

const sample=new URL('../../../仓库-177-水温1C.sav',import.meta.url)
test('entity edits survive compression without changing other instances',{skip:!existsSync(sample)},async()=>{
  const save=await openSave(new Blob([readFileSync(sample)]),[])
  const {items,error}=save.getEntities()
  assert.equal(error,'')
  const dupe=items.find(item=>item.kind==='复制人')
  const animal=items.find(item=>item.kind==='动物'&&item.stats.some(s=>s.id==='Age'))
  assert.ok(dupe.components.some(c=>c.name==='MinionIdentity'&&c.fields.includes('name')&&c.size>0))
  assert.ok(animal.components.some(c=>c.name==='CreatureBrain'))
  const changes=new Map()
  const expected=structuredClone(items)
  for(const [item,key,value] of [[dupe,'Stress',12.5],[dupe,'Digging',18],[dupe,'Calories',2234.5],[animal,'Age',9.25],[animal,'Wildness',45]]){
    const stat=expected.find(e=>e.id===item.id).stats.find(s=>s.id===key)
    stat.value=value
    changes.set(stat.offset,String(value))
  }
  const encode=entities=>save.encode(save.map.cells,()=>[],undefined,{entities})
  const reopened=await openSave(await encode(changes),[])
  assert.deepEqual(reopened.getEntities().items,expected)
  const level=dupe.stats.find(s=>s.id==='Digging')
  for(const value of ['','NaN','-1','3.5','21'])await assert.rejects(encode(new Map([[level.offset,value]])),/整数/)
  await assert.rejects(encode(new Map([[0,'1']])),/不匹配/)
  assert.deepEqual((await openSave(await encode(new Map()),[])).getEntities().items,items)
})
