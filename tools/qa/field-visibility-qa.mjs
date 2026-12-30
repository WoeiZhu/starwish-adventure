// QA_URL=http://127.0.0.1:5444/ node tools/qa/field-visibility-qa.mjs
import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const built=process.env.VISIBILITY_BUILD==='r36'
const dev=process.argv.includes('--dev36')
const folder=built?'field-r36':dev?'field-r36/dev':'quality-r25'
const out = fileURLToPath(new URL('../../docs/ai3d/qa/'+folder+'/', import.meta.url))
mkdirSync(out,{recursive:true})
const sites = [
  ['spring',0,-94.7,0,0,8], ['elder',-33.21,-9.44,0.88,-1,8],
  ['ruins',37,-12.65,0,0,8], ['altar',37,-17,0,0,8], ['grove',34.35,-78.4,0,0,8],
  ['forest',-47,-13.7,0.95,0,8], ['spawn',0,14,0,0,16],
]
const b=await chromium.launch({channel:'msedge',args:['--use-angle=d3d11','--enable-gpu']})
const errors=[], results=[]
try {
 const p=await b.newPage({viewport:{width:874,height:360},deviceScaleFactor:1.5,hasTouch:true,isMobile:true})
 p.on('pageerror',e=>errors.push(e.message))
 p.on('console',m=>{if(m.type()==='error'||m.text().includes('GL_INVALID'))errors.push(m.text().slice(0,300))})
 await p.goto(process.env.QA_URL ?? 'http://127.0.0.1:5444/')
 await p.waitForFunction(()=>window.__sw?.useGame)
 await p.evaluate(()=>{
   const s=window.__sw, g=s.useGame.getState()
   g.setProfile({classId:'knight',name:'野外巡旅'})
   g.startGame()
   s.useGame.setState({camFollow:false})
   s.progress.members.knight.level=50
   s.cstate.applyStats(s.cstate.hero(),true)
   s.prog.setStoryStep('c2_done')
 })
 await p.waitForFunction(()=>window.__sw.scene && !window.__sw.stream.isPriming())
 for (const [id,x,z,yaw,tilt,dist] of sites) {
   await p.evaluate(({x,z,dist,tilt,yaw})=>{
     const s=window.__sw,pos={x,z}
     Object.assign(s.runtime.player,{...pos,facing:Math.PI})
     s.cstate.placeParty(pos,Math.PI)
     s.useGame.setState({camMode:dist>13?'explore':'immersive'})
     Object.assign(s.cam,{yaw,yawT:yaw,tilt,tiltT:tilt,dist,distT:dist,eff:dist,tx:x,tz:z})
     s.stream.primeStream(x,z)
   },{x,z,dist,tilt,yaw})
   await p.waitForFunction(()=>!window.__sw.stream.isPriming() && !window.__sw.stream.stats().pending)
   await p.waitForTimeout(id==='spring'?3000:1400)
   const views=await p.evaluate(async yaw=>{
     const s=window.__sw, gl=s.gl, ctx=gl.getContext()
     const slots=Array.from({length:28},(_,i)=>s.scene.getObjectByName('enemy-slot-'+i))
     if(slots.some(o=>!o))throw Error('缺少顯示槽位')
     // 固定單採樣目標，避免預設 framebuffer 的多重採樣在重繪時造成微小差異。
     const T=window.testTarget??await import('/node_modules/three/build/three.module.js')
     const rt=new T.WebGLRenderTarget(ctx.drawingBufferWidth,ctx.drawingBufferHeight)
     rt.texture.colorSpace=T.SRGBColorSpace
     const frames=[]
     function sample(){
       gl.setRenderTarget(rt)
       try { gl.render(s.scene,s.camera) } finally { gl.setRenderTarget(null) }
       const {calls,triangles}=gl.info.render
       const pixels=new Uint8Array(ctx.drawingBufferWidth*ctx.drawingBufferHeight*4)
       gl.readRenderTargetPixels(rt,0,0,ctx.drawingBufferWidth,ctx.drawingBufferHeight,pixels)
       if(ctx.getError()!==ctx.NO_ERROR || !pixels.some(x=>x!==0))throw Error('無法讀回畫面')
       return {calls,triangles,pixels}
     }
     for(let j=0;j<8;j++){
       const angle=yaw+j*Math.PI/4
       Object.assign(s.cam,{yaw:angle,yawT:angle})
       const previous=gl.info.render.frame, start=performance.now()
       do {
         await new Promise(requestAnimationFrame)
         if(performance.now()-start>3000)throw Error('切換角度後未更新畫面')
       } while(gl.info.render.frame===previous)
       const hidden=slots.filter(slot=>!slot.visible)
       const protectedHidden=slots.filter((slot,i)=>{
         const u=s.cstate.enemyAt(i)
         return !slot.visible && u && (u.tier!=='normal'||u.targetId||u.id===s.cstate.hero().targetId||
           u.attackAnim>0||Math.hypot(u.x-s.runtime.player.x,u.z-s.runtime.player.z)<=14)
       }).length
       // 同一個 JS 工作內畫兩幀，中間不推進模擬、燈光、動畫或時鐘。
       // 切換角度時先讓離屏目標與透射背景更新，再於同幀比對。
       sample()
       const a=sample()
       hidden.forEach(o=>{o.visible=true})
       const c=sample()
       hidden.forEach(o=>{o.visible=false})
       let changed=0
       const before=new Uint32Array(c.pixels.buffer),after=new Uint32Array(a.pixels.buffer)
       for(let i=0;i<before.length;i++)if(before[i]!==after[i])changed++
       frames.push({degrees:j*45,hidden:hidden.length,protectedHidden,changed,
         full:{calls:c.calls,triangles:c.triangles},filtered:{calls:a.calls,triangles:a.triangles}})
     }
     Object.assign(s.cam,{yaw,yawT:yaw})
     rt.dispose()
     return frames
   },yaw)
   console.log(id,views[0], 'changed',views.reduce((n,v)=>n+v.changed,0))
   results.push({id,x,z,yaw,tilt,dist,views})
   await p.waitForTimeout(250)
   await p.screenshot({path:out+id+'.png'})
 }
 writeFileSync(out+'visibility.json',JSON.stringify({results,errors},null,2)+'\n')
 assert.deepEqual(errors,[])
 for(const {id,views} of results){
   assert.ok(views.some(v=>v.filtered.triangles<v.full.triangles),id)
   for(const v of views){
     assert.equal(v.protectedHidden,0,id)
     assert.equal(v.changed,0,id+' '+v.degrees)
     assert.ok(v.filtered.calls<=v.full.calls && v.filtered.triangles<=v.full.triangles,id)
   }
 }
} finally {await b.close()}
