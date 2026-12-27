import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { AbilityId, SpawnPoint, Team, WeaponCombatMods, WeaponId, WeaponStatBlock } from '../../shared/types';
import type { ArsenalModel } from '../../shared/arsenal';
import { MAGNET, PLAYER, TEAM_INFO } from '../../shared/constants';
import { REVIVAL_PHASE, type RevivalPhase } from '../../shared/revival';
import { PlayerModel } from './PlayerModel';
import type { AttackAnimState } from '../weapons/AttackAnim';
import type { PhysicsWorld } from '../physics/PhysicsWorld';

export interface PlayerStats {
  kills: number;
  deaths: number;
  assists: number;
  score: number;
  objective: number;
  damage: number;
  magnetOps: number;
  blocked: number;
  shotsFired: number;
  shotsHit: number;
}

export interface DamageInfo {
  attacker: Player | null;
  weapon: string;
  amount: number;
  headshot?: boolean;
}

export class Player {
  id: number;
  name: string;
  team: Team;
  isBot: boolean;
  isLocal: boolean;
  color: number;

  position = new THREE.Vector3();
  velocity = new THREE.Vector3();
  prevPosition = new THREE.Vector3();
  spawnPosition = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  modelYaw = 0;

  health = PLAYER.maxHealth;
  maxHealth = PLAYER.maxHealth;
  energy = MAGNET.maxEnergy;
  abilityCharge = 0;
  alive = true;
  respawnTimer = 0;
  /** SURVIVAL ARENA adds: stay dead once destroyed (wave-clear detection). */
  noRespawn = false;
  /** BATTLE ROYALE: final placement (1 = winner / last alive). 0 = still alive or unset. */
  battlePlace = 0;
  /** BATTLE ROYALE: index into mapResult.dropPoints assigned at spawn. */
  battleDrop = -1;
  /** BATTLE ROYALE: gathered resource shards (building material). */
  battleRes = 0;
  /** BATTLE ROYALE: selected build piece 0=wall 1=floor 2=block. */
  battleBuild = 0;
  /** BATTLE ROYALE: item bag — 2 slots of {kind,count} (medkit/shield/bomb). */
  battleBag: ({ k: import('../../shared/types').BrItemKind; n: number } | null)[] = [null, null];
  /** BATTLE ROYALE: temporary shield HP that absorbs damage before health. */
  battleShield = 0;
  /** BATTLE ROYALE: structures placed by this player (sync + cap). */
  battleBuilt = 0;
  invuln = 0;
  /** Last damage-source bearing vs this player's view yaw (radians); dmgRelT = freshness 0..1. */
  dmgRel = 0;
  dmgRelT = 0;
  timeSinceDamage = 99;
  timeSinceEnergyUse = 99;
  /** seconds during which magnet energy cannot regenerate (TYPHOON FALL fumble) */
  energyLockout = 0;

  grounded = false;
  sliding = false;
  slideTimer = 0;
  slideCooldown = 0;
  dashTimer = 0;
  dashCooldown = 0;
  dashDir = new THREE.Vector3();
  coyote = 0;
  jumpBuffer = 0;
  airJumpUsed = false;
  wallCling = false;
  railRide = false;
  railTime = 0;
  railDir = new THREE.Vector3();
  railCooldown = 0;
  /** Continuous rail path ride: index into MovementDeps.railPaths (-1 = off),
   *  arc distance along the path, and travel direction (+1/-1). */
  railPathIdx = -1;
  railPathS = 0;
  railPathDir = 1;
  /** Smoothed banking roll (radians) while riding a curved rail path. */
  railBank = 0;
  /** MAG-SWING: active anchor point while tethered (null = not swinging). */
  swingAnchor: THREE.Vector3 | null = null;
  /** Current rope length while swinging. */
  swingLen = 8;
  swingCooldown = 0;
  /** Time spent grounded while tethered (auto-release). */
  swingGroundTime = 0;
  /** Time spent nearly motionless while tethered (auto-release). */
  swingIdleTime = 0;
  /** WALL RUN: remaining run time / cooldown / wall normal (points away from wall). */
  wallRunTime = 0;
  wallRunCd = 0;
  wallRunNormal = new THREE.Vector3();
  wasGrounded = false;
  footstepTimer = 0;

