// BATTLE EVOLUTION 3.0 — arsenal combat profile integrity test.
// Loads the TS modules through vite's SSR loader (no browser needed) and
// verifies: 64/64 coverage, unique behaviorIds, sane merged stats for every
// item on both its MAIN and SUB chassis resolution.
// Usage: node scripts/arsenal-profile-test.mjs
import { createServer } from 'vite';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

const server = await createServer({
  root: ROOT,
  logLevel: 'silent',
  server: { middlewareMode: true },
  appType: 'custom',
});

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS  ${name}${detail ? '  [' + detail + ']' : ''}`); }
  else { fail++; console.log(`  FAIL  ${name}${detail ? '  [' + detail + ']' : ''}`); }
};

try {
  const wp = await server.ssrLoadModule('/src/shared/weaponProfiles.ts');
  const ar = await server.ssrLoadModule('/src/shared/arsenal.ts');
  const wv = await server.ssrLoadModule('/src/shared/weapons.ts');

  const { ARSENAL, arsenalItem, resolveArsenalWeapon, arsenalEquipId } = ar;
  const { validateArsenalProfiles, arsenalProfile, effectiveMeleeParams, effectiveRangedParams, ARSENAL_BEHAVIOR_IDS } = wp;
  const { mainDef, isMainId, isMeleeId } = wv;

  check('ARSENAL has 64 items', ARSENAL.length === 64, `got ${ARSENAL.length}`);

  const issues = validateArsenalProfiles(ARSENAL);
  check('profile coverage: no missing/orphan/duplicate', issues.length === 0, issues.slice(0, 4).join(' | '));
  check('64 unique behaviorIds', new Set(ARSENAL_BEHAVIOR_IDS).size === 64, `${ARSENAL_BEHAVIOR_IDS.length} ids`);

  // every item resolves to a MAIN equipment id with a valid combat profile merge
  let badStats = [];
  let meleeCount = 0, rangedCount = 0;
  for (const item of ARSENAL) {
    const prof = arsenalProfile(item.id);
    if (!prof) { badStats.push(`${item.id}: no profile`); continue; }
    const equipId = arsenalEquipId(item);
    if (!equipId || !isMainId(equipId)) { badStats.push(`${item.id}: bad equipId ${equipId}`); continue; }
    const md = mainDef(equipId);
    if (md.kind === 'melee' && md.melee) {
      meleeCount++;
      const mp = effectiveMeleeParams(md, prof);
      if (!mp || !(mp.damage > 0) || !(mp.reach > 0) || !(mp.startup >= 0) || !(mp.active > 0) || !(mp.recovery >= 0) || !(mp.comboMax >= 1)) {
        badStats.push(`${item.id}: bad melee params ${JSON.stringify(mp)}`);
      }
      if (mp && mp.arc !== undefined && (mp.arc <= 0 || mp.arc > Math.PI * 2.5)) {
        badStats.push(`${item.id}: arc out of range ${mp.arc}`);
      }
    } else if (md.kind === 'ranged' && md.ranged) {
      rangedCount++;
      for (const grounded of [true, false]) {
        const rp = effectiveRangedParams(md, prof, grounded);
        if (!rp || !(rp.damage > 0) || !(rp.interval > 0.01) || !(rp.range > 0) || !(rp.magSize >= 1) || !(rp.projectileSpeed > 0)) {
          badStats.push(`${item.id}${grounded ? '' : ' (air)'}: bad ranged params`);
          break;
        }
      }
    } else {
      badStats.push(`${item.id}: chassis ${equipId} is neither ranged nor melee`);
    }
    // behaviour sanity: known vocab only
    const rb = prof.ranged?.behavior, mb = prof.melee?.behavior;
    if (rb?.deploy && rb.deploy !== 'flakzone' && rb.deploy !== 'drone') badStats.push(`${item.id}: bad deploy ${rb.deploy}`);
    if (mb?.throwReturn && !(mb.throwReturn.speed > 0 && mb.throwReturn.damageMult > 0)) badStats.push(`${item.id}: bad throwReturn`);
    if (mb?.pointStrike && !(mb.pointStrike.radius > 0 && mb.pointStrike.mult > 0)) badStats.push(`${item.id}: bad pointStrike`);
    if (mb?.typhoon && !(mb.typhoon.spinTime > 0 && mb.typhoon.spinStart >= 0 && mb.typhoon.directDamage > 0 && mb.typhoon.slamRadius > 0 && mb.typhoon.fumbleCost > 0)) badStats.push(`${item.id}: bad typhoon`);
  }
  check('64 items resolve to valid MAIN + sane merged params', badStats.length === 0, badStats.slice(0, 5).join(' | '));
  check('melee/ranged split covers all items', meleeCount + rangedCount === 64, `${meleeCount} melee / ${rangedCount} ranged`);

  // spot-check signature behaviours actually change the effective def
  const profOf = (id) => arsenalProfile(id);
  const mdOf = (itemId) => {
    const it = arsenalItem(itemId);
    if (!it) return null;
    const equipId = arsenalEquipId(it);
    return isMainId(equipId) ? mainDef(equipId) : null;
  };
  {
    // WIDOW hookPull exists; TRIDENT tripleArc; JUDGMENT pointStrike; METEOR diveSlam
    const checks = [
      ['scythe_widow', (p) => p.melee?.behavior?.hookPull > 0],
      ['spear_trident', (p) => p.melee?.behavior?.tripleArc === true],
      ['warhammer_judgment', (p) => !!p.melee?.behavior?.pointStrike],
      ['warhammer_meteor', (p) => !!p.melee?.behavior?.typhoon && (p.melee?.behavior?.typhoon?.directDamage ?? 0) >= 50],
      ['spear_javelin', (p) => !!p.melee?.behavior?.throwReturn],
      ['gauntlet_breaker', (p) => p.melee?.behavior?.chargePunch === true],
      ['blade_edge', (p) => p.melee?.behavior?.guard === true],
      ['tonfa_warden', (p) => p.melee?.behavior?.guard === true && p.melee?.behavior?.wave === true],
      ['maul_titan', (p) => p.melee?.behavior?.leap === true],
      ['tonfa_spark', (p) => p.melee?.behavior?.spinDash === true],
      ['scythe_harvest', (p) => (p.melee?.behavior?.harvest ?? 0) > 0],
      ['flak_skyhook', (p) => (p.ranged?.behavior?.track ?? 0) > 0],
      ['scatter_broadside', (p) => p.ranged?.behavior?.twin === true],
      ['scatter_quill', (p) => p.ranged?.behavior?.converge === true],
      ['launcher_barrage', (p) => (p.ranged?.behavior?.cluster ?? 0) >= 3],
      ['flak_canopy', (p) => p.ranged?.behavior?.deploy === 'flakzone'],
      ['resonant_drone', (p) => p.ranged?.behavior?.deploy === 'drone'],
      ['resonant_lullaby', (p) => !!p.ranged?.behavior?.charge],
      ['marksman_deadeye', (p) => (p.ranged?.behavior?.charge?.time ?? 0) > 1.5],
      ['smg_wasp', (p) => p.ranged?.behavior?.burstCount === 4],
      ['siege_magnetar', (p) => (p.ranged?.behavior?.multiShard ?? 0) >= 5],
      ['siege_bastion', (p) => true], // pierce checked via params below
      // BLADE rework — all four items carry splatana tuning
      ['blade_rapier', (p) => !!p.blade && p.blade.waveRange > 5],
      ['blade_edge', (p) => (p.blade?.counterMult ?? 0) > 1],
      ['blade_slash', (p) => (p.blade?.fanWaves ?? 0) >= 3],
      ['blade_stiletto', (p) => p.blade?.meleeOnlyCharge === true && (p.blade?.maxMult ?? 0) > 1],
    ];
    for (const [id, fn] of checks) {
      const p = profOf(id);
      check(`signature behaviour ${id}`, !!p && fn(p), p ? '' : 'missing profile');
    }
    // bastion pierce actually lands in merged params
    {
      const md = mdOf('siege_bastion');
      const rp = md?.ranged ? effectiveRangedParams(md, profOf('siege_bastion'), true) : null;
      check('bastion pierce merged', (rp?.pierce ?? 0) >= 2, `pierce=${rp?.pierce}`);
    }
    // wasp semi-auto override lands
    {
      const md = mdOf('smg_wasp');
      const rp = md?.ranged ? effectiveRangedParams(md, profOf('smg_wasp'), true) : null;
      check('wasp automatic=false merged', rp?.automatic === false, `auto=${rp?.automatic}`);
    }
    // melee stat merge: boulder heavy damage multiplier
    {
      const md = mdOf('maul_boulder');
      const mp = md?.melee ? effectiveMeleeParams(md, profOf('maul_boulder')) : null;
      const base = md?.melee?.damage ?? 0;
      check('boulder damage scaled', !!mp && mp.damage > base * 1.5, `dmg=${mp?.damage?.toFixed?.(1)} vs base ${base}`);
    }
    // air modifiers: tomahawk air damage bonus
    {
      const md = mdOf('axe_tomahawk');
      const p = profOf('axe_tomahawk');
      check('tomahawk air damageMult', (p?.air?.damageMult ?? 1) > 1, `x${p?.air?.damageMult}`);
    }
  }
} finally {
  await server.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
