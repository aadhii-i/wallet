'use client';

import { Suspense, useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Billboard, RoundedBox } from '@react-three/drei';
import { CanvasTexture, Group, MathUtils } from 'three';

// TODO(model): no chameleon .glb exists in public. When an approved, local model
// is added, load it with useGLTF('/models/chameleon.glb', false, false) inside
// Suspense. Audit model textures and avoid remote decoder/CDN requests.
const badges = [
  { symbol: 'Ξ', colour: '#aaa3c6' },
  { symbol: '₿', colour: '#c8b387' },
  { symbol: 'ℏ', colour: '#adc9ba' },
  { symbol: 'B', colour: '#99aec9' },
  { symbol: 'A', colour: '#a3b9c6' },
  { symbol: 'P', colour: '#b4a2ca' },
];

/** Small local vector marks avoid remote image/font requests inside WebGL. */
function drawChainMark(
  context: CanvasRenderingContext2D,
  symbol: string,
  colour: string,
) {
  const hex = (cx: number, cy: number, radius: number) => {
    context.beginPath();
    for (let index = 0; index < 6; index++) {
      const angle = (Math.PI / 3) * index + Math.PI / 6;
      const x = cx + Math.cos(angle) * radius;
      const y = cy + Math.sin(angle) * radius;
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
    context.closePath();
  };
  context.fillStyle = colour;
  context.strokeStyle = colour;
  context.lineWidth = 5;
  if (symbol === 'Ξ') {
    context.beginPath();
    context.moveTo(64, 24);
    context.lineTo(40, 65);
    context.lineTo(64, 78);
    context.lineTo(88, 65);
    context.closePath();
    context.fill();
    context.beginPath();
    context.moveTo(40, 72);
    context.lineTo(64, 102);
    context.lineTo(88, 72);
    context.lineTo(64, 85);
    context.closePath();
    context.fill();
  } else if (symbol === 'B') {
    context.beginPath();
    context.arc(64, 64, 29, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = '#152225';
    context.lineWidth = 6;
    context.beginPath();
    context.moveTo(38, 64);
    context.lineTo(93, 64);
    context.stroke();
  } else if (symbol === 'A') {
    hex(64, 64, 33);
    context.stroke();
    context.save();
    context.clip();
    context.lineWidth = 10;
    context.beginPath();
    context.moveTo(38, 91);
    context.lineTo(65, 39);
    context.moveTo(58, 98);
    context.lineTo(79, 56);
    context.moveTo(79, 98);
    context.lineTo(93, 74);
    context.stroke();
    context.restore();
  } else if (symbol === 'P') {
    hex(48, 68, 19);
    context.stroke();
    hex(80, 52, 19);
    context.stroke();
    context.beginPath();
    context.moveTo(49, 65);
    context.lineTo(79, 55);
    context.stroke();
  } else {
    context.font = 'bold 57px system-ui';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(symbol, 64, 68);
  }
}

function useBadgeTextures() {
  const textures = useMemo(
    () =>
      badges.map(({ symbol, colour }) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 128;
        const context = canvas.getContext('2d');
        if (context) {
          context.fillStyle = '#152225';
          context.beginPath();
          context.arc(64, 64, 60, 0, Math.PI * 2);
          context.fill();
          context.strokeStyle = colour;
          context.lineWidth = 3;
          context.stroke();
          drawChainMark(context, symbol, colour);
        }
        return new CanvasTexture(canvas);
      }),
    [],
  );
  useEffect(
    () => () => textures.forEach((texture) => texture.dispose()),
    [textures],
  );
  return textures;
}

function OrbitingShield() {
  const group = useRef<Group>(null);
  const orbit = useRef<Group>(null);
  const clock = useRef(0);
  const textures = useBadgeTextures();
  useFrame(({ pointer }, delta) => {
    const step = Math.min(delta, 0.04);
    clock.current += step;
    if (group.current) {
      group.current.rotation.x = MathUtils.damp(
        group.current.rotation.x,
        -pointer.y * 0.14,
        5,
        step,
      );
      group.current.rotation.y = MathUtils.damp(
        group.current.rotation.y,
        pointer.x * 0.2 + Math.sin(clock.current * 0.25) * 0.06,
        5,
        step,
      );
      group.current.position.y = Math.sin(clock.current * 0.6) * 0.055;
    }
    if (orbit.current) orbit.current.rotation.z = clock.current * 0.045;
  });
  return (
    <group ref={group}>
      <mesh>
        <sphereGeometry args={[0.65, 32, 24]} />
        <meshStandardMaterial
          color="#a8cdb8"
          emissive="#487d64"
          emissiveIntensity={0.45}
          metalness={0.35}
          roughness={0.25}
        />
      </mesh>
      <mesh rotation={[0.25, 0.4, 0]}>
        <torusGeometry args={[0.88, 0.009, 8, 80]} />
        <meshBasicMaterial color="#a9c6b5" transparent opacity={0.5} />
      </mesh>
      <RoundedBox
        args={[0.61, 0.69, 0.12]}
        radius={0.12}
        smoothness={3}
        position={[0, 0, 0.58]}
        rotation={[0, 0, -0.08]}
      >
        <meshStandardMaterial
          color="#1b3430"
          metalness={0.45}
          roughness={0.3}
        />
      </RoundedBox>
      <mesh position={[0, 0.03, 0.67]} rotation={[0, 0, -0.08]}>
        <torusGeometry args={[0.13, 0.024, 8, 24]} />
        <meshStandardMaterial
          color="#c9dfce"
          emissive="#577d68"
          emissiveIntensity={0.35}
        />
      </mesh>
      <mesh position={[0, -0.12, 0.67]}>
        <boxGeometry args={[0.045, 0.12, 0.025]} />
        <meshStandardMaterial color="#c9dfce" />
      </mesh>
      <group ref={orbit}>
        {textures.map((texture, index) => {
          const angle = (index / textures.length) * Math.PI * 2;
          return (
            <Billboard
              key={index}
              position={[
                Math.cos(angle) * 1.23,
                Math.sin(angle) * 0.94,
                Math.sin(angle) * 0.2,
              ]}
            >
              <mesh>
                <circleGeometry args={[0.2, 32]} />
                <meshBasicMaterial map={texture} transparent />
              </mesh>
            </Billboard>
          );
        })}
      </group>
    </group>
  );
}

export default function OrbitalScene({
  active,
  onFailure,
  onReady,
}: {
  active: boolean;
  onFailure: () => void;
  onReady: () => void;
}) {
  const removeLossListener = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => removeLossListener.current?.(), []);
  return (
    <Canvas
      dpr={[1, 2]}
      frameloop={active ? 'always' : 'never'}
      camera={{ position: [0, 0, 4.3], fov: 43 }}
      gl={{
        alpha: true,
        antialias: true,
        powerPreference: 'low-power',
        failIfMajorPerformanceCaveat: true,
      }}
      fallback={null}
      onCreated={({ gl }) => {
        const lost = (event: Event) => {
          event.preventDefault();
          onFailure();
        };
        gl.domElement.addEventListener('webglcontextlost', lost);
        removeLossListener.current = () =>
          gl.domElement.removeEventListener('webglcontextlost', lost);
        onReady();
      }}
    >
      <ambientLight intensity={1.1} />
      <directionalLight position={[3, 4, 5]} intensity={2.4} color="#cbe4d3" />
      <pointLight position={[-3, -1, 3]} intensity={7} color="#b2a4ce" />
      <Suspense fallback={null}>
        <OrbitingShield />
      </Suspense>
    </Canvas>
  );
}
