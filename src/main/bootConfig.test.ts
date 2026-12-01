import { describe, expect, it } from 'vitest';
import { parseBootEnv } from './bootConfig';

describe('parseBootEnv', () => {
  it('bez proměnných je běžný provoz', () => {
    const b = parseBootEnv({});
    expect(b).toMatchObject({ snapshot: false, autostart: null, snapshotKeys: '', twin: null, drawer: null, snapshotDelayMs: 5000, lang: null });
  });

  it('snímkový režim ze všech proměnných', () => {
    const b = parseBootEnv({
      VIRIDIS_SNAPSHOT: 'x.png',
      VIRIDIS_AUTOSTART: 'sim:V6',
      VIRIDIS_SNAPSHOT_KEYS: 'DQ',
      VIRIDIS_SNAPSHOT_TWIN: 'plan',
      VIRIDIS_SNAPSHOT_DRAWER: 'mixer',
      VIRIDIS_SIM_DEPTH: '3.2',
      VIRIDIS_SNAPSHOT_DELAY: '1000',
      VIRIDIS_LANG: 'en',
    });
    expect(b).toMatchObject({
      snapshot: true,
      snapshotPath: 'x.png',
      autostart: { kind: 'V6' },
      snapshotKeys: 'dq',
      twin: 'plan',
      drawer: 'mixer',
      simDepthM: 3.2,
      snapshotDelayMs: 1000,
      lang: 'en',
    });
    expect(parseBootEnv({ VIRIDIS_LANG: 'de' }).lang).toBeNull();
    expect(parseBootEnv({}).review).toBeNull();
    expect(parseBootEnv({ VIRIDIS_REVIEW: 'latest' }).review).toEqual({ recordMs: 14000, open: true });
    expect(parseBootEnv({ VIRIDIS_REVIEW: 'home', VIRIDIS_REVIEW_RECORD_MS: '5000' }).review).toEqual({ recordMs: 5000, open: false });
    expect(parseBootEnv({ VIRIDIS_REVIEW: 'x' }).review).toBeNull();
    expect(parseBootEnv({ VIRIDIS_SNAPSHOT_CAMERA: '1' }).camera).toBe(true);
    expect(parseBootEnv({}).camera).toBe(false);
    expect(parseBootEnv({ VIRIDIS_SNAPSHOT_SIZE: '1280x720' }).snapshotSize).toEqual({ width: 1280, height: 720 });
    expect(parseBootEnv({ VIRIDIS_SNAPSHOT_SIZE: 'big' }).snapshotSize).toBeNull();
    expect(parseBootEnv({ VIRIDIS_AUTOSTART: 'home' }).autostart).toBe('home');
    expect(parseBootEnv({ VIRIDIS_AUTOSTART: 'bogus' }).autostart).toBeNull();
  });
});
