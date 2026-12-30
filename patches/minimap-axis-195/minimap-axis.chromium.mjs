import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'

const { chromium } = createRequire(import.meta.url)('playwright-core')
const source = await readFile(new URL('../../client/graph.js', import.meta.url), 'utf8')

test('minimap keeps the cross-axis position and keyboard focus', async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME })
  try {
    for (const width of [360, 1360]) {
      const page = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: true })
      await page.setContent('<main style="width:90vw;height:540px"></main>')
      await page.addScriptTag({ type: 'module', content: source + '\nwindow.mountGraph = mountGraph' })
      await page.waitForFunction(() => window.mountGraph)
      for (const direction of ['vertical', 'horizontal']) {
        for (const wheel of ['scroll', 'zoom']) {
          const vertical = direction === 'vertical'
          const step = vertical ? 'y' : 'x'
          const cross = vertical ? 'x' : 'y'
          await page.evaluate(({ direction, wheel }) => {
            const nodes = Array.from({ length: 20 }, (_, i) => ({ id: 's'+i, label: 'S'+i }))
            const edges = nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id, id: 'e'+i }))
            const host = document.querySelector('main')
            const options = { direction, wheel, minimap: true, minimapAxis: 'main' }
            window.chart = mountGraph(host, { nodes, edges }, options)
            chart.fit()
            chart.zoomBy(4)
          }, { direction, wheel })
          const mini = page.locator('.nova-graph-minimap')
          await mini.focus()
          const box = await mini.boundingBox()
          const point = (x, y) => [box.x + x*box.width, box.y + y*box.height]
          const view = () => page.evaluate(() => chart.getViewport().viewport)
          const initial = await view()
          async function check(before, moving) {
            const now = await view()
            assert.ok(Math.abs(now[cross]-initial[cross]) < 0.01, direction+' '+wheel+' '+width)
            assert.equal(Math.abs(now[step]-before[step]) > 0.01, moving)
            assert.ok(await mini.evaluate(el => el === document.activeElement))
            return now
          }
          await page.mouse.click(...point(.2,.2))
          let v = await check(initial, true)
          await page.mouse.down()
          await page.mouse.move(...(vertical ? point(.8,.2) : point(.2,.8)), { steps: 4 })
          v = await check(v, false)
          await page.mouse.move(...point(.8,.8), { steps: 4 })
          await page.mouse.up()
          v = await check(v, true)
          await page.touchscreen.tap(...point(.3,.3))
          v = await check(v, true)
          for (const key of ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown']) {
            await page.keyboard.press(key)
            v = await check(v, vertical === ['ArrowUp','ArrowDown'].includes(key))
          }
          await page.evaluate(() => chart.destroy())
        }
      }
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
