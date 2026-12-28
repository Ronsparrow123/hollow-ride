/* Hollow Ride v1.1 - Off-Road Mountain Bike Extreme Edition
 * Dual-suspension spring-damper physics, off-road dirt/snow/dune trails, zero road breakers,
 * simple Brake / Gas / Hop controls, shadow creatures, superpowers, and dynamic calm/panic audio.
 */
(function () {
  "use strict";

  const { BIOMES, lerp, rgb, blendBiomes } = window.HollowBiomes;

  const STORAGE_KEY = "hollow_ride_save_v1";
  const BIOME_LENGTH = 3600;
  const BIOME_BLEND = 900;
  const PIXELS_PER_METER = 10;

  // Dual-suspension MTB geometry (chassis local space)
  const WHEEL_R = 14.5;
  const REAR_ANCHOR_X = -27;
  const FRONT_ANCHOR_X = 27;
  const REST_WHEEL_Y = 21;   // resting wheel axle offset below chassis center
  const SUSP_TRAVEL_MAX = 17; // max compression travel (px)
  const SUSP_DROOP_MAX = 9;   // max downward extension (px)
  const SUSP_K = 68;          // spring stiffness (critically balanced for buttery bounce)
  const SUSP_C = 11.2;        // damping ratio (settles cleanly in 1 smooth rebound!)

  const POWER_META = {
    shield: { name: "Spirit Shield", baseDur: 7.0, cost: 15, color: "#c8e7f5", short: "SHD" },
    dash:   { name: "Gale Dash",     baseDur: 6.0, cost: 15, color: "#e4edf2", short: "DSH" },
    flare:  { name: "Soul Flare",    baseDur: 8.0, cost: 12, color: "#f5e6be", short: "FLR" },
    magnet: { name: "Coin Magnet",   baseDur: 7.0, cost: 12, color: "#c9d8f2", short: "MAG" },
  };

  const UPGRADES = [
    { id: "duration", title: "Lingering Grace", desc: "Extends all superpower durations (+0.6s per level).", max: 4, baseCost: 35, step: 30 },
    { id: "lantern",  title: "Bright Dynamo",   desc: "Widens the lantern beam to reveal fog & push shadows.", max: 4, baseCost: 30, step: 25 },
    { id: "magnet",   title: "Kindred Pull",    desc: "Attracts coins from wider arcs when riding near.", max: 4, baseCost: 25, step: 25 },
    { id: "startShd", title: "Safe Passage",    desc: "Begin every ride with extra Spirit Shield charge(s).", max: 3, baseCost: 45, step: 45 },
  ];

  function hash(n) {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return s - Math.floor(s);
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function normAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function loadSave() {
    const def = {
      name: "Traveler",
      coins: 20,
      bestScore: 0,
      bestDist: 0,
      totalEscapes: 0,
      totalRuns: 0,
      board: [],
      upgrades: { duration: 0, lantern: 0, magnet: 0, startShd: 0 },
      muted: false,
    };
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return def;
      const p = JSON.parse(raw);
      return {
        ...def,
        ...p,
        upgrades: { ...def.upgrades, ...(p.upgrades || {}) },
        board: Array.isArray(p.board) ? p.board : [],
      };
    } catch (e) {
      return def;
    }
  }

  function persistSave(save) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(save));
    } catch (e) {}
  }

  function vibrate(pattern) {
    try {
      if (window.AndroidBridge && typeof window.AndroidBridge.vibrate === "function") {
        window.AndroidBridge.vibrate(Array.isArray(pattern) ? pattern[0] : pattern);
      } else if (navigator.vibrate) {
        navigator.vibrate(pattern);
      }
    } catch (e) {}
  }

  function createGrainPattern(ctx) {
    const c = document.createElement("canvas");
    c.width = 160;
    c.height = 160;
    const g = c.getContext("2d");
    const img = g.createImageData(160, 160);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.random() > 0.5 ? 255 : 0;
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = Math.random() * 14;
    }
    g.putImageData(img, 0, 0);
    return ctx.createPattern(c, "repeat");
  }

  class HollowGame {
    constructor() {
      this.canvas = document.getElementById("game-canvas");
      this.ctx = this.canvas.getContext("2d");
      this.audio = new window.HollowAudio();
      this.save = loadSave();
      this.audio.setMuted(this.save.muted);

      this.grain = createGrainPattern(this.ctx);

      this.w = 915;
      this.h = 412;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);

      this.state = "title";
      this.lastTime = performance.now();
      this.elapsed = 0;

      // Simple MTB inputs: Brake (left/tilt back), Gas (right/tilt fwd), Hop (jump)
      this.keys = { brake: false, gas: false, jump: false };
      this.touch = { brake: false, gas: false, jump: false };

      this.cacheDOM();
      this.bindEvents();
      this.resize();
      this.resetWorld(true);
      this.updateTitleUI();
      this.updateMuteIcons();

      requestAnimationFrame((t) => this.loop(t));
    }

    cacheDOM() {
      this.dom = {
        hud: document.getElementById("hud"),
        hudScore: document.getElementById("hud-score"),
        hudDist: document.getElementById("hud-dist"),
        hudCoins: document.getElementById("hud-coins"),
        activePowers: document.getElementById("active-powers"),
        panicOverlay: document.getElementById("panic-overlay"),
        biomeBanner: document.getElementById("biome-banner"),
        biomeKicker: document.getElementById("biome-kicker"),
        biomeTitle: document.getElementById("biome-title"),
        toast: document.getElementById("event-toast"),
        controlHint: document.getElementById("control-hint"),
        titleScreen: document.getElementById("title-screen"),
        pauseScreen: document.getElementById("pause-screen"),
        gameoverScreen: document.getElementById("gameover-screen"),
        boardScreen: document.getElementById("board-screen"),
        upgradesScreen: document.getElementById("upgrades-screen"),
        titleBest: document.getElementById("title-best"),
        titleCoins: document.getElementById("title-coins"),
        titleRuns: document.getElementById("title-runs"),
        soundOn: document.getElementById("icon-sound-on"),
        soundOff: document.getElementById("icon-sound-off"),
        pauseMute: document.getElementById("btn-pause-mute"),
        riderName: document.getElementById("rider-name"),
        boardContainer: document.getElementById("board-container"),
        upgList: document.getElementById("upgrade-list"),
        upgBank: document.getElementById("upg-bank"),
      };
    }

    resetWorld(isTitle = false) {
      this.worldTime = 0;
      this.camX = 0;
      this.camY = 0;
      this.camZoom = 1;
      this.shake = 0;
      this.flashAlpha = 0;
      this.panic = 0;
      this.lastBiomeIdx = -1;
      this.biomeBannerTimer = 0;
      this.toastTimer = 0;
      this.hintTimer = isTitle ? 0 : 4.8;
      this.biomeOffset = isTitle ? Math.floor(Math.random() * BIOMES.length) : 0;

      const startX = 180;
      const startGY = this.getTerrainY(startX);

      // Dual-suspension MTB chassis state
      this.bike = {
        x: startX,
        y: startGY - (REST_WHEEL_Y + WHEEL_R),
        vx: isTitle ? 210 : 120,
        vy: 0,
        angle: 0,
        omega: 0,
        wheelAngle: 0,
        pedalPhase: 0,
        // Independent suspension wheel travel (+ = compressed upward, - = drooped)
        rearComp: 0,
        frontComp: 0,
        rearCompV: 0,
        frontCompV: 0,
        rearGrounded: true,
        frontGrounded: true,
        grounded: true,
        coyote: 0.14,
        jumpBuf: 0,
        riderBob: 0,
        riderBobV: 0,
        // Air tricks / flow bonuses
        airTime: 0,
        airSpinAccum: 0,
        maxAirTilt: 0,
        // Visual trailing ribbons & expression
        scarfPts: Array.from({ length: 7 }, () => ({ x: startX, y: startGY - 56 })),
        hairPts: Array.from({ length: 6 }, () => ({ x: startX - 24, y: startGY - 60 })),
        girlLookBack: 0,
        blinkTimer: 2.5,
      };

      // Run metrics
      this.score = 0;
      this.bonusScore = 0;
      this.distMeters = 0;
      this.runCoins = 0;
      this.coinCombo = 0;
      this.comboTimer = 0;
      this.escapedCount = 0;
      this.furthestBiomeName = BIOMES[0].name;
      this.deathReason = "";

      // Powers & charges
      this.activePowers = { shield: 0, dash: 0, flare: 0, magnet: 0 };
      this.powerMax = { shield: 7, dash: 6, flare: 8, magnet: 7 };
      this.charges = {
        shield: 1 + (this.save.upgrades.startShd || 0),
        dash: 1,
        flare: 1,
      };

      // World pools (NO road breakers/obstacles — pure off-road flow!)
      this.coins = [];
      this.orbs = [];
      this.particles = [];
      this.bursts = [];
      this.dirtRoost = [];
      this.crows = [];
      this.creatures = [];
      this.floatTexts = [];
      this.spawnedUpTo = 260;
      this.creatureTimer = isTitle ? 999 : 12.0;

      for (let i = 0; i < 80; i++) {
        this.particles.push(this.makeParticle(Math.random() * 1400 - 200, Math.random() * 700 - 150));
      }

      this.populateWorld(this.bike.x + 2200, isTitle);
    }

    getBiomeBlendAt(x) {
      const shifted = Math.max(0, x) + this.biomeOffset * BIOME_LENGTH;
      const idx = Math.floor(shifted / BIOME_LENGTH) % BIOMES.length;
      const nextIdx = (idx + 1) % BIOMES.length;
      const posIn = shifted % BIOME_LENGTH;
      let t = 0;
      if (posIn > BIOME_LENGTH - BIOME_BLEND) {
        t = (posIn - (BIOME_LENGTH - BIOME_BLEND)) / BIOME_BLEND;
        t = t * t * (3 - 2 * t);
      }
      return {
        idx,
        blend: blendBiomes(BIOMES[idx], BIOMES[nextIdx], t),
      };
    }

    getTerrainY(x) {
      const { blend } = this.getBiomeBlendAt(x);
      const base = this.h * 0.72;
      // Smooth flowing off-road MTB rollers + exciting launch crests
      const w1 = Math.sin(x * 0.0019) * blend.amp1;
      const w2 = Math.sin(x * 0.0044 + 1.1) * blend.amp2;
      const w3 = Math.cos(x * 0.0092 - 0.6) * blend.amp3;
      const w4 = Math.sin(x * 0.00055) * 32;
      // Tactile off-road dirt micro-bumps that actively work the bike's dual suspension!
      const bump = (Math.sin(x * 0.036) * 0.65 + Math.cos(x * 0.078 + 0.7) * 0.35) * blend.bumpAmp;
      // Smooth forgiving takeoff flat
      const ramp = Math.min(1, Math.max(0, (x - 160) / 360));
      return base + (w1 + w2 + w3 + w4 + bump) * ramp;
    }

    getTerrainNormal(x) {
      const e = 8;
      const dy = this.getTerrainY(x + e) - this.getTerrainY(x - e);
      const dx = 2 * e;
      const len = Math.hypot(dx, dy) || 1;
      return { tx: dx / len, ty: dy / len, nx: dy / len, ny: -dx / len, angle: Math.atan2(dy, dx) };
    }

    getPowerDuration(type) {
      return POWER_META[type].baseDur + (this.save.upgrades.duration || 0) * 0.6;
    }

    makeParticle(x, y) {
      return {
        x, y,
        vx: -25 - Math.random() * 55,
        vy: -8 + Math.random() * 44,
        r: 1.0 + Math.random() * 2.4,
        alpha: 0.16 + Math.random() * 0.45,
        phase: Math.random() * Math.PI * 2,
      };
    }

    populateWorld(targetX, isTitle = false) {
      while (this.spawnedUpTo < targetX) {
        const startX = this.spawnedUpTo;
        const step = 280 + Math.random() * 200;

        // Coin ribbons curving smoothly over off-road rollers
        if (Math.random() < 0.84) {
          const count = 4 + Math.floor(Math.random() * 4);
          const arcHeight = Math.random() < 0.48 ? 82 : 30;
          const gap = 42;
          for (let i = 0; i < count; i++) {
            const cx = startX + i * gap;
            const t = count > 1 ? i / (count - 1) : 0.5;
            const arch = Math.sin(t * Math.PI) * arcHeight;
            this.coins.push({
              x: cx,
              y: this.getTerrainY(cx) - 46 - arch,
              taken: false,
              phase: i * 0.45,
            });
          }
        }

        // Power Relic Orbs
        if (!isTitle && startX > 480 && Math.random() < 0.30) {
          const types = ["shield", "dash", "flare", "magnet"];
          const pType = types[Math.floor(Math.random() * types.length)];
          const ox = startX + 110 + Math.random() * 100;
          this.orbs.push({
            x: ox,
            y: this.getTerrainY(ox) - 84 - Math.random() * 24,
            type: pType,
            taken: false,
            phase: Math.random() * Math.PI * 2,
          });
        }

        // Moody crow flocks
        if (Math.random() < 0.22) {
          const rx = startX + 80;
          const ry = this.getTerrainY(rx) - 14;
          for (let c = 0; c < 3 + Math.floor(Math.random() * 3); c++) {
            this.crows.push({
              x: rx + (Math.random() - 0.5) * 80,
              y: ry - Math.random() * 6,
              vx: 0, vy: 0, flying: false,
              flap: Math.random() * Math.PI * 2,
              size: 5 + Math.random() * 3,
            });
          }
        }

        this.spawnedUpTo += step;
      }
    }

    spawnCreature() {
      const roll = Math.random();
      let type = "stalker";
      if (roll < 0.46) type = "stalker";
      else if (roll < 0.78) type = "watcher";
      else type = "wraith";

      const isBehind = type === "stalker";
      const spawnX = isBehind ? this.bike.x - this.w * 0.44 : this.bike.x + this.w * 0.65;
      const baseY = this.getTerrainY(spawnX);

      this.creatures.push({
        type,
        x: spawnX,
        y: type === "wraith" ? baseY - 160 : baseY,
        life: type === "stalker" ? 11.5 : 8.5,
        maxLife: type === "stalker" ? 11.5 : 8.5,
        phase: Math.random() * Math.PI * 2,
        banished: false,
        banishTimer: 0,
        passed: false,
      });

      this.crows.forEach((c) => {
        if (Math.abs(c.x - this.bike.x) < this.w * 0.9) {
          c.flying = true;
          c.vx = 140 + Math.random() * 140;
          c.vy = -120 - Math.random() * 140;
        }
      });

      this.audio.playCreatureAppear();
      this.shake = Math.max(this.shake, 7);
      vibrate([70, 35, 110]);
      const names = {
        stalker: "Shadow Stalker — Gas or Hop!",
        watcher: "Shadow Watcher ahead — Hop!",
        wraith: "Night Wraith descending!",
      };
      this.showToast(names[type], "danger", 2.4);
    }

    activatePower(type, fromOrb = false) {
      if (!POWER_META[type]) return false;
      if (!fromOrb) {
        if ((this.charges[type] || 0) > 0) {
          this.charges[type]--;
        } else if (this.runCoins + this.save.coins >= POWER_META[type].cost) {
          const cost = POWER_META[type].cost;
          if (this.runCoins >= cost) {
            this.runCoins -= cost;
          } else {
            const rem = cost - this.runCoins;
            this.runCoins = 0;
            this.save.coins = Math.max(0, this.save.coins - rem);
            persistSave(this.save);
          }
        } else {
          this.showToast("Need more coins", "", 1.2);
          return false;
        }
      }

      const dur = this.getPowerDuration(type);
      this.activePowers[type] = Math.max(this.activePowers[type], dur);
      this.powerMax[type] = Math.max(this.powerMax[type], dur);

      this.audio.playPowerUp(type);
      vibrate(45);
      this.flashAlpha = 0.25;
      this.emitBurst(this.bike.x, this.bike.y - 20, 20, POWER_META[type].color);
      this.showToast(POWER_META[type].name, "reward", 1.8);

      if (type === "flare") {
        this.creatures.forEach((c) => {
          if (!c.banished && Math.abs(c.x - this.bike.x) < 420) {
            this.banishCreature(c);
          }
        });
      }
      this.syncPowerSlots();
      return true;
    }

    banishCreature(c) {
      if (c.banished) return;
      c.banished = true;
      c.banishTimer = 0.7;
      this.escapedCount++;
      this.bonusScore += 180;
      this.audio.playBanish();
      this.shake = Math.max(this.shake, 9);
      this.flashAlpha = 0.34;
      vibrate(65);
      this.emitBurst(c.x, c.y - 50, 28, "#dde7f0");
      this.addFloatText(c.x, c.y - 100, "+180 BANISHED", "#e4edf2");
    }

    addFloatText(x, y, text, color = "#e9d9a7") {
      this.floatTexts.push({ x, y, text, color, life: 1.2, maxLife: 1.2 });
    }

    emitBurst(x, y, count, color = "#e9d9a7") {
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 55 + Math.random() * 185;
        this.bursts.push({
          x, y,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp - 30,
          r: 1.5 + Math.random() * 2.8,
          life: 0.42 + Math.random() * 0.42,
          maxLife: 0.85,
          color,
        });
      }
    }

    emitDirtRoost(x, y, vxBase, intensity, blend) {
      const count = Math.min(4, Math.ceil(intensity));
      for (let i = 0; i < count; i++) {
        this.dirtRoost.push({
          x: x + (Math.random() - 0.5) * 6,
          y: y - 1,
          vx: -vxBase * (0.28 + Math.random() * 0.25) - 35 - Math.random() * 65,
          vy: -45 - Math.random() * (65 + intensity * 26),
          r: 1.4 + Math.random() * 2.6,
          life: 0.32 + Math.random() * 0.28,
          maxLife: 0.6,
          color: rgb(blend.dustColor, 0.72),
        });
      }
    }

    showToast(text, kind = "", dur = 2.0) {
      this.dom.toast.textContent = text;
      this.dom.toast.className = "show " + (kind || "");
      this.toastTimer = dur;
    }

    showBiomeBanner(biome) {
      this.dom.biomeKicker.textContent = biome.subtitle;
      this.dom.biomeTitle.textContent = biome.name;
      this.dom.biomeBanner.classList.add("show");
      this.biomeBannerTimer = 3.0;
    }

    // ============== STATE TRANSITIONS ==============
    startGame() {
      this.audio.init();
      this.audio.setPaused(false);
      this.audio.playBikeBell();
      this.resetWorld(false);
      this.state = "playing";
      this.hideAllOverlays();
      this.dom.hud.classList.remove("hidden");
      if (this.dom.controlHint) this.dom.controlHint.classList.add("show");
      this.syncPowerSlots();
      this.showBiomeBanner(BIOMES[0]);
      this.lastBiomeIdx = 0;
    }

    pauseGame() {
      if (this.state !== "playing") return;
      this.state = "paused";
      this.audio.setPaused(true);
      this.dom.pauseScreen.classList.remove("hidden");
      this.updateMuteIcons();
    }

    resumeGame() {
      if (this.state !== "paused") return;
      this.state = "playing";
      this.audio.setPaused(false);
      this.dom.pauseScreen.classList.add("hidden");
      this.lastTime = performance.now();
    }

    returnToTitle() {
      this.state = "title";
      this.audio.setPanic(0);
      this.audio.setPaused(false);
      this.hideAllOverlays();
      this.dom.hud.classList.add("hidden");
      this.dom.panicOverlay.style.opacity = "0";
      this.dom.titleScreen.classList.remove("hidden");
      this.resetWorld(true);
      this.updateTitleUI();
    }

    triggerGameOver(reason) {
      if (this.state !== "playing") return;
      this.state = "gameover";
      this.deathReason = reason;
      this.audio.playCrash();
      this.audio.setPanic(0);
      vibrate([130, 55, 160]);
      this.shake = 15;
      this.flashAlpha = 0.4;
      this.dom.panicOverlay.style.opacity = "0";
      this.dom.toast.classList.remove("show");
      this.dom.biomeBanner.classList.remove("show");
      if (this.dom.controlHint) this.dom.controlHint.classList.remove("show");

      const finalScore = Math.floor(this.score);
      const isNewBest = finalScore > this.save.bestScore;
      this.save.totalRuns++;
      this.save.coins += this.runCoins;
      this.save.totalEscapes += this.escapedCount;
      if (finalScore > this.save.bestScore) this.save.bestScore = finalScore;
      if (this.distMeters > this.save.bestDist) this.save.bestDist = this.distMeters;

      this.save.board.push({
        name: (this.save.name || "Traveler").trim() || "Traveler",
        score: finalScore,
        dist: this.distMeters,
        coins: this.runCoins,
        escaped: this.escapedCount,
        biome: this.furthestBiomeName,
        date: new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      });
      this.save.board.sort((a, b) => b.score - a.score);
      this.save.board = this.save.board.slice(0, 10);
      persistSave(this.save);

      document.getElementById("go-reason").textContent = reason;
      document.getElementById("go-score").textContent = finalScore.toLocaleString();
      document.getElementById("go-dist").textContent = `${this.distMeters}m`;
      document.getElementById("go-coins").textContent = this.runCoins;
      document.getElementById("go-escaped").textContent = this.escapedCount;
      document.getElementById("go-biome").textContent = this.furthestBiomeName.replace("Whisper ", "").replace("Silent ", "").replace("Ashen ", "").replace("Hollow ", "");
      document.getElementById("go-best-badge").classList.toggle("hidden", !isNewBest);

      setTimeout(() => {
        if (this.state === "gameover") {
          this.dom.hud.classList.add("hidden");
          this.dom.gameoverScreen.classList.remove("hidden");
        }
      }, 460);
    }

    hideAllOverlays() {
      this.dom.titleScreen.classList.add("hidden");
      this.dom.pauseScreen.classList.add("hidden");
      this.dom.gameoverScreen.classList.add("hidden");
      this.dom.boardScreen.classList.add("hidden");
      this.dom.upgradesScreen.classList.add("hidden");
    }

    toggleMute() {
      this.audio.init();
      this.save.muted = !this.save.muted;
      this.audio.setMuted(this.save.muted);
      persistSave(this.save);
      this.updateMuteIcons();
    }

    updateMuteIcons() {
      this.dom.soundOn.classList.toggle("hidden", this.save.muted);
      this.dom.soundOff.classList.toggle("hidden", !this.save.muted);
      if (this.dom.pauseMute) this.dom.pauseMute.textContent = this.save.muted ? "Off" : "On";
    }

    updateTitleUI() {
      this.dom.titleBest.textContent = this.save.bestScore.toLocaleString();
      this.dom.titleCoins.textContent = this.save.coins.toLocaleString();
      this.dom.titleRuns.textContent = this.save.totalRuns;
    }

    openBoard() {
      this.dom.riderName.value = this.save.name || "Traveler";
      document.getElementById("st-best").textContent = this.save.bestScore.toLocaleString();
      document.getElementById("st-dist").textContent = `${this.save.bestDist}m`;
      document.getElementById("st-bank").textContent = this.save.coins.toLocaleString();
      document.getElementById("st-escapes").textContent = this.save.totalEscapes;

      if (!this.save.board.length) {
        this.dom.boardContainer.innerHTML = `<div class="board-empty">No journeys recorded yet. Hit the trail!</div>`;
      } else {
        const rows = this.save.board.map((r, i) => `
          <tr class="${i === 0 ? "top1" : ""}">
            <td>#${i + 1}</td>
            <td>${escapeHtml(r.name)}</td>
            <td><strong>${Number(r.score).toLocaleString()}</strong></td>
            <td>${r.dist}m</td>
            <td>${r.coins}</td>
            <td>${escapeHtml(r.biome)}</td>
          </tr>
        `).join("");
        this.dom.boardContainer.innerHTML = `
          <table class="board-table">
            <thead>
              <tr><th>Rank</th><th>Rider</th><th>Score</th><th>Dist</th><th>Coins</th><th>Terrain</th></tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        `;
      }
      this.dom.gameoverScreen.classList.add("hidden");
      this.dom.boardScreen.classList.remove("hidden");
    }

    openUpgrades() {
      this.dom.upgBank.textContent = this.save.coins.toLocaleString();
      this.dom.upgList.innerHTML = "";
      UPGRADES.forEach((u) => {
        const lvl = this.save.upgrades[u.id] || 0;
        const maxed = lvl >= u.max;
        const cost = u.baseCost + lvl * u.step;
        const canBuy = !maxed && this.save.coins >= cost;
        const card = document.createElement("div");
        card.className = "upg-card";
        const pips = Array.from({ length: u.max }, (_, i) => `<span class="upg-pip ${i < lvl ? "on" : ""}"></span>`).join("");
        card.innerHTML = `
          <div>
            <div class="upg-title">${u.title}</div>
            <div class="upg-desc">${u.desc}</div>
          </div>
          <div class="upg-foot">
            <div class="upg-pips">${pips}</div>
            <button class="btn btn-sm" ${canBuy ? "" : "disabled"} style="${!canBuy ? "opacity:0.42;" : ""}">${maxed ? "Max" : cost + " Coins"}</button>
          </div>
        `;
        card.querySelector("button").addEventListener("click", () => {
          if (maxed || this.save.coins < cost) return;
          this.audio.init();
          this.save.coins -= cost;
          this.save.upgrades[u.id] = lvl + 1;
          persistSave(this.save);
          this.audio.playPowerUp("shield");
          this.openUpgrades();
          this.updateTitleUI();
        });
        this.dom.upgList.appendChild(card);
      });
      this.dom.upgradesScreen.classList.remove("hidden");
    }

    shareScore() {
      const text = `I rode ${this.distMeters}m off-road through ${this.furthestBiomeName} in Hollow Ride and scored ${Math.floor(this.score).toLocaleString()} points (escaped ${this.escapedCount} shadow creatures)!`;
      if (window.AndroidBridge && typeof window.AndroidBridge.share === "function") {
        window.AndroidBridge.share("Hollow Ride Score", text);
      } else if (navigator.share) {
        navigator.share({ title: "Hollow Ride", text }).catch(() => {});
      } else if (navigator.clipboard) {
        navigator.clipboard.writeText(text).then(() => this.showToast("Score copied!", "reward", 1.8));
      }
    }

    syncPowerSlots() {
      const bankTotal = this.save.coins + this.runCoins;
      ["shield", "dash", "flare"].forEach((t) => {
        const cnt = this.charges[t] || 0;
        const slot = document.getElementById("slot-" + t);
        const cntEl = document.getElementById("cnt-" + t);
        const costEl = document.getElementById("cost-" + t);
        cntEl.textContent = cnt;
        cntEl.classList.toggle("hidden", cnt === 0);
        costEl.classList.toggle("hidden", cnt > 0);
        slot.classList.toggle("active-glow", this.activePowers[t] > 0);
        slot.classList.toggle("ready", cnt > 0);
        slot.classList.toggle("locked", cnt === 0 && bankTotal < POWER_META[t].cost);
      });
    }

    // ============== INPUT & EVENTS ==============
    bindEvents() {
      window.addEventListener("resize", () => this.resize());

      window.addEventListener("keydown", (e) => {
        if (e.target && e.target.tagName === "INPUT") return;
        const k = e.key.toLowerCase();
        if (k === "arrowright" || k === "d") {
          this.keys.gas = true;
        } else if (k === "arrowleft" || k === "a") {
          this.keys.brake = true;
        } else if (k === " " || k === "arrowup" || k === "w") {
          e.preventDefault();
          if (this.state === "title") this.startGame();
          else if (this.state === "playing") {
            if (!this.keys.jump) this.bike.jumpBuf = 0.16;
            this.keys.jump = true;
          }
        } else if (k === "1" && this.state === "playing") {
          this.activatePower("shield");
        } else if (k === "2" && this.state === "playing") {
          this.activatePower("dash");
        } else if (k === "3" && this.state === "playing") {
          this.activatePower("flare");
        } else if (k === "p" || k === "escape") {
          if (this.state === "playing") this.pauseGame();
          else if (this.state === "paused") this.resumeGame();
        } else if (k === "m") {
          this.toggleMute();
        } else if (k === "enter" && this.state === "gameover") {
          this.startGame();
        }
      });

      window.addEventListener("keyup", (e) => {
        const k = e.key.toLowerCase();
        if (k === "arrowright" || k === "d") this.keys.gas = false;
        if (k === "arrowleft" || k === "a") this.keys.brake = false;
        if (k === " " || k === "arrowup" || k === "w") this.keys.jump = false;
      });

      const bindHold = (id, onDown, onUp) => {
        const el = document.getElementById(id);
        if (!el) return;
        const start = (ev) => { ev.preventDefault(); ev.stopPropagation(); this.audio.init(); el.classList.add("pressed"); onDown(); };
        const end = (ev) => { ev.preventDefault(); el.classList.remove("pressed"); onUp(); };
        el.addEventListener("pointerdown", start);
        el.addEventListener("pointerup", end);
        el.addEventListener("pointercancel", end);
        el.addEventListener("pointerleave", end);
      };

      bindHold("btn-brake", () => { this.touch.brake = true; }, () => { this.touch.brake = false; });
      bindHold("btn-gas",   () => { this.touch.gas = true; },   () => { this.touch.gas = false; });
      bindHold("btn-jump",  () => { this.touch.jump = true; this.bike.jumpBuf = 0.16; }, () => { this.touch.jump = false; });

      ["shield", "dash", "flare"].forEach((t) => {
        document.getElementById("slot-" + t).addEventListener("click", (e) => {
          e.stopPropagation();
          if (this.state === "playing") this.activatePower(t);
        });
      });

      document.getElementById("btn-play").addEventListener("click", () => this.startGame());
      document.getElementById("btn-retry").addEventListener("click", () => this.startGame());
      document.getElementById("btn-restart").addEventListener("click", () => this.startGame());
      document.getElementById("btn-resume").addEventListener("click", () => this.resumeGame());
      document.getElementById("btn-quit").addEventListener("click", () => this.returnToTitle());
      document.getElementById("btn-go-title").addEventListener("click", () => this.returnToTitle());
      document.getElementById("btn-pause").addEventListener("click", () => this.pauseGame());
      document.getElementById("btn-mute").addEventListener("click", () => this.toggleMute());
      document.getElementById("btn-pause-mute").addEventListener("click", () => this.toggleMute());
      document.getElementById("btn-board").addEventListener("click", () => this.openBoard());
      document.getElementById("btn-go-board").addEventListener("click", () => this.openBoard());
      document.getElementById("btn-board-close").addEventListener("click", () => {
        this.dom.boardScreen.classList.add("hidden");
        if (this.state === "gameover") this.dom.gameoverScreen.classList.remove("hidden");
        this.updateTitleUI();
      });
      document.getElementById("btn-upgrades").addEventListener("click", () => this.openUpgrades());
      document.getElementById("btn-upg-close").addEventListener("click", () => {
        this.dom.upgradesScreen.classList.add("hidden");
        this.updateTitleUI();
      });
      document.getElementById("btn-share").addEventListener("click", () => this.shareScore());

      this.dom.riderName.addEventListener("change", () => {
        this.save.name = this.dom.riderName.value.trim() || "Traveler";
        persistSave(this.save);
      });

      window.HollowRideApp = {
        onHostPause: () => {
          if (this.state === "playing") this.pauseGame();
          this.audio.setPaused(true);
        },
        onHostResume: () => {
          if (this.state === "playing") this.audio.setPaused(false);
        },
        onBackPressed: () => {
          if (!this.dom.boardScreen.classList.contains("hidden")) {
            this.dom.boardScreen.classList.add("hidden");
            if (this.state === "gameover") this.dom.gameoverScreen.classList.remove("hidden");
            return true;
          }
          if (!this.dom.upgradesScreen.classList.contains("hidden")) {
            this.dom.upgradesScreen.classList.add("hidden");
            return true;
          }
          if (this.state === "playing") {
            this.pauseGame();
            return true;
          }
          if (this.state === "paused") {
            this.resumeGame();
            return true;
          }
          return false;
        },
      };
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      this.w = Math.max(320, rect.width || window.innerWidth);
      this.h = Math.max(240, rect.height || window.innerHeight);
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.round(this.w * this.dpr);
      this.canvas.height = Math.round(this.h * this.dpr);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }

    // ============== MAIN LOOP ==============
    loop(now) {
      const dt = Math.min(0.04, Math.max(0.001, (now - this.lastTime) / 1000));
      this.lastTime = now;
      this.elapsed += dt;

      if (this.state === "playing" || this.state === "title") {
        this.update(dt, this.state === "title");
      } else if (this.state === "gameover") {
        this.updateParticles(dt);
        this.shake *= 0.9;
        this.flashAlpha *= 0.9;
      }

      this.render();
      requestAnimationFrame((t) => this.loop(t));
    }

    // ============== SUB-STEPPED DUAL-SUSPENSION MTB PHYSICS ==============
    stepBikePhysics(dt, isTitle, wantingGas, wantingBrake, isDash, isShield, blend) {
      const b = this.bike;
      const cosA = Math.cos(b.angle);
      const sinA = Math.sin(b.angle);

      const wasGrounded = b.grounded;
      const prevAirTime = b.airTime;
      const prevAirSpin = b.airSpinAccum;

      // Gravity
      const GRAVITY = 960;
      let ax = 0;
      let ay = GRAVITY;
      let alpha = 0;

      // Evaluate independent spring-damper wheel contacts (Rear + Front!)
      const evalWheel = (anchorX, currentComp, currentCompV, isRear) => {
        // Axle world position at rest + current travel
        const localY = REST_WHEEL_Y - currentComp;
        const wx = b.x + anchorX * cosA - localY * sinA;
        const wy = b.y + anchorX * sinA + localY * cosA;
        const restWx = b.x + anchorX * cosA - REST_WHEEL_Y * sinA;
        const restWy = b.y + anchorX * sinA + REST_WHEEL_Y * cosA;

        const gY = this.getTerrainY(wx);
        const norm = this.getTerrainNormal(wx);

        // Penetration relative to REST wheel position so spring works smoothly through full stroke
        const pen = (restWy + WHEEL_R) - gY;
        const grounded = pen >= -SUSP_DROOP_MAX;

        let targetComp = clamp(pen, -SUSP_DROOP_MAX, SUSP_TRAVEL_MAX);
        if (!grounded) {
          // Smooth droop extension in mid-air!
          targetComp = -SUSP_DROOP_MAX * 0.72;
        }

        // Visual & physical wheel spring-damper travel tracking
        const newCompV = (targetComp - currentComp) / Math.max(0.008, dt);
        const smoothCompV = currentCompV + (newCompV - currentCompV) * clamp(dt * 26, 0, 1);
        const smoothComp = currentComp + (targetComp - currentComp) * clamp(dt * (grounded ? 34 : 11), 0, 1);

        let fNormal = 0;
        let onGround = pen > 0;

        if (onGround) {
          // Vertical velocity of this wheel point on chassis
          const vxPt = b.vx - b.omega * (anchorX * sinA + REST_WHEEL_Y * cosA);
          const vyPt = b.vy + b.omega * (anchorX * cosA - REST_WHEEL_Y * sinA);
          const vIntoGround = vyPt * (-norm.ny) + vxPt * (-norm.nx);

          fNormal = Math.max(0, SUSP_K * pen + SUSP_C * vIntoGround);
          // Clamp bottom-out cushion so big landings feel ultra-juicy, never explosive
          if (pen > SUSP_TRAVEL_MAX) {
            fNormal += (pen - SUSP_TRAVEL_MAX) * 140;
          }
          fNormal = Math.min(fNormal, 3200);

          ax += norm.nx * fNormal;
          ay += norm.ny * fNormal;

          // Torque about chassis center of mass
          const rx = wx - b.x;
          const ry = wy - b.y;
          alpha += (rx * (norm.ny * fNormal) - ry * (norm.nx * fNormal)) * 0.00058;

          // Tire tangential drive / brake traction
          const vTang = b.vx * norm.tx + b.vy * norm.ty;
          const maxSpd = isDash ? 580 : (isTitle ? 215 : 445);
          if (isRear) {
            if (isDash) {
              const drive = Math.max(0, (maxSpd - vTang) * 4.2) + 460;
              ax += norm.tx * drive;
              ay += norm.ty * drive;
              alpha -= 2.4; // subtle heroic wheelie kick!
            } else if (wantingGas || isTitle) {
              const torque = vTang < maxSpd ? (isTitle ? 240 : 410) * (1 - clamp(vTang / (maxSpd * 1.15), 0, 0.72)) : 0;
              ax += norm.tx * torque;
              ay += norm.ty * torque;
              if (vTang < 260 && !isTitle) alpha -= 2.2; // authentic MTB acceleration squat & lift!
            } else if (wantingBrake) {
              if (vTang > 25) {
                ax -= norm.tx * 420;
                ay -= norm.ty * 420;
              } else if (vTang > -130) {
                ax -= norm.tx * 210;
                ay -= norm.ty * 210;
              }
            } else {
              // Gentle natural rolling drag (feels silky smooth on coasts!)
              ax -= norm.tx * vTang * 0.32;
            }
          } else if (wantingBrake) {
            // Front brake adds crisp stopping & realistic front-fork dive!
            const fBrake = vTang > 15 ? 360 : 0;
            ax -= norm.tx * fBrake;
            ay -= norm.ty * fBrake;
            if (fBrake > 0) alpha += 2.6;
          }

          // Kick up lush off-road dirt/snow/dust spray!
          if (!isTitle && isRear && (Math.abs(vTang) > 130) && (wantingGas || wantingBrake || isDash) && Math.random() < (isDash ? 0.85 : 0.42)) {
            this.emitDirtRoost(wx - 4, gY, Math.max(120, Math.abs(vTang)), isDash ? 3 : 1, blend);
          }
        }

        return { onGround, comp: clamp(smoothComp, -SUSP_DROOP_MAX, SUSP_TRAVEL_MAX), compV: smoothCompV, groundAngle: norm.angle, wx, gY };
      };

      const rear = evalWheel(REAR_ANCHOR_X, b.rearComp, b.rearCompV, true);
      const front = evalWheel(FRONT_ANCHOR_X, b.frontComp, b.frontCompV, false);

      b.rearComp = rear.comp;
      b.rearCompV = rear.compV;
      b.frontComp = front.comp;
      b.frontCompV = front.compV;
      b.rearGrounded = rear.onGround;
      b.frontGrounded = front.onGround;
      b.grounded = rear.onGround || front.onGround;

      // Ground angular stabilization (makes riding feel effortless & super smooth!)
      if (b.grounded) {
        const slopeAng = rear.onGround && front.onGround
          ? Math.atan2(front.gY - rear.gY, front.wx - rear.wx)
          : (rear.onGround ? rear.groundAngle : front.groundAngle);
        const diff = normAngle(slopeAng - b.angle);
        alpha += diff * (rear.onGround && front.onGround ? 14 : 6);
        b.omega *= Math.exp(-dt * (rear.onGround && front.onGround ? 9.5 : 5.2));
      } else {
        // Classic Mountain Bike Extreme air control!
        // BRAKE = lean back / backflip, GAS = lean forward / frontflip
        if (!isTitle) {
          if (wantingBrake) alpha -= 12.5;
          else if (wantingGas) alpha += 11.2;
          else {
            // Gentle forgiving auto-level when coasting in mid-air
            const gentleDiff = normAngle(0 - b.angle);
            alpha += gentleDiff * 2.8;
          }
        } else {
          alpha += normAngle(0 - b.angle) * 5.0;
        }
        b.omega *= Math.exp(-dt * 2.4);
      }

      // Bunny-Hop jump pop (spring-loaded off both wheels!)
      if (!isTitle && b.jumpBuf > 0 && b.coyote > 0) {
        b.vy = Math.min(b.vy, -460) - 18;
        b.y -= 6;
        b.rearComp = -SUSP_DROOP_MAX * 0.65;
        b.frontComp = -SUSP_DROOP_MAX * 0.65;
        b.grounded = false;
        b.coyote = 0;
        b.jumpBuf = 0;
        b.riderBobV = -28;
        this.audio.playJump();
        this.emitDirtRoost(rear.wx, rear.gY, Math.max(100, b.vx), 4, blend);
        vibrate(20);
      }

      // Integrate velocity & position
      b.vx += ax * dt;
      b.vy += ay * dt;
      b.omega = clamp(b.omega + alpha * dt, -5.8, 5.8);

      // Gentle air drag
      b.vx = clamp(b.vx * Math.exp(-dt * 0.08), -150, isDash ? 660 : 540);
      b.vy = clamp(b.vy, -760, 860);

      b.x += b.vx * dt;
      b.y += b.vy * dt;
      const dAng = b.omega * dt;
      b.angle += dAng;

      // Hard safety floor so wheels can NEVER tunnel through steep terrain on low-end phones
      const centerGY = this.getTerrainY(b.x);
      const minChassisY = centerGY - (WHEEL_R + 7);
      if (b.y > minChassisY) {
        b.y = minChassisY;
        if (b.vy > 0) b.vy *= -0.15;
      }

      // Coyote & Jump Buffer timers
      if (b.grounded) b.coyote = 0.14;
      else b.coyote = Math.max(0, b.coyote - dt);
      if (b.jumpBuf > 0) b.jumpBuf -= dt;

      // Track air time, flips, and smooth landings!
      if (!b.grounded) {
        b.airTime += dt;
        b.airSpinAccum += dAng;
      } else {
        if (!wasGrounded && prevAirTime > 0.35) {
          const impact = Math.min(1, prevAirTime / 1.1);
          this.audio.playLand(impact);
          b.riderBobV += 55 + impact * 90;
          this.emitDirtRoost(rear.wx, rear.gY, Math.max(150, Math.abs(b.vx)), 4, blend);

          if (!isTitle) {
            // Check clean flip bonuses!
            const flips = Math.floor(Math.abs(prevAirSpin) / (Math.PI * 1.55));
            const landTilt = Math.abs(normAngle(b.angle - rear.groundAngle));
            if (flips >= 1 && landTilt < 1.25) {
              const label = prevAirSpin < 0 ? (flips > 1 ? `×${flips} BACKFLIP` : "BACKFLIP") : (flips > 1 ? `×${flips} FRONTFLIP` : "FRONTFLIP");
              const pts = flips * 220;
              this.bonusScore += pts;
              this.audio.playPowerUp("flare");
              this.addFloatText(b.x, b.y - 78, `+${pts} ${label}`, "#f5e6be");
              vibrate(45);
            } else if (prevAirTime > 0.72 && landTilt < 0.34) {
              this.bonusScore += 60;
              this.addFloatText(b.x, b.y - 72, "+60 SMOOTH LAND", "#d8e6f0");
            }
          }
        }

        // Forgiving flip-crash check (only if truly upside down > 122°)
        const relTilt = Math.abs(normAngle(b.angle - (rear.onGround ? rear.groundAngle : front.groundAngle)));
        if (!isTitle && relTilt > 2.13 && b.vy > 40) {
          if (isShield) {
            // Spirit Shield springs you cleanly upright!
            b.angle = rear.groundAngle;
            b.omega = 0;
            b.vy = -340;
            this.flashAlpha = 0.3;
            this.emitBurst(b.x, b.y, 18, "#c8e7f5");
            this.addFloatText(b.x, b.y - 68, "SAVED BY SHIELD", "#c8e7f5");
          } else {
            this.triggerGameOver("Tumbled on the trail");
            return false;
          }
        }

        b.airTime = 0;
        b.airSpinAccum = 0;
      }

      // Soft chassis->rider spring absorb (boy & girl visibly float slightly with big bumps!)
      const suspAccel = (b.rearCompV + b.frontCompV) * 0.5;
      b.riderBobV += (-b.riderBob * 52 - b.riderBobV * 9.5 + suspAccel * 0.08) * dt;
      b.riderBob = clamp(b.riderBob + b.riderBobV * dt, -5.5, 5.5);

      b.wheelAngle += (b.vx / WHEEL_R) * dt;
      b.pedalPhase += (Math.max(0, b.vx) / 52) * dt * (wantingGas || isTitle ? 1.15 : 0.35);

      return true;
    }

    update(dt, isTitle) {
      this.worldTime += dt;
      const b = this.bike;
      const { idx: biomeIdx, blend } = this.getBiomeBlendAt(b.x);
      this.audio.setBiomeTone(blend.toneMult);

      if (!isTitle && biomeIdx !== this.lastBiomeIdx) {
        this.lastBiomeIdx = biomeIdx;
        this.furthestBiomeName = BIOMES[biomeIdx].name;
        this.showBiomeBanner(BIOMES[biomeIdx]);
      }

      if (!isTitle) {
        Object.keys(this.activePowers).forEach((k) => {
          if (this.activePowers[k] > 0) this.activePowers[k] = Math.max(0, this.activePowers[k] - dt);
        });
      }

      const isDash = this.activePowers.dash > 0;
      const isShield = this.activePowers.shield > 0;
      const isFlare = this.activePowers.flare > 0;
      const isMagnet = this.activePowers.magnet > 0;
      const wantingGas = !isTitle && (this.keys.gas || this.touch.gas);
      const wantingBrake = !isTitle && (this.keys.brake || this.touch.brake);

      // Fixed sub-stepping at 120Hz for rock-solid, buttery-smooth suspension physics!
      const SUB = 3;
      const subDt = dt / SUB;
      for (let s = 0; s < SUB; s++) {
        const alive = this.stepBikePhysics(subDt, isTitle, wantingGas, wantingBrake, isDash, isShield, blend);
        if (!alive) return;
      }

      // Softly fade control hint once player has started riding
      if (this.hintTimer > 0) {
        this.hintTimer -= dt;
        if (this.hintTimer <= 0 || (wantingGas && this.distMeters > 45)) {
          this.hintTimer = 0;
          if (this.dom.controlHint) this.dom.controlHint.classList.remove("show");
        }
      }

      // Trailing ribbons anchored to boy collar & girl hair (including rider suspension bob!)
      const cosA = Math.cos(b.angle), sinA = Math.sin(b.angle);
      const localToWorld = (lx, ly) => ({
        x: b.x + lx * cosA - ly * sinA,
        y: b.y + lx * sinA + ly * cosA,
      });
      const scarfAnchor = localToWorld(-1.5, -24 + b.riderBob);
      this.updateRibbon(b.scarfPts, scarfAnchor.x, scarfAnchor.y, Math.max(40, b.vx), dt, 1.0);
      const hairAnchor = localToWorld(-27.5, -34 + b.riderBob);
      this.updateRibbon(b.hairPts, hairAnchor.x, hairAnchor.y, Math.max(40, b.vx) * 1.05, dt, 0.9);

      b.blinkTimer -= dt;
      if (b.blinkTimer < -0.14) b.blinkTimer = 2.4 + Math.random() * 3.5;

      // Distance & Score
      if (!isTitle) {
        const m = Math.max(0, Math.floor((b.x - 180) / PIXELS_PER_METER));
        if (m > this.distMeters) this.distMeters = m;
        this.score = this.distMeters * 2 + this.bonusScore + this.runCoins * 10;
      }

      if (this.comboTimer > 0) {
        this.comboTimer -= dt;
        if (this.comboTimer <= 0) this.coinCombo = 0;
      }

      this.populateWorld(b.x + this.w * 1.8, isTitle);

      // Coins collection & magnet pull
      const magnetRange = (isMagnet || isFlare) ? 290 : (66 + (this.save.upgrades.magnet || 0) * 34);
      for (let i = this.coins.length - 1; i >= 0; i--) {
        const c = this.coins[i];
        if (c.x < b.x - 420 || c.taken) { this.coins.splice(i, 1); continue; }
        const dx = b.x - c.x;
        const dy = (b.y - 20) - c.y;
        const d = Math.hypot(dx, dy);
        if (d < magnetRange) {
          const pull = (isMagnet || isFlare) ? 640 : 300;
          c.x += (dx / Math.max(1, d)) * pull * dt;
          c.y += (dy / Math.max(1, d)) * pull * dt;
        }
        if (d < 46 && !isTitle) {
          c.taken = true;
          this.runCoins += isMagnet ? 2 : 1;
          this.coinCombo++;
          this.comboTimer = 1.8;
          this.bonusScore += this.coinCombo >= 5 ? 10 : 0;
          this.audio.playCoin();
          this.emitBurst(c.x, c.y, 6, "#e9d9a7");
          if (this.coinCombo === 5 || this.coinCombo === 10) {
            this.addFloatText(c.x, c.y - 18, `×${this.coinCombo} STREAK`, "#e9d9a7");
          }
          this.syncPowerSlots();
        }
      }

      // Power Orbs
      for (let i = this.orbs.length - 1; i >= 0; i--) {
        const o = this.orbs[i];
        if (o.x < b.x - 320 || o.taken) { this.orbs.splice(i, 1); continue; }
        if (Math.hypot(b.x - o.x, (b.y - 22) - o.y) < 54 && !isTitle) {
          o.taken = true;
          this.activatePower(o.type, true);
        }
      }

      // Random Shadow Creatures (ZERO road breakers — creatures are the exciting threat!)
      let maxThreat = 0;
      if (!isTitle) {
        this.creatureTimer -= dt;
        if (this.creatureTimer <= 0 && this.creatures.length === 0) {
          this.spawnCreature();
          this.creatureTimer = 14 + Math.random() * 11;
        }
      }

      for (let i = this.creatures.length - 1; i >= 0; i--) {
        const cr = this.creatures[i];
        cr.phase += dt * 4.8;
        if (cr.banished) {
          cr.banishTimer -= dt;
          if (cr.banishTimer <= 0) this.creatures.splice(i, 1);
          continue;
        }
        cr.life -= dt;
        const gy = this.getTerrainY(cr.x);

        if (cr.type === "stalker") {
          const chaseSpeed = Math.max(200, b.vx + 18) + Math.sin(cr.phase * 0.45) * 60 - (isDash ? 220 : 0) - (isFlare ? 130 : 0);
          cr.x += chaseSpeed * dt;
          cr.y = gy;
          const distBehind = b.x - cr.x;
          if (distBehind < 430 && distBehind > -40) {
            maxThreat = Math.max(maxThreat, 1 - Math.max(0, distBehind - 60) / 390);
          }
          if (distBehind < 44 && distBehind > -32 && Math.abs((b.y - 14) - (cr.y - 44)) < 58) {
            if (isShield || isDash || isFlare) this.banishCreature(cr);
            else { this.triggerGameOver("Caught by the Shadow Stalker"); return; }
          }
          if (cr.life <= 0 || distBehind > this.w * 0.85) {
            if (!cr.passed) {
              cr.passed = true;
              this.escapedCount++;
              this.bonusScore += 120;
              this.audio.playEscape();
              this.addFloatText(b.x, b.y - 95, "+120 ESCAPED", "#dce8f2");
              this.showToast("Outran the shadow", "reward", 1.8);
            }
            this.creatures.splice(i, 1);
          }
        } else if (cr.type === "watcher") {
          cr.x -= (isFlare ? -60 : 42) * dt;
          cr.y = gy;
          if (Math.abs(cr.x - b.x) < 520) {
            maxThreat = Math.max(maxThreat, 1 - Math.abs(cr.x - b.x) / 520);
          }
          if (Math.abs(b.x - cr.x) < 42 && (b.y + 18) > cr.y - 76) {
            if (isShield || isDash || isFlare) this.banishCreature(cr);
            else { this.triggerGameOver("Claimed by the Shadow Watcher"); return; }
          }
          if (cr.x < b.x - 280) {
            if (!cr.passed) {
              cr.passed = true;
              this.escapedCount++;
              this.bonusScore += 100;
              this.audio.playEscape();
              this.addFloatText(b.x, b.y - 95, "+100 EVADED", "#dce8f2");
            }
            this.creatures.splice(i, 1);
          }
        } else {
          const targetX = b.x + 12;
          cr.x += (Math.max(120, b.vx * 0.78) + Math.sign(targetX - cr.x) * 80) * dt;
          const diveY = gy - 98 + Math.sin(cr.phase * 0.9) * 56;
          cr.y += (diveY - cr.y) * Math.min(1, dt * 3.0);
          const dist = Math.hypot(b.x - cr.x, (b.y - 24) - cr.y);
          if (dist < 420) maxThreat = Math.max(maxThreat, 1 - dist / 420);
          if (dist < 46) {
            if (isShield || isDash || isFlare) this.banishCreature(cr);
            else { this.triggerGameOver("Taken by the Night Wraith"); return; }
          }
          if (cr.life <= 0) {
            this.escapedCount++;
            this.bonusScore += 110;
            this.audio.playEscape();
            this.addFloatText(b.x, b.y - 95, "+110 EVADED", "#dce8f2");
            this.creatures.splice(i, 1);
          }
        }
      }

      const pTarget = Math.min(1, maxThreat * 1.15);
      this.panic += (pTarget - this.panic) * Math.min(1, dt * (pTarget > this.panic ? 3.5 : 1.4));
      b.girlLookBack += ((this.panic > 0.25 ? 1 : 0) - b.girlLookBack) * Math.min(1, dt * 6);
      this.audio.setPanic(isTitle ? 0 : this.panic);
      this.audio.update(dt, Math.min(1, Math.abs(b.vx) / 460), b.grounded, !isTitle);

      for (let i = this.crows.length - 1; i >= 0; i--) {
        const c = this.crows[i];
        if (!c.flying && Math.abs(c.x - b.x) < 230) {
          c.flying = true;
          c.vx = 130 + Math.random() * 140;
          c.vy = -100 - Math.random() * 110;
        }
        if (c.flying) {
          c.x += c.vx * dt;
          c.y += c.vy * dt;
          c.flap += dt * 15;
        }
        if (c.x < b.x - 420 || c.y < -200) this.crows.splice(i, 1);
      }

      this.updateParticles(dt);

      // Silky damped MTB camera lookahead + subtle speed zoom out so upcoming hills are easy to read!
      const speedRatio = clamp(Math.abs(b.vx) / 480, 0, 1);
      const lookAhead = this.w * (isTitle ? 0.16 : (0.24 + speedRatio * 0.08));
      const targetCamX = b.x - lookAhead;
      const targetCamY = b.y - this.h * 0.58;
      this.camX += (targetCamX - this.camX) * Math.min(1, dt * 7.2);
      this.camY += (targetCamY - this.camY) * Math.min(1, dt * 4.8);
      const targetZoom = 1.02 + this.panic * 0.05 - speedRatio * 0.09 - (isDash ? 0.04 : 0);
      this.camZoom += (targetZoom - this.camZoom) * Math.min(1, dt * 3.0);

      this.shake *= Math.pow(0.08, dt);
      this.flashAlpha = Math.max(0, this.flashAlpha - dt * 1.1);

      if (!isTitle) {
        this.dom.hudScore.textContent = Math.floor(this.score).toLocaleString();
        this.dom.hudDist.textContent = `${this.distMeters}m`;
        this.dom.hudCoins.textContent = this.runCoins;
        this.renderActivePowerBars();
        this.syncPowerSlots();

        const beatPulse = this.panic > 0.1 ? (0.5 + 0.5 * Math.sin(this.worldTime * (6 + this.panic * 9))) : 0;
        this.dom.panicOverlay.style.opacity = String(Math.min(0.88, this.panic * (0.55 + beatPulse * 0.4)));
      }

      if (this.biomeBannerTimer > 0) {
        this.biomeBannerTimer -= dt;
        if (this.biomeBannerTimer <= 0) this.dom.biomeBanner.classList.remove("show");
      }
      if (this.toastTimer > 0) {
        this.toastTimer -= dt;
        if (this.toastTimer <= 0) this.dom.toast.classList.remove("show");
      }
    }

    updateRibbon(pts, anchorX, anchorY, speed, dt, scale) {
      pts[0].x = anchorX;
      pts[0].y = anchorY;
      const segLen = 5.5 * scale;
      for (let i = 1; i < pts.length; i++) {
        const prev = pts[i - 1];
        const p = pts[i];
        const wind = Math.sin(this.worldTime * 11 + i * 0.9) * (3 + speed * 0.015);
        p.x -= (speed * 0.14 + 35) * dt;
        p.y += wind * dt * 6;
        const dx = p.x - prev.x;
        const dy = p.y - prev.y;
        const d = Math.hypot(dx, dy) || 1;
        p.x = prev.x + (dx / d) * segLen;
        p.y = prev.y + (dy / d) * segLen;
      }
    }

    updateParticles(dt) {
      const { blend } = this.getBiomeBlendAt(this.bike.x);
      const pType = blend.dominant.particleType;
      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i];
        p.phase += dt * 1.8;
        if (pType === "snow") {
          p.x += (-65 - Math.abs(this.bike.vx) * 0.2) * dt;
          p.y += (55 + Math.sin(p.phase) * 14) * dt;
        } else if (pType === "sand") {
          p.x += (-180 - Math.abs(this.bike.vx) * 0.28) * dt;
          p.y += (8 + Math.sin(p.phase * 2) * 16) * dt;
        } else if (pType === "smoke") {
          p.x += (-40 - Math.abs(this.bike.vx) * 0.15) * dt;
          p.y += (-32 + Math.sin(p.phase) * 8) * dt;
        } else {
          p.x += (-35 - Math.abs(this.bike.vx) * 0.12) * dt;
          p.y += (Math.sin(p.phase) * 18 - 6) * dt;
        }
        if (p.x < this.camX - 160) {
          p.x = this.camX + this.w + Math.random() * 200;
          p.y = this.camY + Math.random() * this.h;
        }
        if (p.y < this.camY - 140 || p.y > this.camY + this.h + 140) {
          p.y = pType === "smoke" ? this.camY + this.h + 20 : this.camY - 40;
          p.x = this.camX + Math.random() * (this.w + 220);
        }
      }

      for (let i = this.dirtRoost.length - 1; i >= 0; i--) {
        const d = this.dirtRoost[i];
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.vy += 380 * dt;
        d.life -= dt;
        if (d.life <= 0) this.dirtRoost.splice(i, 1);
      }

      for (let i = this.bursts.length - 1; i >= 0; i--) {
        const b = this.bursts[i];
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.vy += 120 * dt;
        b.life -= dt;
        if (b.life <= 0) this.bursts.splice(i, 1);
      }

      for (let i = this.floatTexts.length - 1; i >= 0; i--) {
        const ft = this.floatTexts[i];
        ft.y -= 36 * dt;
        ft.life -= dt;
        if (ft.life <= 0) this.floatTexts.splice(i, 1);
      }
    }

    renderActivePowerBars() {
      const container = this.dom.activePowers;
      const active = Object.keys(this.activePowers).filter((k) => this.activePowers[k] > 0);
      if (!active.length) {
        if (container.innerHTML !== "") container.innerHTML = "";
        return;
      }
      container.innerHTML = active.map((k) => {
        const pct = Math.min(100, (this.activePowers[k] / this.powerMax[k]) * 100);
        const m = POWER_META[k];
        return `
          <div class="power-bar">
            <div class="p-icon" style="width:auto;padding:0 6px;font-size:9px;font-weight:700;letter-spacing:0.08em;background:${m.color}22;color:${m.color};border:1px solid ${m.color}55;">${m.short}</div>
            <div class="p-track"><div class="p-fill" style="width:${pct}%;background:${m.color};"></div></div>
            <div class="p-time">${this.activePowers[k].toFixed(1)}s</div>
          </div>
        `;
      }).join("");
    }

    // ============== RENDERING ==============
    render() {
      const ctx = this.ctx;
      const w = this.w;
      const h = this.h;
      const { blend } = this.getBiomeBlendAt(this.bike.x);

      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, rgb(blend.skyTop));
      sky.addColorStop(0.54, rgb(blend.skyMid));
      sky.addColorStop(1, rgb(blend.skyBot));
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      // Pale Moon Disc
      const moonX = w * 0.68 - ((this.camX * 0.008) % (w * 0.2));
      const moonY = h * 0.24;
      const moonGlow = ctx.createRadialGradient(moonX, moonY, 8, moonX, moonY, h * 0.34);
      moonGlow.addColorStop(0, rgb(blend.rimColor, 0.32));
      moonGlow.addColorStop(0.32, rgb(blend.fogColor, 0.14));
      moonGlow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = moonGlow;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = rgb(blend.rimColor, 0.56);
      ctx.beginPath();
      ctx.arc(moonX, moonY, Math.min(w, h) * 0.055, 0, Math.PI * 2);
      ctx.fill();

      // Volumetric God-Rays
      ctx.save();
      ctx.fillStyle = blend.rayColor;
      for (let i = 0; i < 4; i++) {
        const rx = ((i * 390 - this.camX * 0.06) % (w + 480) + (w + 480)) % (w + 480) - 240;
        const rw = 110 + (i % 2) * 55;
        ctx.beginPath();
        ctx.moveTo(rx, 0);
        ctx.lineTo(rx + rw, 0);
        ctx.lineTo(rx + rw - 170, h);
        ctx.lineTo(rx - 220, h);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      // Parallax Hills
      this.drawParallaxLayer(0.10, h * 0.54, 92, blend.mountainFar, blend.dominant.id === "mountains");
      this.drawFogBand(h * 0.56, 110, rgb(blend.fogColor, 0.22));
      this.drawParallaxLayer(0.24, h * 0.62, 62, blend.mountainMid, blend.dominant.id === "mountains" || blend.dominant.id === "snow");
      this.drawDistantSilhouettes(blend);
      this.drawFogBand(h * 0.68, 120, rgb(blend.fogColor, 0.26));

      ctx.save();
      const sx = (Math.random() - 0.5) * this.shake;
      const sy = (Math.random() - 0.5) * this.shake;
      ctx.translate(w * 0.5 + sx, h * 0.5 + sy);
      ctx.scale(this.camZoom, this.camZoom);
      ctx.translate(-w * 0.5 - this.camX, -h * 0.5 - this.camY);

      this.drawWorldProps(blend);
      this.drawOffRoadTerrain(blend);
      this.drawLanternBeam();
      this.drawCrows();
      this.drawCoins();
      this.drawOrbs();
      this.drawCreatures();
      this.drawDirtRoost();
      this.drawBikeAndRiders(blend);
      this.drawParticles(blend);
      this.drawBursts();
      this.drawFloatTexts();

      ctx.restore();

      this.drawFogBand(h * 0.90, 90, rgb(blend.fogColor, 0.14));

      if (this.grain) {
        ctx.save();
        ctx.globalAlpha = 0.7;
        ctx.fillStyle = this.grain;
        ctx.translate((this.elapsed * 32) % 160, (this.elapsed * 19) % 160);
        ctx.fillRect(-160, -160, w + 320, h + 320);
        ctx.restore();
      }

      if (this.flashAlpha > 0.01) {
        ctx.fillStyle = `rgba(225, 236, 245, ${this.flashAlpha})`;
        ctx.fillRect(0, 0, w, h);
      }
    }

    drawParallaxLayer(factor, baseY, amp, color, jagged) {
      const ctx = this.ctx;
      ctx.fillStyle = rgb(color);
      ctx.beginPath();
      ctx.moveTo(0, this.h);
      const step = jagged ? 28 : 22;
      for (let sx = 0; sx <= this.w + step; sx += step) {
        const wx = sx + this.camX * factor;
        let y = baseY - Math.sin(wx * 0.0028) * amp - Math.cos(wx * 0.0067) * amp * 0.42;
        if (jagged) y -= Math.abs(Math.sin(wx * 0.011)) * amp * 0.5;
        ctx.lineTo(sx, y);
      }
      ctx.lineTo(this.w, this.h);
      ctx.closePath();
      ctx.fill();
    }

    drawFogBand(y, height, color) {
      const ctx = this.ctx;
      const g = ctx.createLinearGradient(0, y - height * 0.5, 0, y + height * 0.5);
      g.addColorStop(0, "rgba(0,0,0,0)");
      g.addColorStop(0.5, color);
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, y - height * 0.5, this.w, height);
    }

    drawDistantSilhouettes(blend) {
      const ctx = this.ctx;
      const type = blend.dominant.propType;
      const spacing = 220;
      const start = Math.floor((this.camX * 0.42) / spacing) - 1;
      const end = start + Math.ceil(this.w / spacing) + 3;
      ctx.fillStyle = rgb(blend.mountainMid, 0.92);
      ctx.strokeStyle = rgb(blend.mountainMid, 0.85);

      for (let i = start; i <= end; i++) {
        const r = hash(i * 1.7);
        if (r < 0.32) continue;
        const sx = i * spacing - this.camX * 0.42 + r * 60;
        const sy = this.h * 0.69;

        if (type === "industrial") {
          const tw = 46 + r * 30, th = 95 + r * 65;
          ctx.beginPath();
          ctx.moveTo(sx - tw * 0.6, sy + 20);
          ctx.quadraticCurveTo(sx - tw * 0.25, sy - th * 0.5, sx - tw * 0.35, sy - th);
          ctx.lineTo(sx + tw * 0.35, sy - th);
          ctx.quadraticCurveTo(sx + tw * 0.25, sy - th * 0.5, sx + tw * 0.6, sy + 20);
          ctx.closePath();
          ctx.fill();
        } else if (type === "viaduct") {
          ctx.fillRect(sx - 12, sy - 90, 24, 120);
          ctx.lineWidth = 10;
          ctx.beginPath();
          ctx.arc(sx + spacing * 0.5, sy - 30, spacing * 0.48, Math.PI, 0);
          ctx.stroke();
        } else if (type === "desert") {
          ctx.fillRect(sx - 9, sy - 70 - r * 50, 18, 90 + r * 50);
          if (r > 0.7) {
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(sx - 28, sy - 85);
            ctx.lineTo(sx + 28, sy - 85);
            ctx.stroke();
          }
        } else if (type === "pine" || type === "rock_pine") {
          const th = 75 + r * 60;
          ctx.beginPath();
          ctx.moveTo(sx, sy - th);
          ctx.lineTo(sx - 18 - r * 8, sy + 18);
          ctx.lineTo(sx + 18 + r * 8, sy + 18);
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    drawWorldProps(blend) {
      const ctx = this.ctx;
      const spacing = 190;
      const start = Math.floor((this.camX - 240) / spacing);
      const end = Math.ceil((this.camX + this.w + 260) / spacing);
      const type = blend.dominant.propType;

      ctx.fillStyle = rgb(blend.groundColor);
      ctx.strokeStyle = rgb(blend.groundColor);

      for (let i = start; i <= end; i++) {
        const r = hash(i * 3.13 + 7);
        if (r < 0.25) continue;
        const px = i * spacing + (r - 0.5) * 90;
        const py = this.getTerrainY(px) + 6;

        if (type === "pine" || type === "rock_pine") {
          const th = 90 + r * 120;
          ctx.fillRect(px - 3, py - th * 0.45, 6, th * 0.45);
          for (let tier = 0; tier < 3; tier++) {
            const ty = py - th * (0.28 + tier * 0.22);
            const tw = (28 - tier * 6) * (0.85 + r * 0.35);
            ctx.beginPath();
            ctx.moveTo(px, ty - 48);
            ctx.lineTo(px - tw, ty);
            ctx.lineTo(px + tw, ty);
            ctx.closePath();
            ctx.fill();
          }
        } else if (type === "birch") {
          const th = 95 + r * 90;
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px + Math.sin(i) * 8, py - th);
          ctx.stroke();
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(px, py - th * 0.5);
          ctx.lineTo(px - 22, py - th * 0.72);
          ctx.moveTo(px + 2, py - th * 0.65);
          ctx.lineTo(px + 20, py - th * 0.85);
          ctx.stroke();
        } else if (type === "desert") {
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px + 8, py - 90 - r * 35);
          ctx.stroke();
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(px - 16, py - 80 - r * 30);
          ctx.lineTo(px + 30, py - 84 - r * 30);
          ctx.stroke();
        } else if (type === "industrial" || type === "viaduct") {
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px, py - 104);
          ctx.lineTo(px + 26, py - 104);
          ctx.stroke();
          const lx = px + 26, ly = py - 92;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(lx, py - 104);
          ctx.lineTo(lx, ly);
          ctx.stroke();
          const glow = ctx.createRadialGradient(lx, ly, 1, lx, ly, 38);
          glow.addColorStop(0, "rgba(244, 224, 178, 0.42)");
          glow.addColorStop(1, "rgba(244, 224, 178, 0)");
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(lx, ly, 38, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = rgb(blend.groundColor);
        }
      }
    }

    drawOffRoadTerrain(blend) {
      const ctx = this.ctx;
      const startX = Math.floor(this.camX - 120);
      const endX = Math.ceil(this.camX + this.w + 180);
      const step = 10;

      // 1) Deep soil/rock body
      ctx.beginPath();
      ctx.moveTo(startX, this.camY + this.h + 180);
      for (let x = startX; x <= endX; x += step) {
        ctx.lineTo(x, this.getTerrainY(x));
      }
      ctx.lineTo(endX, this.camY + this.h + 180);
      ctx.closePath();
      ctx.fillStyle = rgb(blend.groundColor);
      ctx.fill();

      // 2) Textured off-road top dirt/gravel/snow crust stratum (26px thick!)
      ctx.beginPath();
      for (let x = startX; x <= endX; x += step) {
        const y = this.getTerrainY(x);
        if (x === startX) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      for (let x = endX; x >= startX; x -= step) {
        const depth = 20 + Math.sin(x * 0.025) * 6 + Math.cos(x * 0.07) * 3;
        ctx.lineTo(x, this.getTerrainY(x) + depth);
      }
      ctx.closePath();
      ctx.fillStyle = rgb(blend.soilColor, 0.85);
      ctx.fill();

      // 3) Scattered embedded rocks & gravel pebbles inside off-road soil layer
      const rockStep = 44;
      const rStart = Math.floor(startX / rockStep);
      const rEnd = Math.ceil(endX / rockStep);
      ctx.fillStyle = rgb(blend.rimColor, 0.14);
      for (let i = rStart; i <= rEnd; i++) {
        const h1 = hash(i * 11.7);
        const rx = i * rockStep + (h1 - 0.5) * 28;
        const ry = this.getTerrainY(rx) + 8 + hash(i * 5.3) * 26;
        const rr = 2 + hash(i * 9.1) * 4.5;
        ctx.beginPath();
        ctx.ellipse(rx, ry, rr * 1.4, rr * 0.8, (h1 - 0.5) * 0.8, 0, Math.PI * 2);
        ctx.fill();
      }

      // 4) Off-road trail surface tufts (grass blades, pebbles, reeds, snow bumps)
      const tuftStep = 34;
      const tStart = Math.floor(startX / tuftStep);
      const tEnd = Math.ceil(endX / tuftStep);
      const tt = blend.dominant.tuftType;
      ctx.strokeStyle = rgb(blend.rimColor, 0.28);
      ctx.fillStyle = rgb(blend.rimColor, 0.24);
      ctx.lineWidth = 1.4;

      for (let i = tStart; i <= tEnd; i++) {
        const h1 = hash(i * 7.3 + 2);
        if (h1 < 0.35) continue;
        const tx = i * tuftStep + (h1 - 0.5) * 20;
        const ty = this.getTerrainY(tx);

        if (tt === "grass" || tt === "reed") {
          const bladeH = tt === "reed" ? (9 + h1 * 10) : (4 + h1 * 6);
          ctx.beginPath();
          ctx.moveTo(tx, ty + 1);
          ctx.lineTo(tx - 3, ty - bladeH);
          ctx.moveTo(tx + 2, ty + 1);
          ctx.lineTo(tx + 5, ty - bladeH * 0.8);
          ctx.stroke();
        } else if (tt === "stone") {
          ctx.beginPath();
          ctx.ellipse(tx, ty + 1, 3 + h1 * 3, 1.8, 0, 0, Math.PI * 2);
          ctx.fill();
        } else if (tt === "snow_drift") {
          ctx.beginPath();
          ctx.ellipse(tx, ty, 8 + h1 * 8, 2.2, 0, Math.PI, 0);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.moveTo(tx, ty + 1);
          ctx.lineTo(tx + (h1 - 0.5) * 8, ty - 4);
          ctx.stroke();
        }
      }

      // 5) Crisp rim highlight tracing the rough dirt surface
      ctx.beginPath();
      for (let x = startX; x <= endX; x += step) {
        const y = this.getTerrainY(x);
        if (x === startX) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = rgb(blend.rimColor, 0.42);
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }

    drawDirtRoost() {
      const ctx = this.ctx;
      for (let i = 0; i < this.dirtRoost.length; i++) {
        const d = this.dirtRoost[i];
        ctx.save();
        ctx.globalAlpha = Math.max(0, d.life / d.maxLife);
        ctx.fillStyle = d.color;
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    drawLanternBeam() {
      const ctx = this.ctx;
      const b = this.bike;
      const isFlare = this.activePowers.flare > 0;
      const lanternLvl = this.save.upgrades.lantern || 0;
      const range = (isFlare ? 560 : 300) + lanternLvl * 45;
      const spread = isFlare ? 0.56 : 0.29;
      const flicker = this.panic > 0.25 ? (0.68 + Math.random() * 0.32) : 1.0;

      const cosA = Math.cos(b.angle), sinA = Math.sin(b.angle);
      const lx = b.x + 22 * cosA - (-8) * sinA;
      const ly = b.y + 22 * sinA + (-8) * cosA;
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(b.angle);
      const grad = ctx.createRadialGradient(0, 0, 4, 0, 0, range);
      const alpha = (isFlare ? 0.34 : 0.20) * flicker;
      grad.addColorStop(0, `rgba(255, 244, 214, ${alpha})`);
      grad.addColorStop(0.5, `rgba(235, 224, 198, ${alpha * 0.4})`);
      grad.addColorStop(1, "rgba(235, 224, 198, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, range, -spread, spread);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // ============== DUAL-SUSPENSION MTB + BOY & GIRL ==============
    drawBikeAndRiders(blend) {
      const ctx = this.ctx;
      const b = this.bike;
      const isShield = this.activePowers.shield > 0;
      const isDash = this.activePowers.dash > 0;
      const isFlare = this.activePowers.flare > 0;

      if (isDash) {
        ctx.save();
        ctx.strokeStyle = "rgba(230, 240, 248, 0.46)";
        ctx.lineWidth = 2;
        for (let i = 0; i < 6; i++) {
          const wy = b.y - 44 + i * 13 + Math.sin(this.worldTime * 28 + i) * 3;
          ctx.beginPath();
          ctx.moveTo(b.x - 28, wy);
          ctx.lineTo(b.x - 28 - (45 + (i % 3) * 35), wy);
          ctx.stroke();
        }
        ctx.restore();
      }

      // World-space flowing ribbons
      this.drawRibbon(b.scarfPts, "#d7dfe6", 4.0, 0.86);
      this.drawRibbon(b.hairPts, "#090b0e", 5.2, 0.96);

      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.angle);

      // Actual dynamically suspended wheel axle positions in chassis space!
      const rwX = REAR_ANCHOR_X;
      const rwY = REST_WHEEL_Y - b.rearComp;
      const fwX = FRONT_ANCHOR_X;
      const fwY = REST_WHEEL_Y - b.frontComp;

      // Ground contact shadow
      if (b.grounded) {
        ctx.fillStyle = "rgba(0,0,0,0.44)";
        ctx.beginPath();
        ctx.ellipse(0, Math.max(rwY, fwY) + WHEEL_R + 1, 40, 5, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Draw knobby off-road MTB tires + spoked rims
      const drawMTBWheel = (wx, wy) => {
        ctx.save();
        ctx.translate(wx, wy);

        // Rotating knobby tread blocks around tire
        ctx.save();
        ctx.rotate(b.wheelAngle);
        ctx.fillStyle = "#08090c";
        for (let k = 0; k < 12; k++) {
          const a = (k * Math.PI * 2) / 12;
          ctx.save();
          ctx.rotate(a);
          ctx.fillRect(-1.5, -WHEEL_R - 1.4, 3, 2.5);
          ctx.restore();
        }

        // Spokes
        ctx.strokeStyle = "rgba(186, 198, 210, 0.28)";
        ctx.lineWidth = 1;
        for (let s = 0; s < 6; s++) {
          const a = (s * Math.PI) / 3;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(a) * (WHEEL_R - 2), Math.sin(a) * (WHEEL_R - 2));
          ctx.stroke();
        }
        ctx.restore();

        // Outer thick MTB tire
        ctx.strokeStyle = "#07080b";
        ctx.lineWidth = 4.2;
        ctx.beginPath();
        ctx.arc(0, 0, WHEEL_R - 1, 0, Math.PI * 2);
        ctx.stroke();

        // Disc brake rotor & rim highlight
        ctx.strokeStyle = rgb(blend.rimColor, 0.36);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(0, 0, WHEEL_R - 3, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = "#9aa6b2";
        ctx.beginPath();
        ctx.arc(0, 0, 2.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      };

      drawMTBWheel(rwX, rwY);
      drawMTBWheel(fwX, fwY);

      // ---- VISIBLE DUAL SUSPENSION SYSTEM ----
      const bbX = -2, bbY = 1;        // bottom bracket
      const seatX = -10, seatY = -15; // seat post junction
      const headX = 16, headY = -18;  // steering head tube
      const barX = 10, barY = -24;    // MTB riser handlebar

      // 1) Rear Pivoting Swingarm (connects bottom bracket to live rear axle!)
      ctx.strokeStyle = "#0b0d12";
      ctx.lineWidth = 3.2;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(bbX, bbY);
      ctx.lineTo(rwX, rwY);
      ctx.stroke();

      // 2) Visible Rear Coiled Spring Shock Absorber!
      const shTopX = seatX + 4, shTopY = seatY + 2;
      const shBotX = (bbX + rwX) * 0.54, shBotY = (bbY + rwY) * 0.54;
      const shDx = shBotX - shTopX, shDy = shBotY - shTopY;
      const shLen = Math.hypot(shDx, shDy) || 1;
      const shNx = -shDy / shLen, shNy = shDx / shLen;

      // Shock shaft
      ctx.strokeStyle = "#c8d4de";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(shTopX, shTopY);
      ctx.lineTo(shBotX, shBotY);
      ctx.stroke();

      // Coiled spring zig-zag (visibly squishes when rear shock compresses!)
      ctx.strokeStyle = "#e6d8ad";
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      const coils = 5;
      for (let i = 0; i <= coils * 2; i++) {
        const t = 0.14 + (i / (coils * 2)) * 0.72;
        const side = i % 2 === 0 ? -1 : 1;
        const px = shTopX + shDx * t + shNx * side * 3.1;
        const py = shTopY + shDy * t + shNy * side * 3.1;
        if (i === 0) ctx.moveTo(shTopX + shDx * 0.14, shTopY + shDy * 0.14);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();

      // 3) Visible Front Telescopic Suspension Fork (chrome stanchion slides inside lower leg!)
      const fkTopX = headX, fkTopY = headY + 2;
      const fkMidX = fkTopX + (fwX - fkTopX) * 0.48;
      const fkMidY = fkTopY + (fwY - fkTopY) * 0.48;
      // Shiny chrome upper stanchion
      ctx.strokeStyle = "#cfd9e2";
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(fkTopX, fkTopY);
      ctx.lineTo(fkMidX + (fwX - fkTopX) * 0.12, fkMidY + (fwY - fkTopY) * 0.12);
      ctx.stroke();
      // Beefy dark lower fork slider
      ctx.strokeStyle = "#080a0e";
      ctx.lineWidth = 4.4;
      ctx.beginPath();
      ctx.moveTo(fkMidX, fkMidY);
      ctx.lineTo(fwX, fwY);
      ctx.stroke();

      // 4) Full-Suspension MTB Frame Triangle + Rear Rack for Girl
      ctx.strokeStyle = "#090b0f";
      ctx.lineWidth = 3.6;
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(bbX, bbY);
      ctx.lineTo(headX, headY);
      ctx.lineTo(seatX, seatY);
      ctx.lineTo(bbX, bbY);
      // Rear rack attached to seat frame
      ctx.moveTo(seatX - 2, seatY + 2);
      ctx.lineTo(seatX - 21, seatY + 2);
      // Stem & handlebar
      ctx.moveTo(headX, headY);
      ctx.lineTo(headX - 2, barY);
      ctx.lineTo(barX, barY);
      ctx.stroke();

      // Crisp metallic frame rim highlight
      ctx.strokeStyle = rgb(blend.rimColor, 0.34);
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.moveTo(seatX, seatY);
      ctx.lineTo(headX, headY);
      ctx.stroke();

      // Front headlamp dynamo
      ctx.fillStyle = isFlare ? "#fff9e0" : "#f2e3bc";
      ctx.beginPath();
      ctx.arc(headX + 6, headY + 2, isFlare ? 4.8 : 3.2, 0, Math.PI * 2);
      ctx.fill();

      // ---- LITTLE GIRL (riding behind boy, softly absorbing suspension bounce!) ----
      const rBob = b.riderBob;
      ctx.save();
      ctx.translate(seatX - 13, seatY + 2 + rBob);
      ctx.strokeStyle = "#08090c";
      ctx.lineWidth = 3.1;
      const swing = Math.sin(b.pedalPhase * 1.1) * 3.0;
      ctx.beginPath();
      ctx.moveTo(2, 1);
      ctx.lineTo(8 + swing * 0.4, 9);
      ctx.lineTo(6 + swing, 16);
      ctx.stroke();
      ctx.fillStyle = "#08090c";
      ctx.beginPath();
      ctx.moveTo(-8, 4);
      ctx.lineTo(-4, -18);
      ctx.lineTo(6, -18);
      ctx.lineTo(10, 4);
      ctx.closePath();
      ctx.fill();
      // Holding boy's shoulders
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(4, -14);
      ctx.lineTo(16, -16);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -26, 7.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#d9e2ea";
      ctx.beginPath();
      ctx.arc(-6.5, -28, 2.2, 0, Math.PI * 2);
      ctx.fill();
      if (b.blinkTimer > 0) {
        const ex = b.girlLookBack > 0.4 ? -3.2 : 2.6;
        ctx.fillStyle = "#f2f6fa";
        ctx.beginPath();
        ctx.arc(ex, -26.5, 1.55, 0, Math.PI * 2);
        ctx.arc(ex + (b.girlLookBack > 0.4 ? -2.2 : 2.2), -26.5, 1.15, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // ---- LITTLE BOY (pedaling the MTB!) ----
      ctx.save();
      ctx.translate(seatX + 6, seatY - 1 + rBob);
      const pedalX = Math.cos(b.pedalPhase) * 6;
      const pedalY = 18 + Math.sin(b.pedalPhase) * 5;
      const kneeX = pedalX * 0.5 + 8;
      const kneeY = 9 + Math.sin(b.pedalPhase) * 3;
      ctx.strokeStyle = "#08090c";
      ctx.lineWidth = 3.6;
      ctx.beginPath();
      ctx.moveTo(0, 2);
      ctx.lineTo(kneeX, kneeY);
      ctx.lineTo(pedalX, pedalY);
      ctx.stroke();

      const lean = 0.24 + this.panic * 0.14 + (isDash ? 0.18 : 0);
      ctx.save();
      ctx.rotate(lean);
      ctx.fillStyle = "#07080b";
      ctx.beginPath();
      ctx.roundRect(-6.5, -20, 13, 22, 4);
      ctx.fill();
      ctx.strokeStyle = rgb(blend.rimColor, 0.24);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-6, -18);
      ctx.lineTo(-6, -1);
      ctx.stroke();
      ctx.strokeStyle = "#07080b";
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(3, -15);
      ctx.lineTo(13, -11);
      ctx.lineTo(15, -6);
      ctx.stroke();
      ctx.fillStyle = "#07080b";
      ctx.beginPath();
      ctx.arc(1.5, -27.5, 8.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-6, -32);
      ctx.lineTo(-2, -37);
      ctx.lineTo(2, -34);
      ctx.lineTo(6, -36);
      ctx.lineTo(7, -30);
      ctx.closePath();
      ctx.fill();
      if (b.blinkTimer > 0) {
        const eyeR = 1.65 + this.panic * 0.65;
        ctx.fillStyle = "#f7fbff";
        ctx.shadowColor = "rgba(235, 244, 255, 0.85)";
        ctx.shadowBlur = 5;
        ctx.beginPath();
        ctx.arc(4.2, -27.8, eyeR, 0, Math.PI * 2);
        ctx.arc(7.6, -27.8, eyeR * 0.78, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
      ctx.restore();
      ctx.restore();

      // Spirit Shield protection dome
      if (isShield) {
        const pulse = 1 + Math.sin(this.worldTime * 8) * 0.04;
        const sg = ctx.createRadialGradient(-2, -10, 18, -2, -10, 58 * pulse);
        sg.addColorStop(0, "rgba(200, 231, 245, 0.05)");
        sg.addColorStop(0.82, "rgba(200, 231, 245, 0.22)");
        sg.addColorStop(1, "rgba(220, 242, 255, 0.62)");
        ctx.fillStyle = sg;
        ctx.strokeStyle = "rgba(215, 238, 250, 0.78)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(-2, -8, 56 * pulse, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      ctx.restore();
    }

    drawRibbon(pts, color, width, alpha) {
      if (pts.length < 2) return;
      const ctx = this.ctx;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = width;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
      ctx.restore();
    }

    drawCoins() {
      const ctx = this.ctx;
      for (let i = 0; i < this.coins.length; i++) {
        const c = this.coins[i];
        if (c.taken) continue;
        const bob = Math.sin(this.worldTime * 4 + c.phase) * 4;
        const spin = 0.6 + 0.4 * Math.abs(Math.cos(this.worldTime * 3.2 + c.phase));
        const y = c.y + bob;
        const g = ctx.createRadialGradient(c.x, y, 2, c.x, y, 20);
        g.addColorStop(0, "rgba(238, 218, 162, 0.44)");
        g.addColorStop(1, "rgba(238, 218, 162, 0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(c.x, y, 20, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#ecd79b";
        ctx.strokeStyle = "#fff6db";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.ellipse(c.x, y, 8.5 * spin, 8.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    drawOrbs() {
      const ctx = this.ctx;
      for (let i = 0; i < this.orbs.length; i++) {
        const o = this.orbs[i];
        if (o.taken) continue;
        const m = POWER_META[o.type];
        const y = o.y + Math.sin(this.worldTime * 3.2 + o.phase) * 7;
        const g = ctx.createRadialGradient(o.x, y, 4, o.x, y, 32);
        g.addColorStop(0, m.color + "cc");
        g.addColorStop(0.5, m.color + "44");
        g.addColorStop(1, m.color + "00");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(o.x, y, 32, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#0b0e12";
        ctx.strokeStyle = m.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(o.x, y, 13, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = m.color;
        ctx.font = "bold 9px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(m.short, o.x, y + 0.5);
      }
    }

    drawCreatures() {
      const ctx = this.ctx;
      for (let i = 0; i < this.creatures.length; i++) {
        const cr = this.creatures[i];
        ctx.save();
        ctx.translate(cr.x, cr.y);
        if (cr.banished) {
          ctx.globalAlpha = Math.max(0, cr.banishTimer / 0.7);
          const sc = 1 + (1 - cr.banishTimer / 0.7) * 0.7;
          ctx.scale(sc, sc);
        }

        const aura = ctx.createRadialGradient(0, -56, 12, 0, -56, 98);
        aura.addColorStop(0, "rgba(0,0,0,0.85)");
        aura.addColorStop(0.55, "rgba(0,0,0,0.35)");
        aura.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = aura;
        ctx.beginPath();
        ctx.arc(0, -56, 98, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#030405";
        ctx.strokeStyle = "#030405";

        if (cr.type === "stalker") {
          const bodyY = -58 + Math.sin(cr.phase * 1.4) * 6;
          ctx.lineWidth = 4.2;
          ctx.lineCap = "round";
          for (let l = 0; l < 6; l++) {
            const side = l < 3 ? -1 : 1;
            const idx = l % 3;
            const stride = Math.sin(cr.phase * 2.2 + idx * 1.9 + side) * 18;
            ctx.beginPath();
            ctx.moveTo(0, bodyY);
            ctx.quadraticCurveTo(side * (36 + idx * 14) + stride * 0.4, bodyY - 24 + idx * 8, side * (48 + idx * 18) + stride, 4);
            ctx.stroke();
          }
          ctx.beginPath();
          ctx.ellipse(0, bodyY, 26, 20, 0.1, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#f4f6fa";
          ctx.shadowColor = "rgba(255,255,255,0.9)";
          ctx.shadowBlur = 10;
          ctx.beginPath();
          ctx.arc(10, bodyY - 3, 3.2, 0, Math.PI * 2);
          ctx.arc(18, bodyY - 5, 2.3, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
        } else if (cr.type === "watcher") {
          const sway = Math.sin(cr.phase * 0.9) * 8;
          ctx.beginPath();
          ctx.moveTo(-24, 6);
          ctx.quadraticCurveTo(-18, -68, -22 + sway, -120);
          ctx.lineTo(22 + sway, -120);
          ctx.quadraticCurveTo(18, -68, 24, 6);
          ctx.closePath();
          ctx.fill();
          ctx.lineWidth = 7;
          ctx.beginPath();
          ctx.moveTo(-18 + sway, -108);
          ctx.quadraticCurveTo(-48, -62 + Math.sin(cr.phase) * 18, -56, -24 + Math.cos(cr.phase) * 14);
          ctx.moveTo(18 + sway, -108);
          ctx.quadraticCurveTo(44, -68, 38, -20);
          ctx.stroke();
          ctx.beginPath();
          ctx.ellipse(sway, -138, 17, 22, -0.18, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#f4f6fa";
          ctx.shadowColor = "rgba(255,255,255,0.85)";
          ctx.shadowBlur = 10;
          ctx.beginPath();
          ctx.arc(-8 + sway, -138, 2.8, 0, Math.PI * 2);
          ctx.arc(-1 + sway, -140, 2.4, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
        } else {
          for (let r = -2; r <= 2; r++) {
            ctx.lineWidth = 7 - Math.abs(r);
            ctx.beginPath();
            ctx.moveTo(r * 8, -20);
            ctx.quadraticCurveTo(r * 12 + Math.sin(cr.phase + r) * 12, 14, r * 14 - 22, 42);
            ctx.stroke();
          }
          ctx.beginPath();
          ctx.ellipse(0, -40, 22, 34, 0.25, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#f5f8fc";
          ctx.shadowColor = "rgba(255,255,255,0.9)";
          ctx.shadowBlur = 9;
          ctx.beginPath();
          ctx.arc(-7, -46, 3.0, 0, Math.PI * 2);
          ctx.arc(3, -44, 2.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
        }
        ctx.restore();
      }
    }

    drawCrows() {
      const ctx = this.ctx;
      ctx.strokeStyle = "#08090c";
      ctx.fillStyle = "#08090c";
      ctx.lineWidth = 2;
      for (let i = 0; i < this.crows.length; i++) {
        const c = this.crows[i];
        if (!c.flying) {
          ctx.beginPath();
          ctx.ellipse(c.x, c.y, c.size * 0.7, c.size * 0.45, 0, 0, Math.PI * 2);
          ctx.fill();
        } else {
          const wing = Math.sin(c.flap) * c.size;
          ctx.beginPath();
          ctx.moveTo(c.x - c.size * 1.4, c.y - wing);
          ctx.quadraticCurveTo(c.x - c.size * 0.5, c.y - c.size * 0.6, c.x, c.y);
          ctx.quadraticCurveTo(c.x + c.size * 0.5, c.y - c.size * 0.6, c.x + c.size * 1.4, c.y - wing);
          ctx.stroke();
        }
      }
    }

    drawParticles(blend) {
      const ctx = this.ctx;
      const pType = blend.dominant.particleType;
      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i];
        if (pType === "snow") {
          ctx.fillStyle = `rgba(235, 242, 250, ${p.alpha})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r * 1.1, 0, Math.PI * 2);
          ctx.fill();
        } else if (pType === "sand") {
          ctx.strokeStyle = `rgba(218, 200, 170, ${p.alpha * 0.65})`;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x + 14, p.y + 1.5);
          ctx.stroke();
        } else if (pType === "smoke") {
          ctx.fillStyle = `rgba(110, 108, 104, ${p.alpha * 0.34})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r * 5.2, 0, Math.PI * 2);
          ctx.fill();
        } else if (pType === "ember") {
          ctx.fillStyle = `rgba(235, 198, 152, ${p.alpha})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r * 0.9, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = `rgba(214, 224, 232, ${p.alpha * 0.85})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    drawBursts() {
      const ctx = this.ctx;
      for (let i = 0; i < this.bursts.length; i++) {
        const b = this.bursts[i];
        ctx.save();
        ctx.globalAlpha = Math.max(0, b.life / b.maxLife);
        ctx.fillStyle = b.color;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    drawFloatTexts() {
      const ctx = this.ctx;
      ctx.save();
      ctx.font = "700 12px ui-sans-serif, system-ui, sans-serif";
      ctx.textAlign = "center";
      for (let i = 0; i < this.floatTexts.length; i++) {
        const ft = this.floatTexts[i];
        ctx.globalAlpha = Math.max(0, ft.life / ft.maxLife);
        ctx.fillStyle = ft.color;
        ctx.fillText(ft.text, ft.x, ft.y);
      }
      ctx.restore();
    }
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (ch) => (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
    ));
  }

  window.addEventListener("DOMContentLoaded", () => {
    window.hollowGame = new HollowGame();
  });
})();
