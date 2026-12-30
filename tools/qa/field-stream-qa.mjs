// From repo root: node tools/qa/field-stream-qa.mjs baseline|candidate [loops]
import { build, preview } from 'vite'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const label=process.argv[2]??'sample'
assert.match(label,/^[a-z0-9-]+$/)
const loops=Number(process.argv[3]??5)
assert.ok(Number.isInteger(loops)&&loops>=2&&loops<=50)
const checkBounds=process.argv.includes('--check-bounds')
const mobile=process.argv.includes('--mobile')
const boot=process.argv.includes('--boot')||mobile
const forest=process.argv.includes('--forest')||boot
const entry=process.argv.includes('--entry')||forest
const shaders=process.argv.includes('--shaders')||entry
const noParallel=process.argv.includes('--no-parallel')
const touch=process.argv.includes('--touch')
const checkGlass=process.argv.includes('--check-glass')
const webgl=process.argv.includes('--webgl')||shaders
const trace=process.argv.includes('--trace')||checkBounds||webgl
const out=fileURLToPath(new URL('../../docs/ai3d/qa/'+(mobile?'field-r36/':boot?'field-r35/':forest?'field-r34/':entry?'field-r33/':shaders?'field-r32/':trace?'field-r31/':'field-r30/'),import.meta.url))
mkdirSync(out,{recursive:true})
const temp=realpathSync(tmpdir())
const outDir=mkdtempSync(join(temp,'starwish-stream-qa-'))
const options={mode:'town-test',logLevel:'error',build:{outDir}}
let server,browser
try{
  await build({...options,plugins:[{
    name:'count-chunk-renders',enforce:'pre',
    transform(code,id){
      if(entry&&id.endsWith('/three/build/three.module.js')){
        if(boot){
          const render='this.render = function ( scene, camera ) {'
          assert.ok(code.includes(render))
          const compile='this.compile = function ( scene, camera, targetScene = null ) {'
          assert.ok(code.includes(compile))
          code=code.replace(compile,compile+`
            if(window.boot && !window.prep && window.entryActive)
              window.boot.push(['compile',performance.now(),scene.name,!!this.getRenderTarget()])
          `)
          code=code.replace(render,render+`
            if(window.boot && this.info.render.frame<8)window.boot.push(['render',performance.now(),this.info.render.frame,this.info.programs.length])
          `)
        }
        const anchor='this.renderBufferDirect = function ( camera, scene, geometry, material, object, group ) {'
        assert.ok(code.includes(anchor))
        return code.replace(anchor,anchor+`
          if(window.boot && window.entryActive && !window.started && object.name==='GlassShell'
              && material.transmission>0 && !this.getRenderTarget())window.titleGlass=true
          if(window.entryActive)window.describeDraw=()=>{
            const path=[]
            for(let p=object;p;p=p.parent)if(p.name)path.push(p.name)
            return {path:path.join('/'),material:material.type,geo:geometry.name,pass:camera!==window.__sw?.camera?'shadow':this.getRenderTarget()?'offscreen':'main',
              matName:material.name,meshType:object.type,verts:geometry.attributes.position.count,
              at:object.matrixWorld.elements.slice(12,15).map(x=>+x.toFixed(2)),transparent:material.transparent,attributes:Object.keys(geometry.attributes)}
          }
        `)
      }
      if(checkBounds&&/\/characters\/(clipModel\.ts|GlbCharacter\.tsx)$/.test(id)){
        const measure='const box = new THREE.Box3().setFromObject(scene)'
        assert.ok(code.includes(measure))
        // Compare every clone before the first animation runs. This path is excluded from timing runs.
        return code.replace(measure,`
          const data=window.boxChecks??={models:0,skins:0,failures:[],sources:{}}
          const skins=[]
          gltf.scene.traverse(n=>{if(n.isSkinnedMesh)skins.push(n)})
          const copies=[]
          scene.traverse(n=>{if(n.isSkinnedMesh)copies.push(n)})
          const path=gltf.parser.options.path
          if(copies.length){
            data.models++
            data.sources[path]=(data.sources[path]??0)+1
          }
          for(const [i,n] of copies.entries()){
            data.skins++
            if(!n.boundingBox || n.boundingBox===skins[i].boundingBox || n.skeleton===skins[i].skeleton)
              data.failures.push(path+' missing or shared')
          }
          ${measure}
          for(const n of copies){
            const cached=n.boundingBox
            n.boundingBox=null
            n.computeBoundingBox()
            if(!cached.equals(n.boundingBox))data.failures.push(path+' local box')
          }
          const original=new THREE.Box3().setFromObject(scene)
          if(!box.equals(original))data.failures.push(path+' world box')
        `)
      }
      if(trace&&id.endsWith('/characters/clipModel.ts')){
        const start='const scene = cloneSkinned(gltf.scene)'
        const end='return { scene, scale, offsetY:'
        assert.ok(code.includes(start)&&code.includes(end))
        return code.replace(start,'const began=performance.now(); '+start)
          .replace(end,'window.stamp("model",began); '+end)
      }
      if(trace&&id.endsWith('/three/build/three.core.js')){
        const box='return this.expandByObject( object, precise );'
        assert.ok(code.includes(box))
        return code.replace(box,'const began=performance.now();this.expandByObject(object,precise);window.stamp("bounds",began);return this;')
      }
      if(!id.replaceAll('\\','/').endsWith('/src/scene/Chunks.tsx'))return
      const anchor='const t0 = performance.now()'
      assert.ok(code.includes(anchor))
      if(trace)code=code.replace('const proxy = buildShadowProxy(root)','const t=performance.now(); const proxy = buildShadowProxy(root);window.stamp("shadow",t)')
        .replace('const geo = useChunkGeometry(c)','const geo = useChunkGeometry(c);window.stamp("terrain",t0)')
      return code.replace(anchor,'window.chunkCalls++; '+anchor)
    }
  }]})
  server=await preview({...options,preview:{host:'127.0.0.1',port:5454,strictPort:true}})
  const route=[['forest',-47,-13.7],['spring',0,-94.7],['ruins',37,-12.65],['spawn',0,14]]
  const visits=[],memory=[],errors=[]
  const quantile=(a,q)=>a.slice().sort((x,y)=>x-y)[Math.ceil(a.length*q)-1]
  browser=await chromium.launch({channel:'msedge',args:['--use-angle=d3d11','--enable-gpu']})
  const page=await browser.newPage(touch?{viewport:{width:874,height:360},isMobile:true,hasTouch:true,deviceScaleFactor:1.5}:{viewport:{width:1280,height:720}})
  const cdp=await page.context().newCDPSession(page)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,200))})
  if(noParallel)await page.addInitScript(()=>{
    const p=WebGL2RenderingContext.prototype, get=p.getExtension
    p.getExtension=function(name){
      return name==='KHR_parallel_shader_compile'?null:get.call(this,name)
    }
  })
  await page.addInitScript(({trace,webgl,entry,boot})=>{
    if(boot){
      window.boot=[]
      const proto=HTMLCanvasElement.prototype,context=proto.getContext
      proto.getContext=function(...args){
        const start=performance.now(),ctx=context.apply(this,args)
        const ms=performance.now()-start
        if(ms>3||args[0]==='webgl2')window.boot.push([args[0],start,Math.round(ms)])
        return ctx
      }
      const ext=WebGL2RenderingContext.prototype.getExtension
      WebGL2RenderingContext.prototype.getExtension=function(...args){
        const start=performance.now(),result=ext.apply(this,args)
        const ms=performance.now()-start
        if(ms>2)window.boot.push([args[0],start,Math.round(ms)])
        return result
      }
    }
    if(entry){
      window.entryActive=true
      window.tasks=[]
      new PerformanceObserver(list=>{
        for(const task of list.getEntries())if(window.started)window.tasks.push([Math.round(task.startTime-window.started),task.duration])
      }).observe({type:'longtask'})
      window.prof={frames:[],slowCalls:[]}
      requestAnimationFrame(function sample(t){
        if(!window.entryActive)return
        const s=window.__sw
        if(window.started)window.prof.frames.push([Math.round(t-window.started),s.gl?.info.programs.length,s.stream.stats().pending,!!document.querySelector('.loading-screen')])
        requestAnimationFrame(sample)
      })
    }
    if(trace)window.stamp=(kind,t)=>{
      const p=window.prof
      if(!p)return
      p[kind]=(p[kind]??0)+(performance.now()-t)
      p[kind+'N']=(p[kind+'N']??0)+1
    }
    // Diagnostic only. Time spent inside a WebGL call can include waiting for earlier work.
    if(webgl){
      const proto=WebGL2RenderingContext.prototype
      const links=new WeakMap()
      for(const name of ['compileShader','linkProgram','getProgramParameter','getShaderParameter',
        'getProgramInfoLog','getShaderInfoLog','getUniformLocation','getActiveUniform','getError',
        'getParameter','bufferData','bufferSubData','texImage2D','texSubImage2D','generateMipmap',
        'drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced','checkFramebufferStatus']){
        const fn=proto[name]
        proto[name]=function(...args){
          const t=performance.now()
          const result=fn.apply(this,args)
          const ms=performance.now()-t
          const p=window.prof
          if(entry&&name==='linkProgram')links.set(args[0],Math.round(t-window.started))
          if(ms>=2&&p)(p.slowCalls??=[]).push({frame:p.renderN??0,name,ms:+ms.toFixed(2),at:entry?Math.round(t-window.started):undefined,linked:links.get(args[0]),draw:window.describeDraw?.()})
          return result
        }
      }
    }
    window.chunkCalls=0
    window.resources={Buffer:0,Texture:0,VertexArray:0}
    for(const key of Object.keys(window.resources)){
      const proto=WebGL2RenderingContext.prototype
      const create=proto['create'+key],del=proto['delete'+key]
      const live=new WeakSet()
      proto['create'+key]=function(...args){
        const obj=create.apply(this,args)
        if(obj){live.add(obj);window.resources[key]++}
        return obj
      }
      proto['delete'+key]=function(obj){
        if(live.delete(obj))window.resources[key]--
        return del.call(this,obj)
      }
    }
  },{trace,webgl,entry,boot})
  await page.goto(server.resolvedUrls.local[0])
  await page.waitForFunction(()=>window.__sw?.useGame)
  if(process.argv.includes('--title'))await page.waitForTimeout(3500)
  const loading=process.argv.includes('--loading')
  await page.evaluate(loading=>{
    const s=window.__sw,g=s.useGame.getState()
    if(loading)s.loadUi.force=true
    g.setProfile({classId:'knight',name:'跨區巡旅'})
    window.started=performance.now()
    g.startGame()
    s.progress.members.knight.level=50
    s.cstate.applyStats(s.cstate.hero(),true)
    s.prog.setStoryStep('c2_done')
    s.useGame.setState({camFollow:false,camMode:'immersive'})
  },loading)
  await page.waitForFunction(()=>window.__sw.scene&&!window.__sw.stream.isPriming()&&!window.__sw.stream.stats().pending)
  const startup=await page.evaluate(shaders=>{
    if(shaders){
      const {gl}=window.__sw
      const data=window.prep={parallel:gl.extensions.has('KHR_parallel_shader_compile'),gaps:[],times:[],jobs:[],programs:gl.info.programs.length}
      let prev
      const compile=gl.compile
      gl.compile=function(...args){
        const report=window.prep??window.prof
        if(!report)return compile.apply(this,args)
        const job={at:Math.round(performance.now()-window.started),frame:report.frame,name:args[0].name,material:args[0].material?.type,offscreen:!!gl.getRenderTarget()}
        ;(report.jobs??=[]).push(job)
        const t=performance.now()
        try{return compile.apply(this,args)}finally{(report.times??=[]).push(+(performance.now()-t).toFixed(2))}
      }
      requestAnimationFrame(function sample(now){
        if(!window.prep)return
        data.frame=(data.frame??0)+1
        if(prev)data.gaps.push(+(now-prev).toFixed(2))
        prev=now
        requestAnimationFrame(sample)
      })
    }
    return Math.round(performance.now()-window.started)
  },shaders)
  await page.waitForTimeout(2000)
  const prep=shaders?await page.evaluate(()=>{
    const data=window.prep
    data.after=window.__sw.gl.info.programs.length
    if(window.entryActive){
      data.entry=window.prof
      if(window.boot)data.titleGlass=!!window.titleGlass
      if(window.boot)data.boot=window.boot.map(([name,t,...args])=>[name,Math.round(t-window.started),...args])
      data.entry.elder=!!window.__sw.scene.getObjectByName('elder-tree')
      window.entryActive=false
      window.prof=null
    }
    window.prep=null
    return data
  }):undefined
  if(shaders)await page.evaluate(()=>{
    const {gl}=window.__sw,draw=gl.renderBufferDirect
    let current
    window.describeDraw=()=>{
      if(!current)return
      const [camera,,geometry,material,object]=current
      const path=[]
      for(let p=object;p;p=p.parent)if(p.name)path.push(p.name)
      return {path:path.join('/'),material:material.type,geo:geometry.name,pass:camera!==window.__sw.camera?'shadow':gl.getRenderTarget()?'offscreen':'main',
        verts:geometry.attributes.position.count,color:material.color?.getHexString(),transparent:material.transparent}
    }
    gl.renderBufferDirect=function(...args){
      current=args
      if(window.prof&&args[3].transmission>0)(window.prof.glass??=new Set()).add(window.describeDraw().path)
      if(window.boot&&window.prof&&args[3].transmission>0&&!gl.getRenderTarget()){
        const [camera,,geometry,,object]=args
        const bounds=window.prof.bottleBounds??={}
        if(!bounds[object.id]){
          const p=camera.position.clone(),a=geometry.attributes.position
          let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity
          for(let i=0;i<a.count;i++){
            p.fromBufferAttribute(a,i).applyMatrix4(object.matrixWorld).project(camera)
            x0=Math.min(p.x,x0);x1=Math.max(p.x,x1);y0=Math.min(p.y,y0);y1=Math.max(p.y,y1)
          }
          bounds[object.id]=[x0,x1,y0,y1].map(n=>+n.toFixed(4))
        }
      }
      try{return draw.apply(this,args)}finally{current=null}
    }
  })
  if(trace)await page.evaluate(webgl=>{
    const {gl}=window.__sw,render=gl.render
    gl.render=function(...args){
      const t=performance.now()
      const result=render.apply(this,args)
      if(webgl&&window.prof)(window.prof.renderTimes??=[]).push(+(performance.now()-t).toFixed(2))
      window.stamp('render',t)
      return result
    }
  },webgl)
  const gpu=process.argv.includes('--gpu')
  const spans=[]
  if(gpu){
    cdp.on('Tracing.dataCollected',({value})=>{
      for(const event of value)if(event.dur>4000)spans.push([event.name,event.pid,event.tid,event.ts,event.dur])
    })
    await cdp.send('Tracing.start',{categories:'gpu,gpu.service,disabled-by-default-gpu.service,devtools.timeline,viz,cc,toplevel',transferMode:'ReportEvents'})
  }
  for(let lap=1;lap<=loops;lap++){
    for(const [name,x,z] of route){
      const v=await page.evaluate(async({x,z})=>{
        const {scene,stream,runtime,cstate,cam,gl}=window.__sw
        const calls=window.chunkCalls,initial=stream.stats()
        if(window.stamp)window.prof={}
        Object.assign(runtime.player,{x,z,facing:Math.PI})
        cstate.placeParty({x,z},Math.PI)
        Object.assign(cam,{yaw:0,yawT:0,tilt:0,tiltT:0,dist:8,distT:8,eff:8,tx:x,tz:z})
        let t=await new Promise(requestAnimationFrame),frame=gl.info.render.frame
        const intervals=[]
        stream.primeStream(x,z)
        const start=performance.now()
        let stable=0
        do{
          const now=await new Promise(requestAnimationFrame)
          if(now-start>12000)throw Error('串流逾時')
          if(frame===gl.info.render.frame)continue
          intervals.push(+(now-t).toFixed(2))
          t=now
          frame=gl.info.render.frame
          if(!stream.isPriming()&&!stream.stats().pending&&stream.areaReady(x,z))stable++
          else stable=0
        }while(stable<3)
        const stats=stream.stats()
        const terrain=scene.getObjectByName('field-batches').children.find(o=>!o.isInstancedMesh)
        const chunks=scene.children.filter(o=>o.name.startsWith('chunk ')).map(o=>o.name.slice(6))
        if(!terrain?.visible||!terrain.geometry.drawRange.count||chunks.sort().join('|')!==stream.activeKeys().sort().join('|'))throw Error('地面缺失或區塊清單不符')
        const profile=window.prof
        if(profile?.glass)profile.glass=[...profile.glass]
        window.prof=null
        return {loads:stats.loads-initial.loads,unloads:stats.unloads-initial.unloads,active:stats.active,calls:window.chunkCalls-calls,primeMs:stats.primeMs,intervals,profile}
      },{x,z})
      if(gpu&&lap===1&&name==='forest'){
        const done=new Promise(resolve=>cdp.once('Tracing.tracingComplete',resolve))
        await cdp.send('Tracing.end')
        await done
        writeFileSync(out+label+'-gpu.json',JSON.stringify(spans))
      }
      assert.ok(v.calls>=v.loads&&v.loads>0)
      await page.waitForTimeout(220)
      if(loading){
        if(lap===1&&name==='forest'){
          v.bar=await page.evaluate(()=>{
            const fill=document.querySelector('.ls-fill')
            return fill?fill.getBoundingClientRect().width/fill.parentElement.clientWidth:0
          })
          assert.ok(v.bar>0&&v.bar<=1.005,'載入進度條未顯示或超出範圍')
          await page.screenshot({path:out+label+'-bar.png'})
        }
        await page.locator('.loading-screen').waitFor({state:'detached'})
      }
      visits.push({lap,name,...v})
    }
    // 在獨立的貼圖壓力測試逐輪使用飄字槽，觀察整池用過一次後是否繼續配置。
    if(label==='floaters'&&lap>2)await page.evaluate(()=>{
      const s=window.__sw
      for(let i=0;i<7;i++)s.cstate.addFloater(s.runtime.player,String(i+1),'#ffffff')
    })
    // Measure only after reaching the same location. Exclude garbage collection from every timing sample.
    await page.waitForTimeout(750)
    await cdp.send('HeapProfiler.collectGarbage')
    const {usedSize,backingStorageSize}=await cdp.send('Runtime.getHeapUsage')
    const counters=await page.evaluate(()=>{
      const s=window.__sw,gl=s.gl
      let floaters=0,clouds=0,fog=0
      const spheres=new Set()
      s.scene.traverse(o=>{
        const map=o.material?.map
        if(o.isSprite&&map?.image?.width===512&&map.image.height===64&&gl.properties.get(map).__webglTexture)floaters++
        if(!o.isMesh||o.geometry.type!=='SphereGeometry'||o.geometry.attributes.position.count!==117)return
        if(o.material.color?.getHex()===0xe8f6ef&&o.material.opacity===0.28)fog++
        else if(o.material.fog===false&&o.material.color?.getHex()===0xffffff)clouds++
        else return
        spheres.add(o.geometry)
      })
      return {...window.resources,...gl.info.memory,programs:gl.info.programs.length,active:s.stream.stats().active,
        floaters,clouds,fog,spheres:spheres.size}
    })
    memory.push({lap,usedSize,backingStorageSize,...counters})
    console.log(lap,counters.Buffer,counters.geometries,usedSize)
  }
  const warm=visits.filter(v=>v.lap>1)
  const frames=warm.flatMap(v=>v.intervals)
  const sum=key=>warm.reduce((n,v)=>n+v[key],0)
  const summary={loads:sum('loads'),calls:sum('calls'),perLoad:sum('calls')/sum('loads'),primeP95:quantile(warm.map(v=>v.primeMs),.95),frameP95:quantile(frames,.95),frames:frames.length,over33:frames.filter(ms=>ms>1000/30+.1).length,over50:frames.filter(ms=>ms>50).length}
  console.log(summary)
  const boxes=checkBounds?await page.evaluate(()=>window.boxChecks):undefined
  // 靠近商人再看玻璃。出生點只要藥瓶包圍球擦到畫面邊界就會觸發透射繪製。
  if(checkGlass){
    await page.evaluate(()=>{
      const s=window.__sw,pos={x:5,z:-3.2}
      // 長路線可能還在追擊上個地點的怪。清除移動指令後再定位商人近景。
      Object.assign(s.runtime,{path:null,approach:false,chase:false,queuedSkill:null})
      s.cstate.hero().targetId=null
      s.combat.still=0
      Object.assign(s.runtime.player,pos,{facing:Math.PI,speed:0})
      s.cstate.placeParty(pos,Math.PI)
      Object.assign(s.cam,{yaw:0,yawT:0,tilt:0,tiltT:0,dist:5,distT:5,eff:5,tx:pos.x,tz:pos.z})
      s.stream.primeStream(pos.x,pos.z)
    })
    await page.waitForFunction(()=>!window.__sw.stream.isPriming()&&!window.__sw.stream.stats().pending)
    await page.waitForTimeout(800)
    if(loading)await page.locator('.loading-screen').waitFor({state:'detached'})
  }
  const visual=checkGlass?await page.evaluate(()=>{
    const {gl,camera,scene}=window.__sw,ctx=gl.getContext()
    if(gl.getRenderTarget())throw Error('未恢復主畫面')
    const draw=gl.renderBufferDirect, glass=new Set(),materials=new Set()
    gl.renderBufferDirect=function(...args){
      const [cam,,,m,o]=args
      if(cam===camera){
        materials.add(m)
        if(m.transmission>0&&o.name==='GlassShell'&&!gl.getRenderTarget())glass.add(o)
      }
      return draw.apply(this,args)
    }
    function sample(){
      const w=ctx.drawingBufferWidth,h=ctx.drawingBufferHeight
      gl.render(scene,camera)
      const pixels=new Uint8Array(w*h*4)
      ctx.readPixels(0,0,w,h,ctx.RGBA,ctx.UNSIGNED_BYTE,pixels)
      if(!pixels.some(n=>n!==0)||ctx.getError()!==ctx.NO_ERROR)throw Error('讀回畫面失敗')
      return pixels
    }
    try{
      const a=sample()
      for(const m of materials)m.needsUpdate=true
      const b=sample()
      let changed=0,max=0
      for(let i=0;i<a.length;i+=4){
        let diff=0
        for(let k=i;k<i+4;k++)diff=Math.max(diff,Math.abs(a[k]-b[k]))
        if(diff)changed++
        max=Math.max(max,diff)
      }
      const centered=[...glass].every(o=>{
        const v=o.getWorldPosition(camera.position.clone()).project(camera)
        return Math.abs(v.x)<1&&Math.abs(v.y)<1&&Math.abs(v.z)<1
      })
      return {bottles:glass.size,centered,materials:materials.size,changed,max,pixels:a.length/4,
        sides:[...glass].map(o=>o.material.side),checks:gl.debug.checkShaderErrors}
    }finally{gl.renderBufferDirect=draw}
  }):undefined
  if(checkGlass)await page.screenshot({path:out+label+'.png'})
  const tasks=entry?await page.evaluate(()=>window.tasks):undefined
  writeFileSync(out+label+'.json',JSON.stringify({version:browser.version(),startup,prep,summary,memory,visits,errors,boxes,visual,tasks},null,2))
  if(checkGlass){
    console.log(visual)
    assert.equal(visual.bottles,3)
    assert.ok(visual.centered)
    assert.ok(visual.checks&&visual.max<=1&&visual.changed<=visual.pixels*.00001)
    assert.ok(visual.sides.every(side=>side===2))
    const early=prep.boot?.filter(([kind,,name,offscreen])=>kind==='compile'&&(offscreen||name==='GlassShell'))??[]
    if(noParallel){
      assert.ok(!prep.parallel)
      const field=prep.jobs.filter(j=>!j.offscreen&&j.name!=='GlassShell')
      assert.equal(new Set(field.map(j=>j.frame)).size,field.length,'野外模型應分幀提交')
    }
    if(prep.parallel||mobile||noParallel){
      // 野外裝備與城牆也會呼叫 compile。只計入藥瓶及其離屏背景。
      const potion=prep.jobs.filter(j=>j.offscreen||j.name==='GlassShell')
      const count=potion.length+early.length
      assert.ok(count<=33&&(count>0||(process.argv.includes('--title')&&prep.titleGlass)))
    }
  }
  if(checkBounds){
    assert.ok(boxes.skins>0)
    assert.deepEqual(boxes.failures,[])
    console.log('checked',boxes.models,'models',boxes.skins,'skins')
  }
  assert.deepEqual(errors,[])
  if(label==='candidate'||label==='endurance')assert.ok(summary.perLoad<=1.1,'區塊重複執行次數過高')
  if(label!=='baseline')assert.ok(memory.every(v=>v.clouds===27&&v.fog>0&&v.spheres===1))
  if(label==='floaters')assert.equal(memory.at(-1).floaters,28)
}finally{
  await browser?.close()
  await server?.close()
  if(realpathSync(outDir)===outDir&&dirname(outDir)===temp&&/^starwish-stream-qa-[a-z0-9]{6}$/i.test(basename(outDir))){
    rmSync(outDir,{recursive:true,force:true})
  }
}
