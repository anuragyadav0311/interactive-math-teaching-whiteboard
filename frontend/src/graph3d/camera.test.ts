import { cameraGeometryIssue, cameraFovValid } from './cameraGeometry.ts'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CAMERA,
  cameraDistance,
  cameraSpherical,
  clampCameraToRange,
  classifyView,
  fitToRange,
  namedView,
  orbit,
  pan,
  serialiseCamera,
  visibleWindow,
  wheelZoomFactor,
  worldPerPixel,
  zoom,
} from './camera.ts'
import { orbitRadiansPerPixel } from '../graph/wheel.ts'
import type { SceneCamera } from './spec.ts'

/**
 * Camera arithmetic, tested without a GPU.
 *
 * The properties asserted here are the ones a teacher notices immediately when they
 * are wrong: an orbit that drifts, a pan that moves the wrong way, a named view that
 * is not actually axis-aligned, a fit that clips the surface.
 */

const RANGE = {
  x: { min: -3, max: 3 },
  y: { min: -3, max: 3 },
  z: { min: -2, max: 6 },
}

function near(actual: readonly number[], expected: readonly number[], tolerance = 1e-6): void {
  for (let index = 0; index < expected.length; index += 1) {
    expect(Math.abs(actual[index] - expected[index])).toBeLessThanOrEqual(tolerance)
  }
}

describe('orbit', () => {
  it('keeps the distance to the target', () => {
    const before = cameraDistance(DEFAULT_CAMERA)
    const after = cameraDistance(orbit(DEFAULT_CAMERA, 0.7, 0.3))
    expect(after).toBeCloseTo(before, 9)
  })

  it('keeps the target', () => {
    const moved = orbit(DEFAULT_CAMERA, 1.1, -0.4)
    expect(moved.target).toEqual(DEFAULT_CAMERA.target)
  })

  it('actually changes the direction', () => {
    const before = cameraSpherical(DEFAULT_CAMERA)
    const after = cameraSpherical(orbit(DEFAULT_CAMERA, 0.5, 0))
    expect(after.azimuth).not.toBeCloseTo(before.azimuth, 3)
  })

  it('clamps at the pole so the up vector never becomes singular', () => {
    // Ten radians of polar rotation would otherwise take the camera exactly onto
    // the +z axis, where `lookAt` has no unique solution and the view vanishes.
    const extreme = orbit(DEFAULT_CAMERA, 0, 10)
    const { polar } = cameraSpherical(extreme)
    expect(polar).toBeGreaterThan(1e-4)
    expect(polar).toBeLessThan(Math.PI - 1e-4)
  })
})

describe('pan', () => {
  it('moves position and target by the same vector', () => {
    const moved = pan(DEFAULT_CAMERA, 40, -25, 0.1)
    for (const axis of [0, 1, 2] as const) {
      const positionDelta = moved.position[axis] - DEFAULT_CAMERA.position[axis]
      const targetDelta = moved.target[axis] - DEFAULT_CAMERA.target[axis]
      expect(positionDelta).toBeCloseTo(targetDelta, 9)
    }
  })

  it('does not change the viewing direction', () => {
    const moved = pan(DEFAULT_CAMERA, 12, 34, 0.2)
    expect(cameraDistance(moved)).toBeCloseTo(cameraDistance(DEFAULT_CAMERA), 9)
  })

  it('moves perpendicular to the view direction', () => {
    const moved = pan(DEFAULT_CAMERA, 50, 0, 0.1)
    const forward = {
      x: DEFAULT_CAMERA.target[0] - DEFAULT_CAMERA.position[0],
      y: DEFAULT_CAMERA.target[1] - DEFAULT_CAMERA.position[1],
      z: DEFAULT_CAMERA.target[2] - DEFAULT_CAMERA.position[2],
    }
    const delta = {
      x: moved.target[0] - DEFAULT_CAMERA.target[0],
      y: moved.target[1] - DEFAULT_CAMERA.target[1],
      z: moved.target[2] - DEFAULT_CAMERA.target[2],
    }
    const dot = forward.x * delta.x + forward.y * delta.y + forward.z * delta.z
    expect(Math.abs(dot)).toBeLessThan(1e-6)
  })
})

describe('zoom', () => {
  it('multiplies the distance', () => {
    const before = cameraDistance(DEFAULT_CAMERA)
    expect(cameraDistance(zoom(DEFAULT_CAMERA, 0.5))).toBeCloseTo(before * 0.5, 9)
  })

  it('clamps so the camera cannot reach the target or run to infinity', () => {
    expect(cameraDistance(zoom(DEFAULT_CAMERA, 1e-9))).toBeGreaterThan(0)
    // The upper clamp is 10 000; floating-point multiplication lands a hair over.
    expect(cameraDistance(zoom(DEFAULT_CAMERA, 1e9))).toBeLessThanOrEqual(10_001)
  })
})

