import assert from 'node:assert/strict'
import test from 'node:test'
import {readScenery} from './src/scenery.ts'

test('a corrupt or empty facade does not drop the pod or subsequent buildings',()=>{
  const int=n=>{const b=Buffer.alloc(4); b.writeInt32LE(n); return b}
  const block=b=>Buffer.concat([int(b.length),b])
  const text=s=>block(Buffer.from(s))
  const instance=skin=>Buffer.concat([Buffer.alloc(41),int(2),text('BuildingFacade'),block(skin),
    text('Rotatable'),block(int(5))])
  const skins=[int(10),text(''),text('modded'),text('permit_hqbase_aquatic')]
  const data=Buffer.concat([Buffer.alloc(12),int(1),text('Headquarters'),int(skins.length),
    block(Buffer.concat(skins.map(instance))),text('Game')])
  const scene=readScenery(data,new Map([['BuildingFacade',[{name:'currentFacade',code:12}]]]),4,4)
  assert.deepEqual(scene.objects.map(o=>o.facade),[undefined,undefined,'modded','permit_hqbase_aquatic'])
  assert.ok(scene.objects.every(o=>o.orientation===5))
  assert.equal(scene.pod.facade,'permit_hqbase_aquatic')
})