  weapon: WeaponId;
  secondary: WeaponId;
  /** Armory-derived stat modifiers keyed by chassis WeaponId (local player). */
  weaponMods?: Partial<Record<WeaponId, WeaponCombatMods>>;
  /** Armory skin/forge glow colours keyed by chassis WeaponId (local player). */
  weaponAccents?: Partial<Record<WeaponId, number>>;
  /** BATTLE EVOLUTION arsenal stat overrides keyed by chassis WeaponId. */
  weaponStats?: Partial<Record<WeaponId, WeaponStatBlock>>;
  /** Slot-keyed arsenal overrides — melee classes all share the 'hammer' chassis,
   *  so chassis-keyed maps collide when both slots are melee. Index 0=MAIN, 1=SUB. */
  slotStats?: [WeaponStatBlock | null, WeaponStatBlock | null];
  slotLabels?: [string | null, string | null];
  slotAccents?: [number | null, number | null];
  slotModels?: [ArsenalModel | null, ArsenalModel | null];
  /** Original arsenal picks, forwarded to guests in NetPlayerState. */
  arsenalPick?: { main: string; sub: string; mainSkin?: string; subSkin?: string; subGear?: string };
  /** BATTLE EVOLUTION arsenal display names keyed by chassis WeaponId. */
  weaponLabels?: Partial<Record<WeaponId, string>>;
  /** BATTLE EVOLUTION arsenal model params keyed by chassis WeaponId. */
  weaponModels?: Partial<Record<WeaponId, ArsenalModel>>;
  /** Movement-speed multiplier granted by equipped tactical gear. */
  gearSpeedMult = 1;
  activeSlot: 0 | 1 = 0;
  abilityId: AbilityId;

  model: PlayerModel;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  controller: RAPIER.KinematicCharacterController;

  stats: PlayerStats = {
    kills: 0,
    deaths: 0,
    assists: 0,
    score: 0,
    objective: 0,
    damage: 0,
    magnetOps: 0,
    blocked: 0,
    shotsFired: 0,
    shotsHit: 0,
  };

  lastAttacker: Player | null = null;
  lastAttackerTime = 0;
  deathTime = 0;
  respawnAt = 0;
  aimBlend = 0;
  firingKick = 0;
  reloadAnim = 0;
  /** Weapon charge 0..1 mirrored from WeaponSystem for third-person transform parts. */
  chargeAnim = 0;
  /** Melee swing animation state mirrored from WeaponSystem each frame. */
  attackAnim: AttackAnimState | null = null;
  time = 0;
  spawnFlash = 0;
  /** Bot AI: id of the enemy this bot is currently focusing (-1 = none).
   *  Read by teammate bots for focus-fire coordination. */
  botFocusId = -1;

  // ---- REVIVAL RAIL SYSTEM (energy-form respawn pipeline) ----
  /** 0 none · 1 prep · 2 rail-select · 3 rail-moving · 4 exiting · 5 materializing */
  revivalPhase: RevivalPhase = REVIVAL_PHASE.NONE;
  /** 0 = left revival point, 1 = right. */
  revivalSide: 0 | 1 = 0;
  /** highlighted rail index 0..2 within the side (selection phase). */
  revivalRail = 1;
  /** confirmed global rail index 0..5 (side * 3 + rail). */
  revivalRailGlobal = -1;
  /** 0..1 progress along the rail while phase === RAIL. */
  revivalT = 0;
  /** phase timer / rail-select auto-confirm countdown. */
  revivalTimer = 0;
  /** materialize target resolved on the stage floor. */
  revivalMat = new THREE.Vector3();
  /** 0..1 materialize progress (drives the grow-in scale). */
  revivalMatK = 0;
  /** guest-confirm flag consumed by the host simulation. */
  revivalConfirmPending = false;
  /** confirmed rail endpoints (world space) for camera + exit flight */
  revivalRailA = new THREE.Vector3();
  revivalRailB = new THREE.Vector3();
  /** rail-exit flight origin */
  revivalExitFrom = new THREE.Vector3();
  /** position captured at rail-confirm; blended onto the rail over ~0.22s */
  revivalLaunchFrom = new THREE.Vector3();
  /** 0..1 launch-blend progress along the confirmed rail. */
  revivalLaunchK = 1;

