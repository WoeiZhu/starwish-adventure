import { useContext, useRef, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { MOON_CAVE, CAVE_WALLS, mulberry32 } from '../data/terrain'
import { SightCtx } from './Chunks'
import { buildMoonCave } from './moonCaveModel'

let cached: ReturnType<typeof buildMoonCave> | undefined
const ray = new THREE.Ray()
const hit = new THREE.Vector3()
const {x,z} = MOON_CAVE

function blocks(box:THREE.Box3, line:THREE.Line3) {
  if (box.containsPoint(line.start)) return true
  ray.origin.copy(line.start)
  line.delta(ray.direction).normalize()
  return !!ray.intersectBox(box,hit) && line.start.distanceToSquared(hit) <= line.distanceSq()
}

function RockFace({geo,wall}:{geo:THREE.BufferGeometry;wall?:typeof CAVE_WALLS[number]}) {
  const sight=useContext(SightCtx)
  const ref=useRef<THREE.MeshLambertMaterial>(null!)
  const bounds=useMemo(()=>wall
    ? new THREE.Box3(new THREE.Vector3(x+wall.left-0.35,0,z+wall.back-0.4),new THREE.Vector3(x+wall.right+0.35,5.2,z+wall.front+0.44))
    : new THREE.Box3(new THREE.Vector3(x-4.9,2.46,z-4.4),new THREE.Vector3(x+4.9,5.8,z+4.15)),[wall])
  useFrame((_,dt)=>{
    const p=sight.player.end
    const inside=!wall && Math.abs(p.x-x)<2.78 && p.z-z<3.12 && p.z-z> -2.6
    const hide=inside || blocks(bounds,sight.player) || (sight.locked && blocks(bounds,sight.enemy))
    const m=ref.current
    const target=hide?0:1
    if(m.opacity===target)return
    m.opacity=THREE.MathUtils.damp(m.opacity,target,hide?20:10,dt)
    if(Math.abs(m.opacity-target)<0.006)m.opacity=target
    m.visible=m.opacity>0
    if(m.transparent !== (m.opacity<1)){
      m.transparent=m.opacity<1
      m.depthWrite=!m.transparent
      m.needsUpdate=true
    }
  })
  return <mesh name={'moon-cave-'+(wall?.id??'roof')} geometry={geo}>
    <meshLambertMaterial ref={ref} vertexColors side={THREE.DoubleSide} forceSinglePass />
  </mesh>
}

// 晶簇附近的光塵共用一次繪製。位置固定取樣，沿局部 Y 軸緩緩飄動。
function CrystalDust() {
  const points = useRef<THREE.Points>(null!)
  const base = useMemo(() => {
    const rnd = mulberry32(210)
    return Array.from({ length: 42 }, (_, i) => {
      const outside = i % 3 === 0
      const x = (i % 2 ? 1 : -1) * ((outside ? 2.4 : 0.8) + rnd() * 1.25)
      return [x, 0.4 + rnd() * 1.86, outside ? 3.6 + rnd() : rnd() * 3 - 1.5]
    })
  }, [])
  const positions = useMemo(() => new Float32Array(base.flat()), [base])
  useFrame(({ clock }) => {
    const attr = points.current.geometry.attributes.position
    const t = clock.elapsedTime
    for (let i = 0; i < base.length; i++) {
      const [x,y,z] = base[i]
      const phase = 19.4*i + t*(0.48 + i%5*0.13)
      attr.setXYZ(i, x + 0.12*Math.sin(phase), y + 0.26*Math.sin(phase*1.3), z)
    }
    attr.needsUpdate = true
  })
  return <points ref={points}>
    <bufferGeometry>
      <bufferAttribute attach="attributes-position" args={[positions,3]} />
    </bufferGeometry>
    <pointsMaterial color="#96f9ff" size={0.039} transparent opacity={0.8} blending={THREE.AdditiveBlending} depthWrite={false} />
  </points>
}

export function MoonCave(){
  const model=cached??=buildMoonCave()
  return <group position={[x,0,z]}>
    <mesh name="moon-cave-floor" geometry={model.floor} receiveShadow>
      <meshLambertMaterial vertexColors side={THREE.DoubleSide} />
    </mesh>
    {CAVE_WALLS.map((w,i)=><RockFace key={w.id} geo={model.walls[i]} wall={w}/>)}
    <RockFace geo={model.roof}/>
    <CrystalDust />
  </group>
}
