// STAGE CREATOR workflow-overhaul smoke test — exercises modal G/R/S,
// numpad views, ortho, selection ops, outliner, array/align/distribute,
// snap settings, F3 palette and gizmos against the live editor.
// Usage: node scripts/editor-ux-test.mjs   (requires `npm run build` first)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
mkdirSync(path.join(ROOT, 'test-output'), { recursive: true });
const PORT = 4199;
const URL = `http://localhost:${PORT}/`;
const BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];
const exe = BROWSERS.find((p) => existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--port', String(PORT), '--strictPort'], {
  cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
});
let ready = false;
server.stdout.on('data', (d) => { if (String(d).includes(String(PORT))) ready = true; });
for (let i = 0; i < 80 && !ready; i++) await sleep(250);
await sleep(500);

const browser = await puppeteer.launch({
  executablePath: exe,
  headless: 'new',
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--mute-audio', '--no-sandbox', '--window-size=1600,900'],
  defaultViewport: { width: 1600, height: 900 },
});
const page = await browser.newPage();

await page.evaluateOnNewDocument(() => { try { if (!localStorage.getItem('mb_settings_v1')) localStorage.setItem('mb_settings_v1', JSON.stringify({ __v: 2, language: 'en' })); } catch {} });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};

await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__magnetBreak && window.__magnetBreak.mode === 'menu', { timeout: 30000 });
await sleep(800);
await page.evaluate(() => window.__magnetBreak.onStageCreator());
await sleep(2000);

// seed two pillars directly into the stage
await page.evaluate(() => {
  const ed = window.__magnetBreak.stageEditor;
  const mk = (id, x, z) => ({ id, prefab: 'pillar', pos: [x, 0, z], rotY: 0, scale: [1, 1, 1] });
  ed.state.stage.placements.push(mk('t1', 0, 0), mk('t2', 4, 0), mk('t3', 8, 0));
  ed.state.selected = new Set(['t1']);
  ed.refreshAll();
});
await sleep(300);

const ed = () => page.evaluate((fn) => {
  const e = window.__magnetBreak.stageEditor;
  return eval(`(${fn})(e)`);
}, undefined).catch(() => null);

// helper: run JS in page with `ed` bound
const run = (src) => page.evaluate((s) => {
  const ed = window.__magnetBreak.stageEditor;
  return eval(s);
}, src);

// ---------- TEST: DOM scaffolding ----------
const dom = await run(`({
  snapbar: !!document.querySelector('.se-snapbar .se-btn, .se-snapbar button'),
  outliner: document.querySelectorAll('.se-out-list > div').length,
  viewgizmo: !!document.querySelector('.se-viewgizmo svg'),
  editBtn: !!document.querySelector('.se-edit'),
  modalEl: !!document.querySelector('.se-modal'),
  gizmo: !!ed.translateGizmo,
})`);
check('snap bar rendered', dom.snapbar);
check('outliner lists 3 objects', dom.outliner === 3, `got ${dom.outliner}`);
check('view gizmo svg present', dom.viewgizmo);
check('EDIT button present', dom.editBtn);
check('modal readout element present', dom.modalEl);

// ---------- TEST: modal MOVE (G) ----------
await run(`ed.startModal('move')`);
await sleep(100);
const modalOn = await run(`!!ed.modal`);
check('startModal activates', modalOn);
// move mouse across canvas → drag right
const rect = await page.evaluate(() => {
  const r = window.__magnetBreak.stageEditor.canvas.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
});
await page.mouse.move(rect.x, rect.y);
await sleep(150);
await page.mouse.move(rect.x + 120, rect.y, { steps: 8 });
await sleep(200);
const moved = await run(`ed.state.stage.placements.find(p=>p.id==='t1').pos`);
check('modal move changes position', Math.abs(moved[0]) > 0.3 || Math.abs(moved[2]) > 0.3, JSON.stringify(moved));
await page.mouse.down(); await page.mouse.up();
await sleep(200);
const afterConfirm = await run(`({modal: !!ed.modal, undo: ed.state.undo.length, pos: ed.state.stage.placements.find(p=>p.id==='t1').pos})`);
check('LMB confirms modal (closed)', !afterConfirm.modal);
check('undo entry pushed on confirm', afterConfirm.undo >= 1, `undo=${afterConfirm.undo}`);

