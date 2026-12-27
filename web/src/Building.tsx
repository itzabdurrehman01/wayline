/** @jsxImportSource ./say */
// The hospital as a model you can turn. Each block is a department, and each light on it is someone waiting there now.
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import type { Department } from './api.ts'
import { calm } from './ui.tsx'

const FLOOR = 1.5
/** Which floor and corner a department stands on, from the words on its sign. */
function place(d: Department, taken: number[]) {
  const floor = /second/i.test(d.location) ? 2 : /first/i.test(d.location) ? 1 : 0
  const slot = taken[floor]++
  return { floor, x: [-2.1, 0.75, 3.1][slot % 3], width: slot % 3 === 0 ? 2.9 : slot % 3 === 1 ? 2.3 : 1.9 }
}

export default function Building({ departments, active, onActive, onFail }: { departments: Department[]; active: number | null; onActive: (id: number | null) => void; onFail: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const latest = useRef({ departments, active, onActive }); latest.current = { departments, active, onActive }
  const redraw = useRef(() => {})
  useEffect(() => { redraw.current() }, [departments, active])
  useEffect(() => {
    const el = box.current!, still = calm()
    let renderer: THREE.WebGLRenderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' }) } catch { return onFail() }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75))
    el.append(renderer.domElement)
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, 1, .1, 100), model = new THREE.Group()
    scene.add(model, new THREE.HemisphereLight('#d9fff3', '#06302a', 1.35))
    const sun = new THREE.DirectionalLight('#fff4d8', 1.9); sun.position.set(6, 10, 7); scene.add(sun)
    const rim = new THREE.DirectionalLight('#3fe0b5', 1.6); rim.position.set(-8, 4, -6); scene.add(rim)

    const made: { dispose(): void }[] = []
    const keep = <T extends { dispose(): void }>(x: T) => { made.push(x); return x }
    const solid = (w: number, h: number, d: number, material: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = model) => {
      const mesh = new THREE.Mesh(keep(new THREE.BoxGeometry(w, h, d)), material); mesh.position.set(x, y, z); parent.add(mesh); return mesh
    }
    const slab = keep(new THREE.MeshStandardMaterial({ color: '#e8f4ef', roughness: .6 })), wall = keep(new THREE.MeshStandardMaterial({ color: '#9fd8c6', transparent: true, opacity: .16, roughness: .1, metalness: .2, depthWrite: false }))
    const ground = keep(new THREE.MeshStandardMaterial({ color: '#0f4a3f', roughness: .95 })), pale = keep(new THREE.MeshStandardMaterial({ color: '#cfe6de', roughness: .7 })), leaf = keep(new THREE.MeshStandardMaterial({ color: '#2b9a6d', roughness: .9 }))
    solid(13, .18, 8.6, ground, 0, -.12, .4)
    for (let f = 0; f <= 3; f++) solid(8.6 - (f === 3 ? .3 : 0), .13, 4.1, slab, .3, f * FLOOR, 0)
    for (let f = 0; f < 3; f++) solid(8.3, FLOOR - .13, 3.8, wall, .3, f * FLOOR + FLOOR / 2, 0)
    for (const x of [-3.9, 4.5]) for (const z of [-1.9, 1.9]) solid(.16, 3 * FLOOR, .16, pale, x, 1.5 * FLOOR, z)
    // The stair tower, the porch and the crescent on the roof.
    solid(1.3, 3.9 * FLOOR, 2.1, pale, -4.7, 1.95 * FLOOR, -.4); solid(2.4, .12, 1.7, pale, .7, 1.02, 2.8); for (const x of [-.3, 1.7]) solid(.1, 1, .1, pale, x, .5, 3.5)
    const sign = new THREE.Mesh(keep(new THREE.TorusGeometry(.42, .1, 12, 40, Math.PI * 1.45)), keep(new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#3fe0b5', emissiveIntensity: .9 })))
    sign.position.set(-4.7, 3.9 * FLOOR + .7, -.4); sign.rotation.z = .9; model.add(sign)
    for (const [x, z, s] of [[-5.6, 3.2, 1], [-3.9, 3.7, .75], [5.6, 2.9, 1.1], [4.4, 3.9, .7], [5.8, -2.4, .9]]) { const tree = new THREE.Mesh(keep(new THREE.IcosahedronGeometry(.45 * s, 1)), leaf); tree.position.set(x, .75 * s, z); model.add(tree); solid(.09, .6 * s, .09, pale, x, .28 * s, z) }

    // The wards on top. Their beds stand for the floor, not for how many are free.
    const sheet = keep(new THREE.MeshStandardMaterial({ color: '#f4fbff', roughness: .8 })), blanket = keep(new THREE.MeshStandardMaterial({ color: '#7b6bd0', roughness: .8 }))
    for (let i = 0; i < 7; i++) for (const z of [-1, .95]) { const x = -3.1 + i * 1.12; solid(.62, .24, 1.15, sheet, x, 2 * FLOOR + .28, z); solid(.64, .1, .7, blanket, x, 2 * FLOOR + .42, z + .2) }
    // Departments, and a light for each person waiting.
    const rooms = new THREE.Group(); model.add(rooms)
    const lights = new THREE.InstancedMesh(keep(new THREE.SphereGeometry(.085, 12, 10)), keep(new THREE.MeshBasicMaterial({ color: '#ffd36b' })), 240); lights.frustumCulled = false; model.add(lights)
    const blocks = new Map<number, THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>>()
    const spot = new THREE.Matrix4()
    const layout = () => {
      const taken = [0, 0, 0]; let n = 0
      for (const d of latest.current.departments) {
        const p = place(d, taken), y = p.floor * FLOOR + .07
        let block = blocks.get(d.id)
        if (!block) {
          const colour = new THREE.Color(d.color)
          block = new THREE.Mesh(keep(new THREE.BoxGeometry(p.width, .72, 2.5)), keep(new THREE.MeshStandardMaterial({ color: colour, emissive: colour, emissiveIntensity: .35, roughness: .45, transparent: true, opacity: .93 })))
          block.position.set(p.x, y + .36, 0); block.userData.id = d.id; rooms.add(block); blocks.set(d.id, block)
        }
        const people = Math.min(40, d.queues.reduce((s, q) => s + q.waiting, 0)), across = Math.max(1, Math.floor(p.width / .26))
        for (let i = 0; i < people && n < 240; i++) lights.setMatrixAt(n++, spot.makeTranslation(p.x - p.width / 2 + .2 + (i % across) * ((p.width - .4) / Math.max(1, across - 1)), y + .83, 1.05 - Math.floor(i / across) * .3))
      }
      lights.count = n; lights.instanceMatrix.needsUpdate = true
      for (const [id, b] of blocks) b.material.emissiveIntensity = latest.current.active === id ? 1.25 : latest.current.active ? .12 : .35
    }

    let turn = -.5, tilt = .36, speed = 0, held = false, shown = false, inView = false, frame = 0, last = 0
    const draw = () => {
      const w = el.clientWidth, h = el.clientHeight
      if (!w || !h) return
      const far = 21.5 * Math.max(1, 1.2 / (w / h))
      model.rotation.y = turn; camera.position.set(0, 2.2 + Math.sin(tilt) * far, Math.cos(tilt) * far); camera.lookAt(0, 2, 0)
      renderer.render(scene, camera)
    }
    const step = (t: number) => {
      frame = 0
      if (!shown) return
      const dt = Math.min(50, t - last); last = t
      // It sways instead of spinning, so the front of the building is always in view.
      if (!held) { turn += speed; speed *= .94; if (!still) turn += (Math.sin(t / 6500) * .55 - .15 - turn) * dt * .00045 }
      draw()
      if (!still || held || Math.abs(speed) > .0005) frame = requestAnimationFrame(step)
    }
    const wake = () => { if (!frame && shown) { last = performance.now(); frame = requestAnimationFrame(step) } }
    const size = () => { renderer.setSize(el.clientWidth, el.clientHeight, false); camera.aspect = el.clientWidth / Math.max(1, el.clientHeight); camera.updateProjectionMatrix(); draw() }
    redraw.current = () => { layout(); wake(); if (!frame) draw() }
    layout(); size()

    const ray = new THREE.Raycaster(), at = new THREE.Vector2()
    const under = (e: PointerEvent) => { const r = el.getBoundingClientRect(); at.set((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2); ray.setFromCamera(at, camera); return (ray.intersectObjects(rooms.children)[0]?.object.userData.id as number | undefined) ?? null }
    let from = [0, 0]
    const down = (e: PointerEvent) => { held = true; from = [e.clientX, e.clientY]; el.setPointerCapture(e.pointerId); wake() }
    const move = (e: PointerEvent) => {
      if (held) { speed = (e.clientX - from[0]) * .006; turn += speed; tilt = Math.min(1.1, Math.max(.12, tilt + (e.clientY - from[1]) * .004)); from = [e.clientX, e.clientY] }
      else if (e.pointerType === 'mouse') { const id = under(e); if (id !== latest.current.active) latest.current.onActive(id) }
    }
    const up = (e: PointerEvent) => { if (held && e.pointerType !== 'mouse') latest.current.onActive(under(e)); held = false; wake() }
    const leave = () => { if (!held) latest.current.onActive(null) }
    el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('pointerleave', leave)
    const sized = new ResizeObserver(size), seen = new IntersectionObserver(([e]) => { inView = e.isIntersecting; shown = inView && !document.hidden; wake() })
    sized.observe(el); seen.observe(el)
    const hidden = () => { shown = inView && !document.hidden; wake() }
    document.addEventListener('visibilitychange', hidden)
    return () => {
      cancelAnimationFrame(frame); shown = false; sized.disconnect(); seen.disconnect(); document.removeEventListener('visibilitychange', hidden); redraw.current = () => {}
      el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); el.removeEventListener('pointerleave', leave)
      for (const m of made) m.dispose(); lights.dispose(); renderer.dispose(); renderer.domElement.remove()
    }
  }, [])
  return <div className="model" ref={box} role="img" aria-label="A model of the hospital. The list beside it says the same in words." />
}