  // movement modifiers driven by abilities
  speedMultiplier = 1;
  magnetRangeMultiplier = 1;
  /** Network key for online guest players (null for local players & bots). */
  netKey: string | null = null;
  /** When true the local avatar is hidden (first-person camera must never see its own body). */
  hideOwnModel = false;
  magnetForceMultiplier = 1;
  energyCostMultiplier = 1;
  slowMultiplier = 1;
  /** Weapon-imposed move slow (charge/converge/guard) — reset every tick. */
  moveSlow = 1;
  damageReduction = 0;
  shieldPoints = 0;
  holdingCore = false;

  /** POLARITY TAGGER mark: 0 = none, +1 = attract, -1 = repel. */
  polarity = 0;
  polarityTimer = 0;
  polarityOwnerId = -1;

  constructor(
    id: number,
    name: string,
    team: Team,
    isBot: boolean,
    isLocal: boolean,
    scene: THREE.Scene,
    physics: PhysicsWorld,
    spawn: SpawnPoint,
    weapon: WeaponId,
    secondary: WeaponId,
    ability: AbilityId,
    color: number,
  ) {
    this.id = id;
    this.name = name;
    this.team = team;
    this.isBot = isBot;
    this.isLocal = isLocal;
    this.weapon = weapon;
    this.secondary = secondary;
    this.abilityId = ability;
    this.color = color;

    this.position.set(spawn.pos[0], spawn.pos[1], spawn.pos[2]);
    this.spawnPosition.copy(this.position);
    this.prevPosition.copy(this.position);
    this.yaw = spawn.yaw;
    this.modelYaw = spawn.yaw + Math.PI;

    this.model = new PlayerModel(team, undefined);
    this.syncWeaponModel();
    this.model.root.position.copy(this.position);
    this.model.root.rotation.y = this.modelYaw;
    scene.add(this.model.root);

    const center = new THREE.Vector3(
      this.position.x,
      this.position.y + PLAYER.radius + PLAYER.halfHeight,
      this.position.z,
    );
    const handle = physics.createKinematicCapsule(center.x, center.y, center.z, PLAYER.radius, PLAYER.halfHeight);
    this.body = handle.body;
    this.collider = handle.collider;
    this.controller = physics.createCharacterController();
  }

  get eyePosition(): THREE.Vector3 {
    return this.getEyePosition(new THREE.Vector3());
  }

  get chestPosition(): THREE.Vector3 {
    return this.getChestPosition(new THREE.Vector3());
  }

  get headPosition(): THREE.Vector3 {
    return new THREE.Vector3(this.position.x, this.position.y + 1.7, this.position.z);
  }

