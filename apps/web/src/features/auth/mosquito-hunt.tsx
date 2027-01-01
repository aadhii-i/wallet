'use client';

import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import {
  CatmullRomCurve3, CylinderGeometry, Group, MathUtils, Mesh, QuadraticBezierCurve3, Vector3,
} from 'three';
import { useChameloRig } from '../landing/chamelo-head';

type HuntProps = { running: boolean; onReady: (ready: boolean) => void };
const smooth = MathUtils.smoothstep;
const loop = 11;
const strike = 5.1;
const contact = strike + 0.17;
const release = contact + 0.065;
const swallow = release + 0.32;

// The form occupies the centre. Fly around its margins and finish in the
// open space next to the head, below the controls on a narrow display.
function layout(width: number, height: number) {
  const narrow = width <= 920;
  const side = (width - 420) / 2;
  const radius = narrow ? Math.min(92, width * 0.165) : Math.min(122, side * 0.32);
  const x = narrow ? width * .26 : Math.min(width * .15, side * .46);
  // Keep the jaw nestled in the foreground, even at the top of the pounce.
  const y = Math.max(49, radius * .82);
  const stopX = narrow ? width * .76 : Math.min(side - 35, x + radius * 2.7);
  const stopY = narrow ? 137 : y + radius * .48;
  // On phones there is no corridor above or beside the form. Keep the
  // chase below it, with a swoop down to the leaves and back up.
  const path = new CatmullRomCurve3(width < 580 ? [
    new Vector3(width + 38, 150),
    new Vector3(width * .79, 104),
    new Vector3(width * .63, 156),
    new Vector3(width * .44, 122),
    new Vector3(width * .22, 144),
    new Vector3(width * .09, 105),
    new Vector3(width * .38, 127),
    new Vector3(width * .6, 89),
    new Vector3(stopX, stopY),
  ] : [
    new Vector3(width + 38, height * .48),
    new Vector3(width - side * (narrow ? .52 : .4), height * .65),
    new Vector3(width - side * .63, height - 118),
    new Vector3(width * .68, height - 65),
    new Vector3(width * .48, height - 58),
    new Vector3(narrow ? side * .56 : x, height - 103),
    new Vector3(narrow ? side * .52 : x * .51, height * .56),
    new Vector3(narrow ? width * .38 : stopX * .87, stopY + 20),
    new Vector3(stopX, stopY),
  ]);
  return { x, y, radius, path, narrow, turnAt: width < 580 ? 2.98 : 3.58 };
}

const legs = [-1, 0, 1].map(i => new CatmullRomCurve3([
  new Vector3(0, 0, 0), new Vector3(i * 6, -5, 1),
  new Vector3(i * 10 + 3, -12, 1), new Vector3(i * 11 + 5, -11, 1),
]));
const beak = new CatmullRomCurve3([new Vector3(-9, 1), new Vector3(-15, -1), new Vector3(-24, -7)]);

function Mosquito() {
  const wings = useRef<Group>(null);
  const phase = useRef(0);
  useFrame((_, dt) => {
    phase.current += dt * 68;
    wings.current?.children.forEach((wing, i) => {
      wing.rotation.z = .96 + i * .64 + Math.sin(phase.current + i * .6) * .56;
    });
  });
  return (
    <>
      {legs.map((leg, i) => (
        <mesh key={i}>
          <tubeGeometry args={[leg, 10, .63, 5, false]} />
          <meshBasicMaterial color="#a5b1be" />
        </mesh>
      ))}
      <mesh position={[9, -1, 0]} rotation-z={-.2} scale={[10, 4, 4]}>
        <sphereGeometry args={[1, 20, 12]} />
        <meshStandardMaterial color="#90649a" />
      </mesh>
      {[7, 11, 15].map(x => (
        <mesh key={x} position={[x, .8 - x * .2, 0]} rotation-y={Math.PI / 2}>
          <torusGeometry args={[x === 15 ? 3.25 : 4, .65, 6, 20]} />
          <meshStandardMaterial color="#e2c8ed" />
        </mesh>
      ))}
      <group ref={wings}>
        {[0, 1].map(i => (
          <group key={i}>
            <mesh position={[10, 0, -1]} scale={[11, 4.1, 1]}>
              <sphereGeometry args={[1, 16, 10]} />
              <meshStandardMaterial color="#d1ebff" transparent opacity={.75} roughness={.22} />
            </mesh>
          </group>
        ))}
      </group>
      <mesh>
        <sphereGeometry args={[6, 20, 14]} />
        <meshStandardMaterial color="#504965" />
      </mesh>
      <mesh>
        <tubeGeometry args={[beak, 10, .95, 6]} />
        <meshBasicMaterial color="#c1b9db" />
      </mesh>
      <mesh position={[-7, 2, 1]}>
        <sphereGeometry args={[6.1, 20, 14]} />
        <meshStandardMaterial color="#eeeeff" />
      </mesh>
      <mesh position={[-9, 2, 6]}>
        <sphereGeometry args={[3.1, 14, 12]} />
        <meshBasicMaterial color="#19162c" />
      </mesh>
      <mesh position={[-10, 3, 9]}>
        <sphereGeometry args={[.95, 10, 8]} />
        <meshBasicMaterial color="white" />
      </mesh>
    </>
  );
}