// ---------- TEST: modal MOVE numeric + axis ----------
await run(`ed.state.selected = new Set(['t1']); ed.refreshSelection(); ed.startModal('move')`);
await page.keyboard.press('x');
await page.keyboard.type('2.5');
await sleep(150);
const numRes = await run(`ed.state.stage.placements.find(p=>p.id==='t1').pos`);
check('numeric X move applied (~+2.5)', numRes[0] > 2.0, JSON.stringify(numRes));
await page.keyboard.press('Enter');
await sleep(150);
check('Enter confirms modal', await run(`!ed.modal`));

// ---------- TEST: modal MOVE cancel (Esc) ----------
const beforeCancel = await run(`ed.state.stage.placements.find(p=>p.id==='t1').pos.slice()`);
await run(`ed.startModal('move')`);
await page.mouse.move(rect.x, rect.y); await sleep(100);
await page.mouse.move(rect.x - 150, rect.y + 60, { steps: 6 });
await sleep(150);
await page.keyboard.press('Escape');
await sleep(200);
const afterCancel = await run(`ed.state.stage.placements.find(p=>p.id==='t1').pos.slice()`);
check('Esc cancels modal (pos restored)', JSON.stringify(beforeCancel) === JSON.stringify(afterCancel), `${beforeCancel} vs ${afterCancel}`);

// ---------- TEST: modal ROTATE (R) ----------
await run(`ed.startModal('rotate')`);
await page.mouse.move(rect.x, rect.y); await sleep(100);
await page.mouse.move(rect.x + 100, rect.y, { steps: 6 });
await sleep(150);
const rotRes = await run(`ed.state.stage.placements.find(p=>p.id==='t1').rotY`);
check('modal rotate changes rotY', Math.abs(rotRes) > 0.1, `rotY=${rotRes}`);
await page.keyboard.press('Enter');
await sleep(150);

// ---------- TEST: modal SCALE (S) ----------
await run(`ed.startModal('scale')`);
await page.mouse.move(rect.x, rect.y + 200); await sleep(100);
await page.mouse.move(rect.x, rect.y - 60, { steps: 6 });
await sleep(150);
const sclRes = await run(`ed.state.stage.placements.find(p=>p.id==='t1').scale`);
check('modal scale changes scale', Math.abs(sclRes[0] - 1) > 0.05, JSON.stringify(sclRes));
await page.keyboard.press('Escape'); // cancel to keep scale predictable
await sleep(150);

// ---------- TEST: numpad views + ortho ----------
await page.evaluate(() => {
  const ed = window.__magnetBreak.stageEditor;
  ed.canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'Numpad7', key: '7', bubbles: true }));
});
// numpad listener is on window — dispatch on window instead
await page.evaluate(() => {
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Numpad7', key: '7', bubbles: true }));
});
await sleep(150);
const topView = await run(`ed.camPitch`);
check('Numpad7 → top view (pitch≈1.45)', Math.abs(topView - 1.45) < 0.01, `pitch=${topView}`);
await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Numpad5', key: '5', bubbles: true })));
await sleep(150);
check('Numpad5 → ortho on', await run(`ed.ortho === true`));
await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Numpad5', key: '5', bubbles: true })));
await sleep(150);
check('Numpad5 → ortho off', await run(`ed.ortho === false`));
await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Numpad1', key: '1', bubbles: true })));
await sleep(100);
check('Numpad1 → front view (yaw≈0)', Math.abs(await run(`ed.camYaw`)) < 0.01);

// ---------- TEST: selection ops ----------
await page.keyboard.press('a');
await sleep(150);
check('A selects all 3', await run(`ed.state.selected.size === 3`), `sel=${await run(`ed.state.selected.size`)}`);
await page.keyboard.down('Alt'); await page.keyboard.press('a'); await page.keyboard.up('Alt');
await sleep(150);
check('Alt+A deselects', await run(`ed.state.selected.size === 0`));
await page.keyboard.press('a'); await sleep(100);
// hide t1 via H after selecting only it
await run(`ed.state.selected = new Set(['t1']); ed.refreshSelection()`);
await page.keyboard.press('h');
await sleep(200);
check('H hides selected', await run(`ed.state.stage.placements.find(p=>p.id==='t1').hidden === true`));
await page.keyboard.down('Alt'); await page.keyboard.press('h'); await page.keyboard.up('Alt');
await sleep(200);
check('Alt+H unhides all', await run(`!ed.state.stage.placements.some(p=>p.hidden)`));

