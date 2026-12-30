import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync,writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const forest=process.argv.includes('--forest')
const entry=process.argv.includes('--entry')||forest
const out=fileURLToPath(new URL(forest?'../../docs/ai3d/qa/field-r34/':entry?'../../docs/ai3d/qa/field-r33/':'../../docs/ai3d/qa/field-r28/',import.meta.url))
mkdirSync(out,{recursive:true})
const b=await chromium.launch({channel:'msedge',args:['--use-angle=d3d11','--enable-gpu']})
const errors=[], visits=[]
try{
  const p=await b.newPage({viewport:{width:1280,height:720}})
  p.on('pageerror',e=>errors.push(e.message))
  p.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,200))})
  await p.goto(process.env.QA_URL??'http://127.0.0.1:5444/')
  await p.waitForFunction(()=>window.__sw?.useGame)
  await p.evaluate(()=>{
    const s=window.__sw,g=s.useGame.getState()
    g.setProfile({classId:'knight',name:'星光散步'})
    g.startGame()
    s.prog.setStoryStep('c2_done')
    s.useGame.setState({camFollow:false,dialog:null})
  })
  const ready=async()=>{
    await p.waitForFunction(()=>{
      const s=window.__sw
      return s.scene?.getObjectByName('field-batches')?.children.length>0 && !s.stream.isPriming()&&!s.stream.stats().pending
    })
    await p.waitForTimeout(1200)
  }
  await ready()
  // 從出生點沿南北方向跑過區塊邊界，逐幀核對地面索引覆蓋與批次更新次數。
  await p.evaluate(()=>{
    const s=window.__sw
    Object.assign(s.cam,{yaw:0,yawT:0})
    window.walk={frames:0,missing:0,refresh:0,z:s.runtime.player.z,loads:s.stream.stats().loads}
    const w=window.walk
    let last=-1,version=-1
    function sample(){
      if(w.stopped)return
      if(last!==s.gl.info.render.frame){
        last=s.gl.info.render.frame
        w.frames++
        const terrain=s.scene.getObjectByName('field-batches')?.children.find(o=>!o.isInstancedMesh)
        if(!terrain?.visible || !terrain.geometry.drawRange.count)w.missing++
        if(terrain && terrain.geometry.attributes.position.version!==version){
          version=terrain.geometry.attributes.position.version
          w.refresh++
        }
      }
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  })
  await p.keyboard.down('ShiftLeft')
  await p.keyboard.down('KeyW')
  await p.waitForTimeout(5200)
  await p.keyboard.up('KeyW')
  await p.keyboard.up('ShiftLeft')
  const walk=await p.evaluate(()=>{
    const s=window.__sw,w=window.walk
    w.stopped=true
    return {...w,endZ:s.runtime.player.z,added:s.stream.stats().loads-w.loads}
  })
  console.log(walk)
  writeFileSync(out+'walk.json',JSON.stringify(walk,null,2))
  assert.ok(walk.frames>50 && walk.missing===0 && walk.refresh<walk.frames)
  assert.ok(walk.z-walk.endZ>16 && walk.added>0)
  await p.evaluate(()=>{
    const s=window.__sw
    Object.assign(s.runtime.player,s.worldData.SPAWN)
    s.cstate.placeParty(s.worldData.SPAWN,Math.PI)
    s.stream.primeStream(s.runtime.player.x,s.runtime.player.z)
  })
  await ready()
  for(let i=0;i<3;i++){
    const pos=()=>p.evaluate(()=>{const {x,z}=window.__sw.runtime.player;return [x,z]})
    const start=await pos()
    await p.mouse.click(795,406)
    await p.waitForFunction(()=>window.__sw.runtime.marker.life>0,null,{timeout:2500})
    await p.waitForTimeout(700)
    const end=await pos()
    assert.ok(Math.hypot(end[0]-start[0],end[1]-start[1])>.5,'點地未移動')
    const stats=await p.evaluate(()=>{
      const s=window.__sw, root=s.scene.getObjectByName('field-batches')
      const record=window.retired={count:root.children.length,disposed:0}
      for(const o of root.children){
        if(o.name==='field-tree-batch'){
          record.count+=2
          for(const r of [o.geometry,o.material])r.addEventListener('dispose',()=>record.disposed++)
        }
        const resource=o.isInstancedMesh?o:o.geometry
        resource.addEventListener('dispose',()=>record.disposed++)
      }
      const stats={chunks:s.stream.activeKeys().length,instances:root.children.filter(o=>o.isInstancedMesh).length}
      s.travel.enterMap(s.townData.TOWN_ID,s.townData.TOWN_SPAWN)
      return stats
    })
    await p.waitForFunction(()=>!window.__sw.scene.getObjectByName('field-batches')&&!window.__sw.mapState.loading)
    const released=await p.evaluate(()=>window.retired)
    assert.ok(released.count>1&&released.count===released.disposed,'合併資源未釋放')
    visits.push({start,end,...stats,...released})
    await p.evaluate(nearGate=>{
      const s=window.__sw
      s.travel.enterMap('overworld',nearGate?s.townData.TOWN_PORTAL.ret:{...s.worldData.SPAWN,facing:Math.PI})
    },entry && i===2)
    if(entry){
      const shell=await p.evaluate(async()=>{
        const s=window.__sw,{LAYOUT,TOWN_PORTAL}=s.townData
        const gate=LAYOUT.gate??LAYOUT.arch
        const x=TOWN_PORTAL.x+gate.x,z=TOWN_PORTAL.z+gate.z
        const start=performance.now()
        let first
        while(performance.now()-start<5000){
          await new Promise(requestAnimationFrame)
          const root=s.scene.children.find(o=>o.isGroup&&Math.abs(o.position.x-x)<.01&&Math.abs(o.position.z-z)<.01)
          const view=root?.children[0]
          if(!view?.children.length)continue
          first??=view.visible
          if(view.visible)return {first,visible:true,x:s.runtime.player.x,z:s.runtime.player.z}
        }
        return {first,visible:false}
      })
      visits.at(-1).shell=shell
      assert.ok(shell.visible,'城牆未恢復')
      if(i===2)assert.ok(shell.first,'城門旁第一幀缺少城牆')
    }
    await ready()
  }
  assert.deepEqual(errors,[])
  console.log('field-batches travel passed',visits)
}finally{
  writeFileSync(out+'travel.json',JSON.stringify({visits,errors},null,2))
  await b.close()
}