describe('named views', () => {
  const cases: Array<[Parameters<typeof namedView>[0], string, (camera: SceneCamera) => void]> = [
    [
      'top',
      'looks down -z from above the target',
      (camera) => {
        expect(camera.position[2]).toBeGreaterThan(camera.target[2])
        // Not exactly zero horizontal offset: the polar angle is clamped to 1e-3
        // away from the pole so `lookAt` stays solvable, which leaves a sliver of
        // offset proportional to the distance. Well under a pixel on screen.
        const offset = Math.hypot(
          camera.position[0] - camera.target[0],
          camera.position[1] - camera.target[1],
        )
        expect(offset).toBeLessThan(cameraDistance(camera) * 1e-2)
      },
    ],
    [
      'front',
      'looks along +y so the xz plane faces the viewer',
      (camera) => {
        expect(camera.position[1]).toBeLessThan(camera.target[1])
        expect(Math.abs(camera.position[2] - camera.target[2])).toBeLessThan(1e-6)
      },
    ],
    [
      'side',
      'looks from +x so the yz plane faces the viewer',
      (camera) => {
        expect(camera.position[0]).toBeGreaterThan(camera.target[0])
        expect(Math.abs(camera.position[2] - camera.target[2])).toBeLessThan(1e-6)
      },
    ],
    [
      'isometric',
      'sees all three axes equally',
      (camera) => {
        const offset = [
          camera.position[0] - camera.target[0],
          camera.position[1] - camera.target[1],
          camera.position[2] - camera.target[2],
        ]
        const magnitudes = offset.map(Math.abs)
        expect(magnitudes[0]).toBeCloseTo(magnitudes[1], 6)
        expect(magnitudes[1]).toBeCloseTo(magnitudes[2], 6)
      },
    ],
  ]

  for (const [view, description, assertion] of cases) {
    it(`${view} ${description}`, () => {
      assertion(namedView(view, DEFAULT_CAMERA))
    })
  }

  it('preserves the distance and the target', () => {
    for (const view of ['top', 'front', 'side', 'isometric'] as const) {
      const moved = namedView(view, DEFAULT_CAMERA)
      expect(cameraDistance(moved)).toBeCloseTo(cameraDistance(DEFAULT_CAMERA), 6)
      expect(moved.target).toEqual(DEFAULT_CAMERA.target)
    }
  })

  it('round-trips through classifyView', () => {
    for (const view of ['top', 'front', 'side', 'isometric'] as const) {
      expect(classifyView(namedView(view, DEFAULT_CAMERA))).toBe(view)
    }
  })

  it('reports no preset for an arbitrary angle', () => {
    expect(classifyView(orbit(DEFAULT_CAMERA, 0.4, 0.3))).toBeNull()
  })
})

describe('fitToRange', () => {
  it('centres on the box', () => {
    const fitted = fitToRange(RANGE, DEFAULT_CAMERA)
    near(fitted.target, [0, 0, 2])
  })

  it('pulls back far enough to contain the box', () => {
    const fitted = fitToRange(RANGE, DEFAULT_CAMERA)
    const extent = Math.max(6, 6, 8)
    expect(cameraDistance(fitted)).toBeGreaterThanOrEqual(extent)
  })

  it('keeps the viewing direction, so fit is not a reset', () => {
    const angled = orbit(DEFAULT_CAMERA, 0.8, 0.2)
    const fitted = fitToRange(RANGE, angled)
    expect(cameraSpherical(fitted).azimuth).toBeCloseTo(cameraSpherical(angled).azimuth, 6)
    expect(cameraSpherical(fitted).polar).toBeCloseTo(cameraSpherical(angled).polar, 6)
  })

  it('handles a degenerate box without producing NaN', () => {
    const fitted = fitToRange(
      { x: { min: 1, max: 1 }, y: { min: 1, max: 1 }, z: { min: 1, max: 1 } },
      DEFAULT_CAMERA,
    )
    expect(fitted.position.every(Number.isFinite)).toBe(true)
    expect(cameraDistance(fitted)).toBeGreaterThan(0)
  })
})

describe('serialiseCamera', () => {
  it('produces plain JSON', () => {
    const serialised = serialiseCamera(DEFAULT_CAMERA)
    expect(() => JSON.stringify(serialised)).not.toThrow()
    expect(serialised).toMatchObject({ projection: 'perspective', fov: 45 })
  })
})

// --- M8.U2: the camera window and the fixed-mode clamp ----------------------