// ---------- TEST: Shift+D duplicate+grab ----------
await run(`ed.state.selected = new Set(['t2']); ed.refreshSelection()`);
await page.keyboard.down('Shift'); await page.keyboard.press('d'); await page.keyboard.up('Shift');
await sleep(300);
const dupRes = await run(`({n: ed.state.stage.placements.length, modal: !!ed.modal, sel: ed.state.selected.size})`);
check('Shift+D duplicates (4 parts)', dupRes.n === 4, `n=${dupRes.n}`);
check('Shift+D enters move modal', dupRes.modal === true);
await page.keyboard.press('Escape'); await sleep(150); // cancel the grab

// ---------- TEST: array / align / distribute ----------
await run(`ed.deselectAll(); ed.state.selected = new Set(['t1','t2','t3']); ed.refreshSelection()`);
await run(`ed.arrayLinear(4, 2, 0, 0, 0)`);
await sleep(200);
check('arrayLinear adds 3 copies ×3 srcs = 9', await run(`ed.state.stage.placements.length === 13`), `n=${await run(`ed.state.stage.placements.length`)}`);
await run(`ed.undo()`); await sleep(150);
check('undo reverts array', await run(`ed.state.stage.placements.length === 4`));
await run(`ed.redo()`); await sleep(150);
// align: t1..t3 at x=0,2,4? after array they moved; just test align runs
await run(`ed.alignSelected('x', 'min')`);
check('alignSelected runs', await run(`ed.state.stage.placements.filter(p=>ed.state.selected.has(p.id)).every(p=>Math.abs(p.pos[0]-Math.min(...ed.state.stage.placements.filter(q=>ed.state.selected.has(q.id)).map(q=>q.pos[0])))<1e-6)`));
await run(`ed.distributeSelected('x')`);
check('distributeSelected runs', await run(`ed.state.stage.placements.length > 0`));

// ---------- TEST: snap settings ----------
const snapRes = await run(`({on: ed.snapEnabled, step: ed.snapStep(), stepShift: ed.snapStep({shiftKey:true}), stepAlt: ed.snapStep({altKey:true})})`);
check('snap default 0.5', Math.abs(snapRes.step - 0.5) < 1e-6, JSON.stringify(snapRes));
check('snap shift = fine 0.25', Math.abs(snapRes.stepShift - 0.25) < 1e-6);
check('snap alt = free 0', snapRes.stepAlt === 0);
await run(`ed.snapEnabled = false`);
check('snap off → step 0', await run(`ed.snapStep() === 0`));
await run(`ed.snapEnabled = true; ed.gridSize = 2`);
check('gridSize=2 → step 2', await run(`ed.snapStep() === 2`));
await run(`ed.gridSize = 0.5`);

// ---------- TEST: F3 palette ----------
await page.keyboard.press('F3');
await sleep(300);
const palVisible = await run(`(() => { const h = document.querySelector('.se-cmd-host'); return h && getComputedStyle(h).display !== 'none' && h.querySelectorAll('.se-cmd-item').length > 5; })()`);
check('F3 opens palette with commands', !!palVisible);
await page.keyboard.type('array');
await sleep(200);
const palFiltered = await run(`document.querySelectorAll('.se-cmd-item').length`);
check('palette filters "array"', palFiltered >= 1 && palFiltered <= 4, `items=${palFiltered}`);
await page.keyboard.press('Escape');
await sleep(150);

// ---------- TEST: gizmo drag (translate arrow) ----------
await run(`ed.deselectAll(); ed.state.selected = new Set(['t2']); ed.refreshSelection(); ed.refreshTranslateGizmo()`);
await sleep(200);
const gizmoVisible = await run(`ed.translateGizmo && ed.translateGizmo.visible`);
check('translate gizmo visible on selection', !!gizmoVisible);
// project gizmo X-arrow tip to screen and drag it
const tipScreen = await run(`(() => {
  const ed = window.__magnetBreak.stageEditor;
  const tip = new (ed.translateGizmo.children[1].position.constructor)();
  // arrow X head world pos ≈ gizmo pos + (1.15,0,0)
  const v = ed.translateGizmo.position.clone().add(new tip.constructor(1.15, 0, 0));
  v.project(ed.activeCam());
  const r = ed.canvas.getBoundingClientRect();
  return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
})()`);
const posBefore = await run(`ed.state.stage.placements.find(p=>p.id==='t2').pos.slice()`);
await page.mouse.move(tipScreen.x, tipScreen.y);
await page.mouse.down();
await sleep(100);
await page.mouse.move(tipScreen.x + 80, tipScreen.y, { steps: 6 });
await sleep(200);
await page.mouse.up();
await sleep(200);
const posAfter = await run(`ed.state.stage.placements.find(p=>p.id==='t2').pos.slice()`);
check('gizmo arrow drag moves object', Math.abs(posAfter[0] - posBefore[0]) > 0.2, `${posBefore} → ${posAfter}`);

