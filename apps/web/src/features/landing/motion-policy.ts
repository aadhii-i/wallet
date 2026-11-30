'use client';

import { useEffect, useState } from 'react';

export interface DeviceHints {
  reducedMotion: boolean;
  finePointer: boolean;
  wideScreen: boolean;
  saveData?: boolean;
  cores?: number;
  memory?: number;
  connection?: string;
}

/** Cheap CSS/DOM motion is independent of viewport width and GPU eligibility. */
export function allowsBasicMotion(hints: DeviceHints): boolean {
  return (
    !hints.reducedMotion &&
    !hints.saveData &&
    !['slow-2g', '2g'].includes(hints.connection ?? '')
  );
}

/** Conservative hints, not a claim to detect the OS battery-saver setting. */
export function allowsSceneMotion(hints: DeviceHints): boolean {
  return (
    allowsBasicMotion(hints) &&
    hints.finePointer &&
    !(hints.cores && hints.cores <= 4) &&
    !(hints.memory && hints.memory <= 4)
  );
}

/** Pinning needs a wide layout; a mouse-equipped compact desktop can show 3D. */
export function allowsEnhancedMotion(hints: DeviceHints): boolean {
  return allowsSceneMotion(hints) && hints.wideScreen;
}

/** SSR and the first client paint are always static; preferences are observed live. */
export function useLandingMotion() {
  const [enabled, setEnabled] = useState({
    animate: false,
    enhanced: false,
    scene: false,
  });
  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const pointer = matchMedia('(hover: hover) and (pointer: fine)');
    const width = matchMedia('(min-width: 900px)');
    const device = navigator as Navigator & {
      deviceMemory?: number;
      connection?: EventTarget & { saveData?: boolean; effectiveType?: string };
    };
    const update = () => {
      const hints: DeviceHints = {
        reducedMotion: reduced.matches,
        finePointer: pointer.matches,
        wideScreen: width.matches,
        saveData: device.connection?.saveData,
        connection: device.connection?.effectiveType,
        cores: device.hardwareConcurrency,
        memory: device.deviceMemory,
      };
      setEnabled({
        animate: allowsBasicMotion(hints),
        enhanced: allowsEnhancedMotion(hints),
        scene: allowsSceneMotion(hints),
      });
    };
    const queries = [reduced, pointer, width];
    queries.forEach((query) => query.addEventListener('change', update));
    device.connection?.addEventListener('change', update);
    update();
    return () => {
      queries.forEach((query) => query.removeEventListener('change', update));
      device.connection?.removeEventListener('change', update);
    };
  }, []);
  return enabled;
}