describe('visibleWindow (explore mode)', () => {
  it('covers the target with the same extent the orthographic frustum uses', () => {
    const lookingDown = { ...DEFAULT_CAMERA, position: [0, 0, 10] as [number, number, number], target: [0, 0, 0] as [number, number, number] }
    const window = visibleWindow(lookingDown, 1)
    // halfHeight = 10 · tan(22.5°) ≈ 4.14; straight down the polar clamp multiplies
    // by 3, and the widest axis is what the window reports.
    expect(window.x.min).toBeCloseTo(-3 * 4.142, 2)
    expect(window.x.max).toBeCloseTo(3 * 4.142, 2)
    expect(window.y.max).toBeCloseTo(3 * 4.142, 2)
  })

  it('grows with distance (zoom out sees more, zoom in sees less)', () => {
    const near = visibleWindow({ ...DEFAULT_CAMERA, position: [0, 0, 2] }, 1)
    const far = visibleWindow({ ...DEFAULT_CAMERA, position: [0, 0, 20] }, 1)
    expect(far.x.max - far.x.min).toBeGreaterThan(near.x.max - near.x.min)
  })

  it('is centred on the camera target, so panning moves the window', () => {
    const panned = { ...DEFAULT_CAMERA, target: [5, -4, 0] as [number, number, number] }
    const window = visibleWindow(panned, 1)
    expect((window.x.min + window.x.max) / 2).toBeCloseTo(5, 6)
    expect((window.y.min + window.y.max) / 2).toBeCloseTo(-4, 6)
  })

  it('stays finite for a camera at the horizon', () => {
    const horizon = { ...DEFAULT_CAMERA, position: [10, 0, 0] }
    const window = visibleWindow(horizon, 1)
    expect(Number.isFinite(window.x.min) && Number.isFinite(window.x.max)).toBe(true)
    expect(window.x.max - window.x.min).toBeLessThanOrEqual(2_000_000)
  })
})

describe('clampCameraToRange (fixed mode)', () => {
  it('holds the target inside the box', () => {
    const flown = { ...DEFAULT_CAMERA, target: [50, -50, 0] as [number, number, number] }
    const clamped = clampCameraToRange(flown, RANGE)
    expect(clamped.target[0]).toBeLessThanOrEqual(RANGE.x.max)
    expect(clamped.target[0]).toBeGreaterThanOrEqual(RANGE.x.min)
    expect(clamped.target[1]).toBeGreaterThanOrEqual(RANGE.y.min)
    expect(clamped.target[1]).toBeLessThanOrEqual(RANGE.y.max)
  })

  it('lets the camera sit outside the box to look in', () => {
    // Zooming out stops at the box wall: the distance is capped, not the eye's position.
    const pulled = zoom({ ...DEFAULT_CAMERA, position: [0, 0, 4] }, 5)
    const clamped = clampCameraToRange(pulled, RANGE)
    expect(cameraDistance(pulled)).toBeCloseTo(20, 6)
    expect(cameraDistance(clamped)).toBeLessThan(cameraDistance(pulled))
    expect(cameraDistance(clamped)).toBeGreaterThan(0)
  })

  it('is the identity for a camera whose view is already inside', () => {
    // A distance of 4 fits comfortably inside RANGE's 3-unit half-extents, so
    // clamping changes nothing at all.
    const inside = { ...DEFAULT_CAMERA, position: [2, -2, 2] as [number, number, number], target: [0, 0, 0] as [number, number, number] }
    const clamped = clampCameraToRange(inside, RANGE)
    expect(clamped.target).toEqual(inside.target)
    expect(cameraDistance(clamped)).toBeCloseTo(cameraDistance(inside), 6)
  })
})

describe('worldPerPixel', () => {
  it('derives the visible height from the frustum, not a fixed constant', () => {
    const expected =
      (2 * cameraDistance(DEFAULT_CAMERA) * Math.tan((DEFAULT_CAMERA.fov * Math.PI) / 360)) / 400
    expect(worldPerPixel(DEFAULT_CAMERA, 400)).toBeCloseTo(expected, 10)
  })

  it('shrinks with zoom, so one pixel of pan covers the same fraction of the view', () => {
    // The regression: pan used the declared range, so at half the distance the same
    // drag moved the target twice as far through the picture as the pointer went.
    const near = zoom(DEFAULT_CAMERA, 0.5)
    expect(worldPerPixel(near, 400)).toBeCloseTo(worldPerPixel(DEFAULT_CAMERA, 400) * 0.5, 8)
  })

  it('scales with viewport height, so the same drag is the same fraction of the canvas', () => {
    expect(worldPerPixel(DEFAULT_CAMERA, 800)).toBeCloseTo(worldPerPixel(DEFAULT_CAMERA, 400) / 2, 10)
  })
})

