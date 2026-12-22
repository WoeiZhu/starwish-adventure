import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { SPRING } from '../data/world'
import { storyReached } from '../game/progress'
import { combat } from '../game/combat/state'
import { runtime } from '../game/runtime'
import { buildSpring, moonShard, waterRadius } from './springModel'

// 水面維持在鎖定圈與預警之下，水紋只改著色，不改角色高度或碰撞。
const surfaceVertex = `
  varying vec2 pool;
  #include <fog_pars_vertex>
  void main() {
    pool = vec2(position.x,-position.y);
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`
const surfaceFragment = `
  varying vec2 pool;
  uniform float time, clarity, battle, radius;
  uniform vec3 footprints[3];
  #include <fog_pars_fragment>
  float spark(vec2 p) {
    vec2 cell = floor(p);
    float id = fract(dot(cell,vec2(.618,.381)) + .071*cell.x*cell.y);
    vec2 q = abs(fract(p)-.25-.49*fract(id*vec2(8.41,17.2)));
    float blink = smoothstep(.66,1.,sin(id*71.+time*1.9));
    return blink*(1.-smoothstep(.03,.138,min(q.x,q.y)*3.+max(q.x,q.y)));
  }
  void main(){
    float t = time;
    vec2 p = pool;
    float r = length(p);
    float w = sin(3.1*p.x + 1.9*p.y + t) + sin(4.9*p.y - .84*t) + sin(4.7*p.x-3.2*p.y + .72*t);
    vec2 uv = p + .088*vec2(w,sin(w + t*.74));
    float cells = sin(uv.x*4.2 + t*.51)+cos(uv.y*4.7 - t*.68)+sin((uv.x-uv.y)*3.5+t*.48);
    float glint = smoothstep(1.72,2.18,cells) * (1.-smoothstep(2.18,2.65,cells));
    float edge = smoothstep(.65,radius,r+.07*w);
    vec3 murk = mix(vec3(.033,.028,.108),vec3(.215,.134,.38),edge);
    vec3 clean = mix(vec3(.008,.112,.35),vec3(.047,.76,.69),edge);
    vec3 c = mix(murk,clean,clarity);
    c *= 1.+.075*w;
    c += mix(vec3(.125,.05,.14),vec3(.12,.36,.39),clarity)*glint;
    float foam = smoothstep(radius-.26,radius-.02,r+.062*w);
    c += mix(vec3(.25,.21,.36),vec3(.6,.95,.8),clarity)*foam;
    // 被水波切開的月影與點狀星光，保留中心給任務標誌。
    vec2 m = p-vec2(0.,-2.12);
    m.x += .055*sin(p.y*25.+t*1.86)+.037*w;
    m.y += .02*w;
    float disc = 1.-smoothstep(.808,.872,length(m));
    float cut = smoothstep(.717,.784,length(m-vec2(.27,-.21)));
    float glow = .2/(.38+dot(m,m));
    float glitter = spark(uv*1.84) + .7*spark(p*.91);
    c += clarity*(vec3(.9,.99,.85)*disc*cut+vec3(.28,.63,.82)*glow);
    c += glitter*mix(vec3(.64,.32,.88),vec3(.93,1.,.98),clarity);
    for(int i=0;i<3;i++) {
      vec3 wake = footprints[i];
      float age = t-wake.z;
      float d = length(p-wake.xy);
      float wave = 1.-smoothstep(.012,.058,abs(d-age*1.42));
      c += vec3(.44,.73,.84)*wave*(1.-smoothstep(.0,.86,age));
    }
    c = mix(c,vec3(.034,.085,.165)+.09*edge+.012*w,battle*.91);
    gl_FragColor=vec4(c,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`

export function Spring() {
  const model = useMemo(buildSpring, [])
  const flowers = useRef<THREE.Mesh>(null!)
  const shore = useRef<THREE.Mesh>(null!)
  const wake = useRef({ next: 0, last: -1 })
  useLayoutEffect(() => {
    flowers.current.updateMorphTargets()
  }, [model])
  useEffect(() => () => {
    model.flowers.dispose()
    model.shore.dispose()
  }, [model])
  const water = useRef<THREE.ShaderMaterial>(null!)
  const initial = useMemo(() => ({
    ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    time: { value: 0 }, radius: { value: waterRadius },
    clarity: { value: storyReached('c2_done') ? 1 : 0 }, battle: { value: 0 },
    footprints: { value: Array.from({length:3}, () => new THREE.Vector3(0,0,-2)) },
  }), [])
  useFrame(({clock},dt) => {
    const t = clock.elapsedTime
    const uniforms = water.current.uniforms
    const guard = combat.units.some(u => u.alive && (u.tag === 'boss2' || (u.area === 'ab_spring' && u.targetId !== null)))
    uniforms.time.value = t
    const clear = uniforms.clarity.value = THREE.MathUtils.damp(uniforms.clarity.value,storyReached('c2_done')?1:0,3.4,dt)
    const quiet = uniforms.battle.value = THREE.MathUtils.damp(uniforms.battle.value,guard?1:0,12,dt)
    // 戰鬥時降低石緣和蓮花，避免截斷紅色預警與鎖定環。
    shore.current.scale.y = 1 - quiet*0.76
    flowers.current.scale.y = 1 - quiet*0.95
    flowers.current.visible = quiet < 0.98
    flowers.current.morphTargetInfluences![0] = clear
    const player = runtime.player
    const x = player.x - SPRING.x, z = player.z - SPRING.z
    if (player.speed>0.3 && x*x+z*z<waterRadius**2 && t-wake.current.last>0.26) {
      uniforms.footprints.value[wake.current.next].set(x,z,t)
      wake.current.next = (wake.current.next+1)%3
      wake.current.last = t
    }
  })
  return <group position={[SPRING.x,0,SPRING.z]}>
    <mesh name="spring-water" rotation-x={-Math.PI/2} position-y={0.042}>
      <circleGeometry args={[waterRadius,96]} />
      <shaderMaterial ref={water} vertexShader={surfaceVertex} fragmentShader={surfaceFragment} uniforms={initial} fog />
    </mesh>
    <mesh ref={shore} name="spring-shore" geometry={model.shore} receiveShadow>
      <meshLambertMaterial vertexColors side={THREE.DoubleSide}/>
    </mesh>
    <mesh ref={flowers} name="spring-flowers" geometry={model.flowers}>
      <meshLambertMaterial vertexColors side={THREE.DoubleSide}/>
    </mesh>
  </group>
}

export function SpringShard() {
  const geometry = useMemo(moonShard, [])
  useEffect(() => () => geometry.dispose(), [geometry])
  const ref = useRef<THREE.Mesh>(null!)
  useFrame(({clock,camera})=>{
    ref.current.position.y = 1.14 + Math.sin(clock.elapsedTime*1.65)*0.082
    ref.current.quaternion.copy(camera.quaternion)
    ref.current.rotateZ(Math.sin(clock.elapsedTime*1.2)*0.13)
  })
  return <mesh name="spring-shard" ref={ref} geometry={geometry}>
    <meshBasicMaterial vertexColors side={THREE.DoubleSide}/>
  </mesh>
}