const segments = 24;
const sides = 12;
const ring = Array.from({ length: sides + 1 }, (_, i) => {
  const angle = i * 2 * Math.PI / sides;
  return { sin: Math.sin(angle), cos: Math.cos(angle) };
});

// Bend a single tapered surface along the strike. Reuse the same vertices
// and normals throughout the motion, including the slower return.
function createTongue() {
  const center = new Vector3();
  const tangent = new Vector3();
  const side = new Vector3();
  const front = new Vector3();
  const normal = new Vector3();
  return (geometry: CylinderGeometry, curve: QuadraticBezierCurve3, reach: number, unit: number) => {
    const position = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    const { v0, v1, v2 } = curve;
    let vertex = 0;
    for (let i = 0; i <= segments; i++) {
      const u = i / segments;
      const t = u * reach;
      curve.getPoint(t, center);
      // The tangent joins the two points of the quadratic's linear subdivision.
      tangent.lerpVectors(v1, v2, t).sub(side.lerpVectors(v0, v1, t)).normalize();
      side.set(-tangent.y, tangent.x, 0).normalize();
      front.crossVectors(tangent, side);
      const thickness = unit * (.079 - .031 * u) * (1.12 - .2 * reach);
      for (const { sin, cos } of ring) {
        normal.copy(side).multiplyScalar(sin).addScaledVector(front, cos);
        normals.setXYZ(vertex, normal.x, normal.y, normal.z);
        normal.multiplyScalar(thickness).add(center);
        position.setXYZ(vertex++, normal.x, normal.y, normal.z);
      }
    }
    position.needsUpdate = normals.needsUpdate = true;
  };
}

