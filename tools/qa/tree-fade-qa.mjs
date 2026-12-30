import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const out=fileURLToPath(new URL('../../docs/ai3d/qa/field-r28/',import.meta.url))
mkdirSync(out,{recursive:true})
const b=await chromium.launch({channel:'msedge',args:['--use-angle=d3d11','--enable-gpu']})
try{
  const p=await b.newPage({viewport:{width:1280,height:720}})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.goto(process.env.QA_URL??'http://127.0.0.1:5444/')
  await p.waitForFunction(()=>window.__sw?.useGame)
  await p.evaluate(()=>{
    const s=window.__sw,g=s.useGame.getState()
    g.setProfile({classId:'knight',name:'林間巡旅'})
    g.startGame()
    s.useGame.setState({camFollow:false,dialog:null})
  })
  await p.waitForFunction(()=>window.__sw.scene && !window.__sw.stream.isPriming())
  await p.evaluate(async()=>{
    const s=window.__sw,{ELDER_TREE}=await import('/src/data/terrain.ts')
    s.prog.setStoryStep('c2_done')
    Object.assign(s.runtime.player,ELDER_TREE)
    s.cstate.placeParty(ELDER_TREE,Math.PI)
    s.stream.primeStream(ELDER_TREE.x,ELDER_TREE.z)
    window.elder=ELDER_TREE
  })
  await p.waitForFunction(()=>!window.__sw.stream.isPriming()&&!window.__sw.stream.stats().pending)
  await p.waitForTimeout(1000)
  const results=await p.evaluate(async()=>{
    // 固定相機，輪流讓三條視線穿過同一棵樹。每次先排除另外兩條視線。
    const s=window.__sw, p=window.elder, camera=s.camera
    s.useGame.setState({paused:true})
    const trees=s.scene.children.filter(o=>o.name.startsWith('chunk ')).flatMap(o=>o.children.filter(m=>m.geometry?.name.startsWith('field-tree-')))
    const tree=trees.find(o=>{
      const r=Math.hypot(o.position.x-p.x,o.position.z-p.z)
      return r>7 && r<15 && trees.some(a=>a!==o&&a.geometry===o.geometry)
    })
    const pos=tree.position, enemy=s.combat.units.find(u=>u.team==='enemy'&&u.alive)
    const dir=pos.clone().sub({x:p.x,y:0,z:p.z}).normalize()
    const side=dir.clone().set(-dir.z,0,dir.x)
    const clear=pos.clone().addScaledVector(side,6)
    const through=pos.clone().addScaledVector(dir,-3)
    const aim=(subject,point)=>{subject.x=point.x;subject.z=point.z}
    aim(enemy,through)
    camera.position.copy(pos).addScaledVector(dir,5)
    camera.position.y=1.5
    const log=[]
    for(const kind of ['clear','player','clear','target','clear','landmark','clear']){
      aim(s.runtime.player,kind==='player'?through:clear)
      s.cstate.hero().targetId=kind==='target'?enemy.id:null
      camera.lookAt(pos.x,kind==='landmark'?2.3:1.3,pos.z)
      camera.updateMatrixWorld()
      const start=performance.now()
      let transitions=0
      do{
        await new Promise(requestAnimationFrame)
        const pool=s.scene.getObjectByName('field-batches')
        const hits=pool.children.filter(m=>m.visible&&m.name==='field-tree-batch').reduce((n,m)=>{
          const a=m.instanceMatrix.array
          for(let i=0;i<m.count;i++)if(a[i*16+12]===Math.fround(pos.x)&&a[i*16+14]===Math.fround(pos.z))n++
          return n
        },0)
        if(tree.material.transparent)transitions++
        if(tree.material.transparent!==tree.visible || hits!==Number(!tree.visible))throw Error('重複或遺失 '+kind+' '+hits)
      }while(performance.now()-start<1250)
      const peer=trees.some(m=>m!==tree&&m.geometry===tree.geometry&&m.material.opacity===1&&!m.visible)
      log.push({kind,opacity:tree.material.opacity,peer,transitions})
    }
    return log
  })
  console.log(results)
  writeFileSync(out+'fade.json',JSON.stringify({results,errors},null,2))
  for(const r of results){
    assert.equal(r.opacity,r.kind==='clear'?1:0.09,r.kind)
    assert.ok(r.peer)
  }
  assert.deepEqual(errors,[])
}finally{await b.close()}