describe('wheelZoomFactor', () => {
  it('keeps one mouse notch at the earlier 12% step, in both directions', () => {
    expect(wheelZoomFactor(100)).toBeCloseTo(1.12, 10)
    expect(wheelZoomFactor(-100)).toBeCloseTo(1 / 1.12, 10)
  })

  it('accumulates to the same zoom however a gesture is split into events', () => {
    // A trackpad reports one notch as ten small pixel deltas. Applying a full step
    // to each was the lurch: 1.12^10 is 3.1x. Split events must multiply back to 1.12.
    const split = Array.from({ length: 10 }, () => wheelZoomFactor(10)).reduce((a, b) => a * b, 1)
    expect(split).toBeCloseTo(1.12, 10)
  })

  it('treats line and page deltas as the pixels they stand for', () => {
    expect(wheelZoomFactor(3, 1)).toBeCloseTo(wheelZoomFactor(48), 10)
    expect(wheelZoomFactor(1, 2, 900)).toBeCloseTo(wheelZoomFactor(400), 10)
  })

  it('caps a single event so a flung page-scroll cannot cross the whole range', () => {
    expect(wheelZoomFactor(5000)).toBeCloseTo(wheelZoomFactor(400), 10)
    expect(wheelZoomFactor(-5000)).toBeCloseTo(wheelZoomFactor(-400), 10)
  })
})

describe('orbitRadiansPerPixel', () => {
  it('turns the camera by the same angle for a drag across any large card', () => {
    // The rate is a fraction of the viewport: a full-width drag on a 400 px
    // card and on a 1200 px expanded card must orbit the same 216°.
    const small = orbitRadiansPerPixel(400) * 400
    const large = orbitRadiansPerPixel(1200) * 1200
    expect(small).toBeCloseTo(large, 10)
    expect(small).toBeCloseTo(Math.PI * 1.2, 10)
  })

  it('floors the rate so a very narrow card does not spin away', () => {
    expect(orbitRadiansPerPixel(120)).toBeCloseTo(orbitRadiansPerPixel(240), 10)
    expect(orbitRadiansPerPixel(120)).toBeGreaterThan(orbitRadiansPerPixel(600))
  })

  it('is gentler than the old fixed 0.01 rad/px on a normal card', () => {
    expect(orbitRadiansPerPixel(480)).toBeLessThan(0.01)
    expect(orbitRadiansPerPixel(480) * 100).toBeCloseTo((Math.PI * 1.2 * 100) / 480, 10)
  })
})


it('keeps top presets and rejects a tiny distance or nearly singular camera basis', () => {
  expect(cameraGeometryIssue([0,0,8],[0,0,0],[1,0,0])).toBeNull()
  expect(cameraGeometryIssue([0,0,8],[0,0,0],[1e-7,0,1])).toBe('up')
  expect(cameraGeometryIssue([0,0,1e-8],[0,0,0],[1,0,0])).toBe('distance')
  expect(cameraGeometryIssue([999999,0,999999],[999997,0,999998],[0,1,0])).toBeNull()
  expect([0,.999,1,120,120.01,NaN].map(cameraFovValid)).toEqual([false,false,true,true,false,false])
})

describe('actual projected frame fit for owner feedback',()=>{
 for(const projection of ['perspective','orthographic'] as const)for(const aspect of [.55,1,2.4]){
  it('contains a translated elongated range in '+projection+' at '+aspect,()=>{
   const range={x:{min:80,max:82},y:{min:15,max:19},z:{min:-12,max:45}}
   const fitted=fitToRange(range,{...DEFAULT_CAMERA,projection},aspect)
   const d=cameraDistance(fitted)
   const unit=(v:number[])=>v.map(x=>x/Math.hypot(...v))
   const cross=(a:number[],b:number[])=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
   const back=unit(fitted.position.map((v,i)=>v-fitted.target[i]))
   const right=unit(cross(back.map(x=>-x),fitted.up))
   const up=unit(cross(back,right))
   const dot=(a:number[],b:number[])=>a.reduce((acc,x,i)=>acc+x*b[i],0)
   for(const x of [80,82])for(const y of [15,19])for(const z of [-12,45]){
    const p=[x,y,z].map((n,i)=>n-fitted.target[i])
    const depth=d-dot(p,back)
    expect(depth).toBeGreaterThan(0)
    const half=(projection==='perspective'?depth:d)*Math.tan(fitted.fov*Math.PI/360)
    expect(Math.abs(dot(p,right))/(half*aspect)).toBeLessThan(.94)
    expect(Math.abs(dot(p,up))/half).toBeLessThan(.94)
   }
   const zoomed=zoom(fitted,.9)
   expect(zoomed.target).toEqual(fitted.target)
   expect(cameraDistance(zoomed)).toBeCloseTo(d*.9)
  })
 }
})
