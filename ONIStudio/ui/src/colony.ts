import {fields,Reader,type Templates} from './cluster.ts'

export type Day = {day:number} & Partial<Record<'oxygen'|'breathing'|'food'|'eaten'|'energy'|'waste'|
  'work'|'travel'|'avgWork'|'avgTravel'|'population'|'stress'|'relief'|'wild'|'tame',number>>

// Only completed dailyReports belong on the timeline. todaysReport is still accumulating.
function readReports(component:Reader,templates:Templates,days:Day[]) {
  fields(component,templates,'ReportManager',undefined,(name,reports,count)=>{
    if(name!=='dailyReports')return
    for(let i=0;i<count;i++){
      const row:Day={day:NaN}
      const report=fields(reports.block(reports.int()),templates,'ReportManager+DailyReport',undefined,(key,list,n)=>{
        if(key!=='reportEntries')return
        for(let j=0;j<n;j++){
          const entry=fields(list.block(list.int()),templates,'ReportManager+ReportEntry',f=>f.name==='contextEntries')
          const pos=Number(entry.get('accPositive')),neg=-Number(entry.get('accNegative'))
          if(!Number.isFinite(pos)||!Number.isFinite(neg)) continue
          const context=entry.get('contextEntries')
          const people=context instanceof Map?Number(context.get('sizeImpl')):NaN
          // ReportManager.ReportType values, in the units used by the colony history screen.
          switch(entry.get('reportType')){
            case 1: row.food=pos/1000;row.eaten=neg/1000;break
            case 2: if(people>0){row.stress=pos/people;row.relief=neg/people}break
            case 10:
              row.work=pos
              if(people>=0)row.population=people
              if(people>0)row.avgWork=pos/people/600*100
              break
            case 11: row.travel=pos;if(people>0)row.avgTravel=pos/people/600*100;break
            case 18: row.oxygen=pos;row.breathing=neg;break
            case 19: row.energy=pos/1000;break
            case 20: row.waste=neg/1000;break
            case 21: row.tame=pos;break
            case 22: row.wild=pos;break
          }
        }
      })
      row.day=Number(report.get('day'))
      if(Number.isInteger(row.day))days.push(row)
    }
  })
}

export function readSummary(bytes:Uint8Array,templates:Templates){
  const days:Day[]=[],buildings:{tag:string,count:number}[]=[]
  const reader=new Reader(bytes)
  let error=''
  try{
    reader.take(12)
    for(let groups=reader.int();groups>0;groups--){
      const tag=reader.string(),count=reader.int(),group=reader.block(reader.int())
      if(count<1)continue
      // All instances in a prefab group share the same building type.
      group.take(41)
      for(let c=group.int();c>0;c--){
        const type=group.string(),component=group.block(group.int())
        if(type==='BuildingComplete'){buildings.push({tag,count});break}
        if(tag==='SaveGame'&&type==='ReportManager'){
          try{readReports(component,templates,days)}catch{error='部分周期报告无法读取'}
        }
      }
    }
  }catch{error='存档对象不完整，部分统计无法读取'}
  days.sort((a,b)=>a.day-b.day)
  buildings.sort((a,b)=>b.count-a.count)
  return {days,buildings,error}
}