function Chase({ onReady }: Pick<HuntProps, 'onReady'>) {
  const size = useThree(state => state.size);
  const stage = useMemo(() => layout(size.width, size.height), [size.width, size.height]);
  const rig = useChameloRig(onReady);
  const fly = useRef<Group>(null);
  const tongue = useRef<Mesh<CylinderGeometry>>(null);
  const tip = useRef<Mesh>(null);
  const mouth = useRef<Mesh>(null);
  const elapsed = useRef(0);
  const curve = useMemo(() => new QuadraticBezierCurve3(), []);
  const bendTongue = useMemo(createTongue, []);

  useFrame((_, dt) => {
    const bug = fly.current;
    const strand = tongue.current;
    const lips = mouth.current;
    const pad = tip.current;
    if (!bug || !strand || !lips || !pad) return;
    elapsed.current = (elapsed.current + Math.min(.05, dt)) % loop;
    const t = elapsed.current;
    const { x, y, radius, path, narrow } = stage;
    const unit = radius / 1.67;
    const peek = smooth(t, .35, 1.2) - smooth(t, 3.53, 4);
    const pop = smooth(t, 4.03, 4.46) - smooth(t, 8.7, 9.85);
    const settle = smooth(t, 4.4, 4.7) - smooth(t, 8.7, 9.85);
    // Draw back just before the flick, lean into it, then sink behind the leaves.
    const windup = smooth(t, strike - .26, strike) - smooth(t, strike, contact);
    const lunge = smooth(t, strike - .025, contact) - smooth(t, release, swallow + .15);
    const rest = smooth(t, swallow, swallow + .55) - smooth(t, 8.7, 9.85);
    const headX = x + radius * (.075 * lunge - .035 * windup);
    const headY = MathUtils.lerp(-radius, y, pop)
      + radius * (1.32 * peek + .045 * (pop - settle) - .05 * windup
        + .028 * lunge - .09 * rest + .016 * Math.sin(t * 3));
    const aim = path.getPoint(Math.min(1, t / 4.77), curve.v2);
    aim.y += Math.sin(t * 15) * 7 * (1 - smooth(t, 4.65, strike));
    aim.z = 200;
    const turn = smooth(t, stage.turnAt - .06, stage.turnAt + .06);
    const pull = smooth(t, release, swallow);
    const stretch = smooth(t, strike, contact) - pull;
    const squash = smooth(t, contact - .04, contact) - smooth(t, contact, release + .045);
    const opening = smooth(t, strike - .13, strike) - smooth(t, swallow, swallow + .095);
    const dx = Math.tanh((aim.x - headX) / radius);
    const dy = Math.tanh((aim.y - headY) / radius);
    const track = 1 - smooth(t, contact, swallow + .42);
    const nod = smooth(t, swallow, swallow + .14) - smooth(t, swallow + .14, swallow + .52);

    rig.model.scale.setScalar(unit);
    rig.model.position.set(headX, headY, 0);
    rig.head.rotation.set(-.18 * dy * track + .1 * nod, .26 * dx * track, .06 * dx * track + .035 * Math.sin(2 * t));
    rig.gaze.rotation.set(-.16 * dy * track, .21 * dx * track, 0);
    rig.ether.rotation.set(-.05 * dy * track, .06 * dx * track, 0);
    // A satisfied wink after the catch.
    rig.mixer.setTime(37 / 30 + Math.min(.42, Math.max(0, t - swallow - .48)));

    // Attach to the moving snout in model space. The tongue and insect share
    // one endpoint until the insect disappears into the mouth.
    const start = curve.v0.set(.025, -.605, 1.58).applyEuler(rig.head.rotation)
      .multiplyScalar(unit).add(rig.model.position);
    lips.position.copy(start);
    lips.scale.set(.215 * unit, .085 * unit * opening, .018 * unit);
    lips.rotation.z = rig.head.rotation.z;
    lips.visible = opening > 0;
    strand.visible = pad.visible = stretch > 0;
    if (strand.visible) {
      // A little extra slack on recoil keeps the return from looking reversed.
      const slack = Math.sin(Math.PI * pull);
      curve.v1.lerpVectors(start, aim, .5);
      curve.v1.x += radius * (.26 + .1 * slack);
      curve.v1.y -= radius * (.31 + .16 * slack);
      curve.v1.z += 24;
      const scale = unit * smooth(stretch, 0, .075);
      bendTongue(strand.geometry, curve, stretch, scale);
      curve.getPoint(stretch, pad.position);
      pad.rotation.z = Math.atan2(aim.y - start.y, aim.x - start.x);
      pad.scale.set(.13 * scale * (1 - .36 * squash), .082 * scale * (1 + .5 * squash), .09 * scale);
    }
    bug.visible = t < swallow;
    if (t < contact) bug.position.copy(aim);
    else bug.position.copy(pad.position);
    bug.position.z += 12;
    const bugSize = (narrow ? .73 : 1) * (1 - smooth(pull, .65, 1));
    bug.scale.set((1 - 2 * turn) * bugSize, bugSize, bugSize);
    bug.rotation.z = .14 * Math.sin(t * 8) + pull * 1.3;
  });

  return (
    <group position={[-size.width / 2, -size.height / 2, 0]}>
      <primitive object={rig.model} dispose={null} />
      <mesh ref={mouth}>
        <sphereGeometry args={[1, 32, 16]} />
        <meshBasicMaterial color="#441827" />
      </mesh>
      <mesh ref={tongue} frustumCulled={false}>
        <cylinderGeometry args={[1, 1, 1, sides, segments, true]} />
        <meshStandardMaterial color="#e76580" roughness={.32} />
      </mesh>
      <mesh ref={tip}>
        <sphereGeometry args={[1, 20, 12]} />
        <meshStandardMaterial color="#f97e92" roughness={.26} />
      </mesh>
      <group ref={fly}><Mosquito /></group>
    </group>
  );
}

export default function MosquitoHunt({ running, onReady }: HuntProps) {
  return (
    <Canvas
      orthographic
      flat
      dpr={[1, 1.5]}
      camera={{ position: [0, 0, 500], far: 1100 }}
      gl={{ alpha: true, antialias: true, powerPreference: 'low-power' }}
      frameloop={running ? 'always' : 'never'}
    >
      <ambientLight intensity={1.6} />
      <directionalLight position={[-2, 4, 5]} intensity={2.2} />
      <Chase onReady={onReady} />
    </Canvas>
  );
}
