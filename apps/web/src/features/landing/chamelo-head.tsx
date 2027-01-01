'use client';

import { Canvas, useFrame, useLoader, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { AnimationClip, AnimationMixer, MathUtils, TextureLoader } from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

type Props = {
  target: RefObject<{ x: number; y: number }>;
  active: boolean;
  onReady: (ready: boolean) => void;
};

export function useChameloRig(onReady: Props['onReady']) {
  const { scene, animations } = useLoader(GLTFLoader, '/models/chamelo.glb?v=3', loader => {
    // Embedded images are allowed by img-src. Avoid fetching blob URLs via connect-src.
    loader.register(parser => {
      parser.textureLoader = new TextureLoader(parser.options.manager);
      return { name: 'ChameloImageLoader' };
    });
  });
  const canvas = useThree(state => state.gl.domElement);

  useEffect(() => {
    const lost = () => onReady(false);
    const restored = () => onReady(true);
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', restored);
    onReady(true);
    return () => {
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restored);
    };
  }, [canvas, onReady]);

  return useMemo(() => {
    const model = clone(scene);
    const bone = (name: string) => {
      const node = model.getObjectByName(name);
      if (!node) throw new Error(`Missing Chamelo bone: ${name}`);
      return node;
    };
    const mixer = new AnimationMixer(model);
    const clip = AnimationClip.findByName(animations, 'Ethereum wink');
    if (!clip) throw new Error('Missing Ethereum wink animation');
    // Blender also exports static tracks. Only the lids should override the cursor rig.
    const lids = clip.tracks.filter(track => /^(Upper|Lower)Lid\.quaternion$/.test(track.name));
    mixer.clipAction(new AnimationClip(clip.name, clip.duration, lids)).play();
    return { model, mixer, head: bone('Head'), gaze: bone('Gaze'), ether: bone('Ether') };
  }, [scene, animations]);
}

function Character({ target, active, onReady }: Props) {
  const rig = useChameloRig(onReady);
  const time = useRef(0);
  const wink = useRef(2.2);
  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    if (active) time.current += dt;
    const t = time.current;
    const { x, y } = target.current;
    const ease = (a: number, b: number, speed: number) =>
      active ? MathUtils.damp(a, b, speed, dt) : 0;

    // Sample the authored lid movement at frames 38–49, varying the rest interval.
    const elapsed = t - wink.current;
    rig.mixer.setTime(active && elapsed >= 0 ? 37 / 30 + elapsed : 0);
    if (elapsed > 0.4) wink.current = t + 3.4 + Math.random() * 2.2;

    const turn = rig.head.rotation;
    const eyes = rig.gaze.rotation;
    turn.y = ease(turn.y, x * 0.26, 6);
    turn.x = ease(turn.x, y * 0.18 + Math.sin(t * 1.6) * 0.012, 6);
    turn.z = ease(turn.z, -x * 0.055, 4);
    rig.model.position.y = active ? Math.sin(t * 1.6) * 0.018 : 0;
    eyes.y = ease(eyes.y, x * 0.35 - turn.y * 0.6, 16);
    eyes.x = ease(eyes.x, y * 0.31 - turn.x * 0.55, 16);
    rig.ether.rotation.set(eyes.x * 0.35, eyes.y * 0.35, 0);
  });

  return <primitive object={rig.model} dispose={null} />;
}

export default function ChameloHead(props: Props) {
  return (
    <Canvas
      orthographic
      flat
      camera={{
        position: [0, 0, 9],
        left: -2.21, right: 2.21, top: 2.21, bottom: -2.21,
      }}
      dpr={[1, 2]}
      frameloop={props.active ? 'always' : 'demand'}
      gl={{ alpha: true, antialias: true }}
      fallback={null}
    >
      <Character {...props} />
    </Canvas>
  );
}
