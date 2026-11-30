import { describe, expect, it } from 'vitest';
import {
  allowsBasicMotion,
  allowsSceneMotion,
  allowsEnhancedMotion,
  type DeviceHints,
} from './motion-policy';

const desktop: DeviceHints = {
  reducedMotion: false,
  finePointer: true,
  wideScreen: true,
  cores: 8,
  memory: 8,
};

describe('optional landing motion eligibility', () => {
  it('keeps motion in compact views, distinguishes mouse/touch, and reserves pinning for wide layouts', () => {
    const compact = { ...desktop, wideScreen: false };
    expect(allowsBasicMotion(compact)).toBe(true);
    expect(allowsEnhancedMotion(compact)).toBe(false);
    expect(allowsSceneMotion(compact)).toBe(true);
    expect(allowsSceneMotion({ ...compact, finePointer: false })).toBe(false);
    expect(
      allowsBasicMotion({
        ...compact,
        finePointer: false,
        memory: 2,
        cores: 2,
      }),
    ).toBe(true);
  });
  it.each<Partial<DeviceHints>>([
    { reducedMotion: true },
    { saveData: true },
    { connection: '2g' },
    { connection: 'slow-2g' },
  ])(
    'keeps lightweight motion off for an explicit limiting preference: %j',
    (limit) => {
      expect(allowsBasicMotion({ ...desktop, ...limit })).toBe(false);
    },
  );
  it('allows a capable desktop while tolerating unavailable optional hints', () => {
    expect(allowsEnhancedMotion(desktop)).toBe(true);
    expect(
      allowsEnhancedMotion({
        reducedMotion: false,
        finePointer: true,
        wideScreen: true,
      }),
    ).toBe(true);
  });
  it.each<Partial<DeviceHints>>([
    { reducedMotion: true },
    { finePointer: false },
    { wideScreen: false },
    { saveData: true },
    { cores: 4 },
    { memory: 4 },
    { connection: '2g' },
    { connection: 'slow-2g' },
  ])(
    'keeps the static fallback when a limiting preference/hint is present: %j',
    (limit) => {
      expect(allowsEnhancedMotion({ ...desktop, ...limit })).toBe(false);
    },
  );
});
