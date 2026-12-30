// 在正式模式執行同一組可見性對照。僅在臨時包提供測試狀態和渲染目標，沿用遊戲本身的 Three。
import { build, preview } from 'vite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const outDir=mkdtempSync(join(tmpdir(),'starwish-visibility-'))
const options={mode:'town-test',logLevel:'error',build:{outDir}}
let server
try {
  await build({...options,plugins:[{
    name:'visibility-test-target',
    transform(code,id){
      if(!id.replaceAll('\\','/').endsWith('/src/main.tsx'))return
      return code+"\nimport { WebGLRenderTarget, SRGBColorSpace } from 'three'; window.testTarget={WebGLRenderTarget,SRGBColorSpace};"
    }
  }]})
  server=await preview({...options,preview:{host:'127.0.0.1',port:5455,strictPort:true}})
  process.env.QA_URL=server.resolvedUrls.local[0]
  process.env.VISIBILITY_BUILD='r36'
  await import('./field-visibility-qa.mjs')
}finally{
  await server?.close()
  rmSync(outDir,{recursive:true,force:true})
}