  /** Allocation-free variants for hot loops: write the point into `out` and return it. */
  getEyePosition(out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.position.x, this.position.y + PLAYER.eyeHeight, this.position.z);
  }

  getChestPosition(out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.position.x, this.position.y + 1.25, this.position.z);
  }

  get activeWeapon(): WeaponId {
    return this.activeSlot === 0 ? this.weapon : this.secondary;
  }

  get forward(): THREE.Vector3 {
    return new THREE.Vector3(
      -Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * Math.cos(this.pitch),
    );
  }

  get horizontalForward(): THREE.Vector3 {
    return new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
  }

  /** Rebuild the held weapon model with the armory accent for the active slot. */
  syncWeaponModel(): void {
    this.model.setWeapon(
      this.activeWeapon,
      this.slotAccents?.[this.activeSlot] ?? this.weaponAccents?.[this.activeWeapon],
      this.slotModels?.[this.activeSlot] ?? this.weaponModels?.[this.activeWeapon] ?? null,
    );
  }

  swapWeapon(): void {
    if (!this.alive) return;
    this.activeSlot = this.activeSlot === 0 ? 1 : 0;
    this.syncWeaponModel();
  }

  setWeaponSlot(slot: 0 | 1): void {
    if (this.activeSlot === slot) return;
    this.activeSlot = slot;
    this.syncWeaponModel();
  }

  spendEnergy(amount: number): boolean {
    if (this.energy < amount) return false;
    this.energy = Math.max(0, this.energy - amount);
    this.timeSinceEnergyUse = 0;
    return true;
  }

  regenEnergy(dt: number): void {
    this.timeSinceEnergyUse += dt;
    this.energyLockout = Math.max(0, this.energyLockout - dt);
    if (this.energyLockout <= 0 && this.timeSinceEnergyUse > MAGNET.regenDelay) {
      this.energy = Math.min(MAGNET.maxEnergy, this.energy + MAGNET.regen * dt);
    }
  }

  addAbility(amount: number): void {
    this.abilityCharge = Math.min(100, this.abilityCharge + amount);
  }

  canUseAbility(): boolean {
    return this.alive && this.abilityCharge >= 100;
  }

  takeDamage(amount: number, info: DamageInfo): number {
    if (!this.alive || this.invuln > 0 || amount <= 0) return 0;
    let dmg = amount * (1 - this.damageReduction);
    if (this.shieldPoints > 0) {
      const absorbed = Math.min(this.shieldPoints, dmg);
      this.shieldPoints -= absorbed;
      dmg -= absorbed;
    }
    dmg = Math.max(0, dmg);
    if (dmg <= 0) return 0;
    this.health -= dmg;
    this.timeSinceDamage = 0;
    this.model.hitFlash();
    if (info.attacker) {
      this.lastAttacker = info.attacker;
      this.lastAttackerTime = 0;
    }
    if (this.health <= 0) {
      this.health = 0;
      this.die(info.attacker, info.weapon);
    }
    return dmg;
  }

  heal(amount: number): void {
    if (!this.alive) return;
    this.health = Math.min(this.maxHealth, this.health + amount);
  }

  die(killer: Player | null, cause: string): void {
    if (!this.alive) return;
    this.alive = false;
    this.health = 0;
    this.deathTime = 0;
    this.respawnTimer = PLAYER.respawnTime;
    this.stats.deaths++;
    this.velocity.set(0, 0, 0);
    this.sliding = false;
    this.railRide = false;
    this.railPathIdx = -1;
    this.wallCling = false;
    this.swingAnchor = null;
    this.wallRunTime = 0;
    this.airJumpUsed = false;
    this.dashTimer = 0;
    this.lastAttacker = killer;
    this.polarity = 0;
    this.polarityTimer = 0;
    this.polarityOwnerId = -1;
    this.revivalPhase = REVIVAL_PHASE.NONE;
    this.revivalRailGlobal = -1;
    this.revivalT = 0;
    this.revivalConfirmPending = false;
    this.revivalLaunchK = 1;
    void cause;
  }

  respawn(spawn: SpawnPoint): void {
    this.position.set(spawn.pos[0], spawn.pos[1], spawn.pos[2]);
    this.spawnPosition.copy(this.position);
    this.prevPosition.copy(this.position);
    this.velocity.set(0, 0, 0);
    this.yaw = spawn.yaw;
    this.modelYaw = spawn.yaw + Math.PI;
    this.health = this.maxHealth;
    this.energy = MAGNET.maxEnergy;
    this.alive = true;
    this.invuln = PLAYER.spawnProtection;
    this.timeSinceDamage = 99;
    this.timeSinceEnergyUse = 99;
    this.energyLockout = 0;
    this.respawnTimer = 0;
    this.airJumpUsed = false;
    this.sliding = false;
    this.railRide = false;
    this.railPathIdx = -1;
    this.wallCling = false;
    this.swingAnchor = null;
    this.wallRunTime = 0;
    this.dashCooldown = 0;
    this.slideCooldown = 0;
    this.railCooldown = 0;
    this.model.root.visible = true;
    this.model.root.rotation.set(0, this.modelYaw, 0);
    this.model.root.position.copy(this.position);
    this.spawnFlash = 1;
    this.polarity = 0;
    this.polarityTimer = 0;
    this.polarityOwnerId = -1;
    this.revivalPhase = REVIVAL_PHASE.NONE;
    this.revivalRailGlobal = -1;
    this.revivalT = 0;
    this.revivalConfirmPending = false;
    this.revivalLaunchK = 1;
    const center = new THREE.Vector3(
      this.position.x,
      this.position.y + PLAYER.radius + PLAYER.halfHeight,
      this.position.z,
    );
    this.body.setTranslation({ x: center.x, y: center.y, z: center.z }, true);
  }

  syncToPhysics(): void {
    const center = new THREE.Vector3(
      this.position.x,
      this.position.y + PLAYER.radius + PLAYER.halfHeight,
      this.position.z,
    );
    this.body.setNextKinematicTranslation({ x: center.x, y: center.y, z: center.z });
  }

  updateVisuals(dt: number, aiming: boolean): void {
    this.time += dt;
    this.aimBlend = THREE.MathUtils.lerp(this.aimBlend, aiming ? 1 : 0, 1 - Math.exp(-dt * 12));
    this.firingKick = Math.max(0, this.firingKick - dt * 5);
    this.reloadAnim = Math.max(0, this.reloadAnim - dt);
    this.spawnFlash = Math.max(0, this.spawnFlash - dt * 1.5);

    const targetYaw = this.yaw + Math.PI;
    let delta = targetYaw - this.modelYaw;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    this.modelYaw += delta * (1 - Math.exp(-dt * 18));

    this.model.root.position.copy(this.position);
    this.model.root.rotation.y = this.modelYaw;
    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    this.model.update(dt, {
      speed,
      grounded: this.grounded,
      vy: this.velocity.y,
      sliding: this.sliding,
      aim: this.aimBlend,
      pitch: this.pitch,
      dead: !this.alive && this.revivalPhase !== REVIVAL_PHASE.MATERIALIZE,
      firing: this.firingKick,
      reloading: this.reloadAnim,
      charge: this.chargeAnim,
      attack: this.attackAnim,
      time: this.time,
      invuln: this.invuln,
      spawnFlash: this.spawnFlash,
      railBank: this.railBank,
    });
    // MATERIALIZING: humanoid grows back in from the energy core (scale 0.55 → 1)
    if (this.revivalPhase === REVIVAL_PHASE.MATERIALIZE) {
      const k = 1 - Math.pow(1 - this.revivalMatK, 3);
      this.model.root.scale.setScalar(0.55 + 0.45 * k);
    }
    // REVIVAL RAIL: the humanoid stays hidden for the whole energy pipeline
    // (PREP/SELECT/RAIL/EXIT) and only materializes during MATERIALIZE.
    const inRevival = this.revivalPhase > REVIVAL_PHASE.NONE;
    this.model.setVisible(
      (this.alive || (!inRevival && this.deathTime < 1.2) || this.revivalPhase === REVIVAL_PHASE.MATERIALIZE) &&
        !this.hideOwnModel,
    );
  }

  dispose(physics: PhysicsWorld): void {
    this.model.dispose();
    physics.removeBody(this.body);
  }

  teamColor(): number {
    return TEAM_INFO[this.team].color;
  }
}
