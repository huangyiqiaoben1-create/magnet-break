import '../styles.css';
import { Game } from './Game';

const bootFill = document.getElementById('boot-fill');
const bootStatus = document.getElementById('boot-status');
const bootScreen = document.getElementById('boot-screen');
const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
const uiRoot = document.getElementById('ui-root');

async function boot(): Promise<void> {
  if (!canvas || !uiRoot) throw new Error('Required DOM nodes are missing');
  const game = new Game(canvas, uiRoot);
  (window as unknown as { __magnetBreak?: Game }).__magnetBreak = game;

  // Audio can only start after a user gesture.
  const unlock = (): void => {
    try {
      game.unlockAudio();
    } catch (err) {
      console.warn('[MagnetBreak] audio unlock failed', err);
    }
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
    window.removeEventListener('touchstart', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
  window.addEventListener('touchstart', unlock);

  // block browser context menu / long-press gestures inside the game
  window.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('dragstart', (e) => e.preventDefault());

  await game.init(bootFill, bootStatus, bootScreen);

  if (game.isMobile) document.body.classList.add('is-mobile');
}

boot().catch((err) => {
  console.error('[MagnetBreak] boot failure', err);
  if (bootStatus) {
    bootStatus.textContent = `BOOT FAILED — ${err instanceof Error ? err.message : String(err)}`;
    bootStatus.style.color = '#ff5a6e';
  }
  if (bootScreen) bootScreen.classList.add('failed');
});