// ---------- TEST: undo integrity ----------
const undoCount = await run(`ed.state.undo.length`);
check('undo history accumulated', undoCount > 3, `undo=${undoCount}`);
await run(`ed.undo()`); await sleep(150);
check('undo works after gizmo drag', await run(`ed.state.undo.length === ${undoCount - 1}`));

// ---------- TEST: camera bookmarks ----------
await run(`ed.setViewBookmark(3)`);
await run(`ed.setViewPreset(1.1, 0.4)`);
await sleep(100);
await run(`ed.recallViewBookmark(3)`);
await sleep(150);
const bm = await run(`({has: ed.viewBookmarks.has(3), yaw: ed.camYaw})`);
check('camera bookmark set+recall', bm.has === true);
const bmYaw = await run(`ed.viewBookmarks.get(3).yaw`);
check('bookmark restores yaw', Math.abs(bm.yaw - bmYaw) < 1e-6, `yaw=${bm.yaw} want=${bmYaw}`);

// ---------- TEST: collections ----------
await run(`ed.deselectAll(); ed.state.selected = new Set(['t2','t3']); ed.refreshSelection(); ed.assignCollection('props')`);
await sleep(200);
check('assignCollection tags members', await run(`ed.state.stage.placements.filter(p=>p.collection==='props').length === 2`));
check('collectionNames lists props', await run(`ed.collectionNames().includes('props')`));
await run(`ed.toggleCollectionHidden('props')`);
await sleep(200);
check('hide collection flags members', await run(`ed.collectionHidden(ed.state.stage.placements.find(p=>p.id==='t2')) === true`));
await run(`ed.toggleCollectionHidden('props')`);
await sleep(150);
check('unhide collection restores', await run(`ed.collectionHidden(ed.state.stage.placements.find(p=>p.id==='t2')) === false`));
await run(`ed.selectCollection('props')`);
await sleep(150);
check('selectCollection selects members', await run(`ed.state.selected.size === 2`));

// ---------- TEST: material override via applyProp ----------
await run(`ed.deselectAll(); ed.state.selected = new Set(['t1']); ed.refreshSelection()`);
await run(`ed.applyProp({dataset:{f:'matM'}, value:'0.8'})`);
await sleep(200);
check('matM sets metalness', await run(`ed.state.stage.placements.find(p=>p.id==='t1').mat?.metal === 0.8`));
// 0 is a valid value — must not fall back (regression: Number(v)||old bug)
await run(`ed.applyProp({dataset:{f:'matM'}, value:'0'})`);
await sleep(200);
check('matM accepts 0', await run(`ed.state.stage.placements.find(p=>p.id==='t1').mat?.metal === 0`));
await run(`ed.applyProp({dataset:{f:'matR'}, value:'0.3'})`);
await sleep(200);
check('matR sets roughness', await run(`ed.state.stage.placements.find(p=>p.id==='t1').mat?.rough === 0.3`));
// clearing removes mat entirely when both fields empty
await run(`ed.applyProp({dataset:{f:'matM'}, value:''})`);
await run(`ed.applyProp({dataset:{f:'matR'}, value:''})`);
await sleep(200);
check('clearing mat removes override', await run(`ed.state.stage.placements.find(p=>p.id==='t1').mat === undefined`));

