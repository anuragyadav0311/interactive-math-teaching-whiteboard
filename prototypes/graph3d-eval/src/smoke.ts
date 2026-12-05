// Which call sequence actually produces a visible MathBox frame?
import * as THREE from 'three'
import { mathBox } from 'mathbox'

const out: Record<string, unknown> = { three: THREE.REVISION, variants: [] }
;(window as unknown as { __probe: unknown }).__probe = out

function ink(canvas: HTMLCanvasElement) {
  const copy = document.createElement('canvas')
  copy.width = canvas.width
  copy.height = canvas.height
  const ctx = copy.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(canvas, 0, 0)
  const { data } = ctx.getImageData(0, 0, copy.width, copy.height)
  const histogram = new Map<string, number>()
  for (let i = 0; i < data.length; i += 4) {
    const key = `${data[i]},${data[i + 1]},${data[i + 2]}`
    histogram.set(key, (histogram.get(key) ?? 0) + 1)
  }
  let background = ''
  let best = 0
  for (const [key, count] of histogram) {
    if (count > best) {
      best = count
      background = key
    }
  }
  return { ink: data.length / 4 - best, background, colours: histogram.size }
}

const host = document.getElementById('host')!
const box = mathBox({
  element: host,
  width: 480,
  height: 360,
  scale: 1,
  splash: false,
  inspect: false,
}) as any
const three = box.three
three.renderer.setClearColor(0xffffff, 1)
try {
  three.loop?.stop?.()
} catch {
  // ignore
}

const camera = three.camera as THREE.PerspectiveCamera
camera.up.set(0, 0, 1)
camera.position.set(9, -9, 7)
camera.lookAt(new THREE.Vector3(0, 0, 0))
camera.fov = 45
camera.updateProjectionMatrix()

const view = box.cartesian({ range: [[-3, 3], [-3, 3], [-3, 3]], scale: [6, 6, 6] })
view.axis({ axis: 1 })
view.axis({ axis: 2 })

const n = 48
const data: number[] = []
for (let j = 0; j < n; j += 1) {
  for (let i = 0; i < n; i += 1) {
    const x = -3 + (6 * i) / (n - 1)
    const y = -3 + (6 * j) / (n - 1)
    data.push(x, y, Math.sin(x) * Math.cos(y))
  }
}
const matrix = view.matrix({ data, channels: 3, items: 3, width: n, height: n })
matrix.surface({ color: 0x3f7fd2, shaded: true })

const canvas = host.querySelector('canvas') as HTMLCanvasElement
const variants = out.variants as unknown[]

const record = (name: string, run: () => void) => {
  try {
    run()
    variants.push({ name, ...ink(canvas) })
  } catch (error) {
    variants.push({ name, error: error instanceof Error ? error.message : String(error) })
  }
}

record('context.render only', () => box._context.render())
record('renderer.render only', () => three.renderer.render(three.scene, three.camera))
record('update + render + post', () => {
  box._context.update()
  box._context.render()
  box._context.post()
})
record('update + render + renderer.render + post', () => {
  box._context.update()
  box._context.render()
  three.renderer.render(three.scene, three.camera)
  box._context.post()
})
record('update + render + renderer.render + post (repeat)', () => {
  box._context.update()
  box._context.render()
  three.renderer.render(three.scene, three.camera)
  box._context.post()
})

await new Promise((resolve) => setTimeout(resolve, 200))
variants.push({ name: 'after 200ms idle', ...ink(canvas) })

three.loop?.start?.()
await new Promise((resolve) => setTimeout(resolve, 400))
variants.push({ name: 'after loop restarted 400ms', ...ink(canvas) })

out.done = true
document.getElementById('probe')!.textContent = JSON.stringify(out, null, 2)
