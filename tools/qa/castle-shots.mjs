// 霧隱古堡的外觀截圖（先開 dev server：port 5183）：node castle-shots.mjs [標籤]
// 用遊戲自己的鏡頭（探索模式）拍村子的傳送門、石橋、庭院、每隻 Boss。
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const [, , label = 'shots'] = process.argv
const OUT = fileURLToPath(new URL(`../../docs/castle-qa/${label}/`, import.meta.url))
mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] })
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage()
page.on('pageerror', (e) => console.log('PAGEERROR', e.message))
await page.goto(process.env.QA_URL ?? 'http://localhost:5183/', { waitUntil: 'load' })
await page.waitForFunction(() => window.__sw?.useGame, null, { timeout: 60000 })
const ready = () => page.waitForFunction(() => !window.__sw.mapState.loading && !window.__sw.stream.isPriming(), null, { timeout: 90000 })
await page.evaluate(() => {
  const sw = window.__sw
  sw.useGame.getState().setProfile({ classId: 'knight', name: '測試' })
  sw.useGame.getState().startGame()
  for (const c of Object.keys(sw.progress.members)) sw.progress.members[c].level = 12
  for (const c of ['archer', 'mage', 'cleric']) sw.cstate.recruitAlly(c)
  sw.progress.story.step = 'done'
  sw.cstate.refreshParty()
  sw.useGame.setState({ dialog: null })
  sw.useGame.getState().setCamMode('explore')
})
await ready()
const at = async (name, x, z, facing = Math.PI) => {
  await page.evaluate(
    ({ x, z, facing }) => {
      const sw = window.__sw
      sw.runtime.path = null
      sw.runtime.player.x = x
      sw.runtime.player.z = z
      sw.runtime.player.facing = facing
      sw.cstate.placeParty({ x, z }, facing)
      // 怪物只展示、不開打
      for (const u of sw.combat.units) if (u.team === 'enemy') u.targetId = null
      sw.combat.hush = 99
    },
    { x, z, facing },
  )
  await page.waitForTimeout(2600)
  await page.screenshot({ path: OUT + name + '.png' })
}
await at('01_portal', 4.4, 3, 2.4)
await page.evaluate(() => window.__sw.travel.goCastle())
await ready()
await page.waitForTimeout(5000)
await page.screenshot({ path: OUT + '02_arrive.png' })
await at('03_gate', 0, 35)
await at('04_plaza', 0, 14)
const bosses = await page.evaluate(() => window.__sw.castleData.CASTLE_BOSSES.filter((b) => !b.final).map((b) => ({ id: b.id, x: b.x, z: b.z })))
for (const b of bosses) await at('05_' + b.id, b.x, b.z + 5)
// 最終 Boss
await page.evaluate(() => {
  const sw = window.__sw
  sw.combat.units = sw.combat.units.filter((u) => !u.castle)
  sw.progress.castle.beaten = ['boar', 'bat', 'crab', 'crystal', 'lizard']
  sw.castle.enterCastle()
})
await at('06_golem', -8, 0, 2.4)
console.log('完成', await page.evaluate(() => ({ ...window.__sw.castleStats, calls: window.__sw.gl.info.render.calls, tris: window.__sw.gl.info.render.triangles })))
await browser.close()
