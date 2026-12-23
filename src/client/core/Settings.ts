import type { Settings } from '../../shared/types';
import { saveSystem } from './SaveSystem';
import { DEFAULT_BINDINGS, defaultSettings, isMobileDevice, motionReduced } from './settingsDefaults';

export { DEFAULT_BINDINGS, defaultSettings, isMobileDevice, motionReduced };

export class SettingsStore {
  data: Settings;
  onChange: (() => void) | null = null;
  /** True when the most recent save could not be persisted (storage unavailable/full). */
  lastSaveFailed = false;

  constructor() {
    this.data = this.load();
  }

  load(): Settings {
    return saveSystem.readSettings();
  }

  /** Persist settings. Returns false when the write failed (previous save stays intact). */
  save(): boolean {
    const ok = saveSystem.writeSettings(this.data);
    this.lastSaveFailed = !ok;
    this.onChange?.();
    return ok;
  }

  reset(): void {
    this.data = defaultSettings();
    this.save();
  }
}
