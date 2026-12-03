// 武器圖示：把遊戲的武器模型（.web.glb）畫成背包用的透明小圖，存到 public/ui/weapon-icons/<武器 id>.webp。
// 先開 dev server（npm run dev，port 5183），再執行：
//   node tools/assets/build-weapon-icons.mjs [輸出資料夾] [--sheet 預覽圖.png]
// 武器 id 對照 src/data/weaponModels.ts：sword-01…、bow-01…、staff-01…、wand-01…、assassin-1…、apothecary-1…，
// 另有 shield-1～3（騎士盾牌，之後防具圖示可以用）。
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const require = createRequire(new URL('../qa/package.json', import.meta.url))
const { chromium } = require('playwright-core')

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const args = process.argv.slice(2)
const sheetAt = args.includes('--sheet') ? args[args.indexOf('--sheet') + 1] : null
const outDir = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--sheet') ?? `${ROOT}public/ui/weapon-icons/`
const BASE = process.env.QA_URL ?? 'http://localhost:5183/'

const readJson = (p) => JSON.parse(readFileSync(ROOT + p, 'utf8'))
const web = (url) => url.replace(/^\//, '').replace(/\.glb$/, '.web.glb')
const base = readJson('public/models/starwish-weapons-20261123-v001/weapons-catalog.json').items
const expansion = readJson('public/models/starwish-weapon-expansion-20261126-v001/weapons-catalog.json').items
const u = (id) => web(base.find((i) => i.id === id).url)

// 每種武器的擺法：rot 是整體旋轉（度，Z 軸負號 = 往右上傾）。模型原點在握把，+Y 指向前端。
const SPECS = {}
for (const t of [1, 2, 3]) {
  SPECS[`sword-0${t}`] = { parts: [{ url: u(`sword-0${t}`) }], rot: [0, 0, -45] }
  SPECS[`staff-0${t}`] = { parts: [{ url: u(`staff-0${t}`) }], rot: [0, 0, -40] }
  SPECS[`wand-0${t}`] = { parts: [{ url: u(`wand-0${t}`) }], rot: [0, 0, -40] }
  SPECS[`bow-0${t}`] = { parts: [{ url: u(`bow-0${t}`) }], rot: [0, 0, 0] }
}
for (const [i, id] of ['shared-shield', 'shield-silver-blue', 'shield-ivory-gold'].entries()) {
  SPECS[`shield-${i + 1}`] = { parts: [{ url: u(id) }], rot: [0, 0, 0] }
}
for (const t of [1, 2, 3]) {
  // 雙刀：兩把交叉
  const blade = web(expansion.find((i) => i.id === `assassin-${t}`).url)
  SPECS[`assassin-${t}`] = { parts: [{ url: blade, rot: [0, 0, -32] }, { url: blade, rot: [0, 0, 32] }], rot: [0, 0, 0] }
  // 藥使：藥書＋藥瓶並排
  const a = expansion.find((i) => i.id === `apothecary-${t}`)
  const [bottle, book] = a.parts.map((p) => web(p.url))
  SPECS[`apothecary-${t}`] = { parts: [{ url: bottle, pos: [0.09, 0, 0] }, { url: book, pos: [-0.09, 0, 0] }], rot: [0, 0, 0] }
}

mkdirSync(outDir, { recursive: true })
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
const page = await (await browser.newContext({ viewport: { width: 400, height: 400 } })).newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 160)))
await page.goto(`${BASE}tools/assets/weapon-icons.html`, { waitUntil: 'load' })
await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 })

const only = process.env.ONLY?.split(',')
const done = {}
for (const [id, spec] of Object.entries(SPECS)) {
  if (only && !only.includes(id)) continue
  const withBase = { ...spec, parts: spec.parts.map((p) => ({ ...p, url: `${BASE}${p.url}` })) }
  const r = await page.evaluate((s) => window.renderIcon(s), withBase)
  writeFileSync(`${outDir}${id}.webp`, Buffer.from(r.url.split(',')[1], 'base64'))
  done[id] = r
  console.log(id, 'box', r.box.join(' × '), `${Math.round((r.url.length * 3) / 4 / 1024)} KB`)
}

if (sheetAt) {
  const cells = Object.entries(done).map(([id, r]) => `<figure><img src="${r.url}" width="160" height="160"><figcaption>${id}</figcaption></figure>`)
  await page.setContent(`<body style="margin:0;background:#fff8ee;font:12px sans-serif"><div style="display:grid;grid-template-columns:repeat(6,170px);gap:6px;padding:8px">${cells.join('')}</div></body>`)
  await page.setViewportSize({ width: 1060, height: Math.ceil(cells.length / 6) * 190 + 20 })
  await page.screenshot({ path: sheetAt })
}
console.log('errors:', JSON.stringify(errors))
await browser.close()