// ---------- TEST: rail path ops ----------
await run(`ed.state.stage.railPaths = [{ id: 'r1', points: [[0,0,0],[4,0,4],[8,2,8]], speed: 22 }]; ed.selectedRailPath = 'r1'; ed.refreshAll()`);
await sleep(200);
check('rail path registered', await run(`ed.railPaths().length === 1`));
await run(`ed.applyRailProp({dataset:{rp:'speed'}, value:''}, ed.railPaths()[0])`);
await sleep(100);
check('empty speed clears to default', await run(`ed.railPaths()[0].speed === undefined`));
await run(`ed.applyRailProp({dataset:{rp:'speed'}, value:'30'}, ed.railPaths()[0])`);
await run(`ed.applyRailProp({dataset:{rp:'tension'}, value:'0'}, ed.railPaths()[0])`);
await sleep(100);
check('tension clamps to min 0.2', await run(`ed.railPaths()[0].tension === 0.2`), `t=${await run(`ed.railPaths()[0].tension`)}`);
await run(`ed.applyRailProp({dataset:{rp:'bank'}, value:''}, ed.railPaths()[0])`);
await sleep(100);
check('empty bank resets to 34', await run(`ed.railPaths()[0].bank === 34`));
const revBefore = await run(`ed.railPaths()[0].points.map(p=>p.join(',')).join('|')`);
await run(`ed.reverseRailPath()`);
await sleep(100);
check('reverseRailPath flips order', await run(`ed.railPaths()[0].points.map(p=>p.join(',')).join('|')`) !== revBefore);
await run(`ed.undo()`);
await sleep(100);
check('undo restores rail order', await run(`ed.railPaths()[0].points.map(p=>p.join(',')).join('|')`) === revBefore);
await run(`ed.duplicateRailPath()`);
await sleep(100);
check('duplicateRailPath adds path', await run(`ed.railPaths().length === 2`));
await run(`ed.deleteRailPath()`);
await sleep(100);
check('deleteRailPath removes selected', await run(`ed.railPaths().length === 1`));
await run(`ed.state.stage.railPaths = []; ed.selectedRailPath = null; ed.refreshAll()`);
await sleep(150);

// ---------- TEST: palette RECENT section ----------
await run(`ed.notePrefabUsed('pillar'); ed.buildPalette()`);
await sleep(200);
check('palette shows RECENT header', await run(`[...document.querySelectorAll('.se-pal, [class*=pal]')].length >= 0 && ed.paletteEl.textContent.includes('RECENT')`));
check('recent dedupes category listing', await run(`(() => { const btns=[...ed.paletteEl.querySelectorAll('button')]; const imgs=btns.map(b=>b.querySelector('img')?.dataset.pv); return imgs.filter(i=>i==='pillar').length === 1; })()`));
await run(`ed.recentPrefabs = []; ed.buildPalette()`);
await sleep(100);

// ---------- TEST: x-ray mode ----------
await run(`ed.xrayMode = true; ed.state.selected = new Set(['t1']); ed.refreshSelection(); ed.applyXray()`);
await sleep(200);
const xray = await run(`(() => {
  const g2 = ed.placementGroups.get('t2'); let op = -1;
  g2?.traverse(o => { if (op < 0 && o.isMesh && !Array.isArray(o.material)) op = o.material.opacity; });
  const g1 = ed.placementGroups.get('t1'); let op1 = -1;
  g1?.traverse(o => { if (op1 < 0 && o.isMesh && !Array.isArray(o.material)) op1 = o.material.opacity; });
  return { other: op, sel: op1 };
})()`);
check('x-ray fades non-selected', Math.abs(xray.other - 0.16) < 0.01, JSON.stringify(xray));
check('x-ray keeps selected opaque', xray.sel > 0.5, `sel opacity=${xray.sel}`);
await run(`ed.toggleXray()`);
await sleep(150);
const xrayOff = await run(`(() => {
  const g2 = ed.placementGroups.get('t2'); let op = -1;
  g2?.traverse(o => { if (op < 0 && o.isMesh && !Array.isArray(o.material)) op = o.material.opacity; });
  return op;
})()`);
check('x-ray off restores materials', xrayOff > 0.5, `opacity=${xrayOff}`);

// ---------- TEST: beginner/pro UI mode ----------
await run(`ed.toggleUiMode()`);
await sleep(150);
const uiBeg = await run(`({
  snap: getComputedStyle(document.querySelector('.se-snapbar')).display,
  gizmo: getComputedStyle(document.querySelector('.se-viewgizmo')).display,
  out: getComputedStyle(document.querySelector('.se-out-head')).display,
  pal: getComputedStyle(ed.paletteEl).display !== 'none',
})`);
check('beginner hides snap bar', uiBeg.snap === 'none');
check('beginner hides view gizmo', uiBeg.gizmo === 'none');
check('beginner hides outliner', uiBeg.out === 'none');
check('beginner keeps palette', uiBeg.pal === true);
await run(`ed.toggleUiMode()`);
await sleep(150);
check('pro restores snap bar', await run(`getComputedStyle(document.querySelector('.se-snapbar')).display !== 'none'`));

// ---------- errors ----------
check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

console.log(`\n=== editor-ux-test: ${pass} PASS / ${fail} FAIL ===`);
await browser.close();
server.kill();
process.exit(fail ? 1 : 0);
