/* Hollow Ride - Atmospheric Limbo/Inside-inspired Infinite Bicycle Game
 * A little boy with a girl riding through mountains, deserts, snow, smoke & silent viaducts,
 * evading random shadow creatures with limited-time powers, soothing & panic dynamic sound.
 */
(function () {
  "use strict";

  const { BIOMES, lerp, rgb, blendBiomes } = window.HollowBiomes;

  const STORAGE_KEY = "hollow_ride_save_v1";
  const BIOME_LENGTH = 3600; // world px (~360m per biome before seamless transition)
  const BIOME_BLEND = 900;   // smooth crossfade distance
  const PIXELS_PER_METER = 10;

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

  // Deterministic pseudo-random helper for consistent world props & hills
  function hash(n) {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return s - Math.floor(s);
  }

  function loadSave() {
    const def = {
      name: "Traveler",
      coins: 20, // small welcome stash so players can feel powers early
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

      this.w = 1280;
      this.h = 720;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);

      this.state = "title"; // title | playing | paused | gameover
      this.lastTime = performance.now();
      this.elapsed = 0;

      // Input state
      this.keys = { left: false, right: false, jump: false };
      this.touch = { brake: false, pedal: false, jump: false };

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
        cntShield: document.getElementById("cnt-shield"),
        cntDash: document.getElementById("cnt-dash"),
        cntFlare: document.getElementById("cnt-flare"),
        slotShield: document.getElementById("slot-shield"),
        slotDash: document.getElementById("slot-dash"),
        slotFlare: document.getElementById("slot-flare"),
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
      this.biomeOffset = isTitle ? Math.floor(Math.random() * BIOMES.length) : 0; // Start poetically in Whisper Woods

      // Bike physics state
      this.bike = {
        x: 160,
        y: 0,
        vx: isTitle ? 185 : 225,
        vy: 0,
        angle: 0,
        wheelAngle: 0,
        grounded: true,
        coyote: 0,
        jumpBuf: 0,
        squash: 0,
        pedalPhase: 0,
        scarfPts: Array.from({ length: 7 }, () => ({ x: 160, y: 0 })),
        hairPts: Array.from({ length: 6 }, () => ({ x: 160, y: 0 })),
        girlLookBack: 0,
        blinkTimer: 2.5,
      };
      this.bike.y = this.getTerrainY(this.bike.x) - 26;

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

      // Active powers & inventory charges
      this.activePowers = { shield: 0, dash: 0, flare: 0, magnet: 0 };
      this.powerMax = { shield: 7, dash: 6, flare: 8, magnet: 7 };
      this.charges = {
        shield: 1 + (this.save.upgrades.startShd || 0),
        dash: 1,
        flare: 1,
      };

      // World objects
      this.coins = [];
      this.obstacles = [];
      this.orbs = [];
      this.particles = [];
      this.bursts = [];
      this.crows = [];
      this.creatures = [];
      this.floatTexts = [];
      this.spawnedUpTo = 260;
      this.creatureTimer = isTitle ? 999 : 11.5; // first mysterious encounter ~11.5s into ride

      // Seed ambient particles
      for (let i = 0; i < 80; i++) {
        this.particles.push(this.makeParticle(Math.random() * 1600 - 200, Math.random() * 900 - 200));
      }

      // Pre-populate ahead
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
        t = t * t * (3 - 2 * t); // smoothstep
      }
      return {
        idx,
        blend: blendBiomes(BIOMES[idx], BIOMES[nextIdx], t),
      };
    }

    getTerrainY(x) {
      const { blend } = this.getBiomeBlendAt(x);
      const base = this.h * 0.72;
      // Gentle smooth infinite hills with varied biome feel
      const w1 = Math.sin(x * 0.00175) * blend.amp1;
      const w2 = Math.sin(x * 0.0041 + 1.3) * blend.amp2;
      const w3 = Math.cos(x * 0.0089 - 0.5) * blend.amp3;
      const w4 = Math.sin(x * 0.00055) * 34;
      // Keep first 380px gently flat for serene start
      const ramp = Math.min(1, Math.max(0, (x - 120) / 360));
      return base + (w1 + w2 + w3 + w4) * ramp;
    }

    getTerrainSlope(x) {
      const e = 8;
      return (this.getTerrainY(x + e) - this.getTerrainY(x - e)) / (2 * e);
    }

    getPowerDuration(type) {
      const meta = POWER_META[type];
      const bonus = (this.save.upgrades.duration || 0) * 0.6;
      return meta.baseDur + bonus;
    }

    makeParticle(x, y) {
      return {
        x,
        y,
        vx: -25 - Math.random() * 55,
        vy: -8 + Math.random() * 44,
        r: 1.0 + Math.random() * 2.6,
        alpha: 0.16 + Math.random() * 0.45,
        phase: Math.random() * Math.PI * 2,
      };
    }

    populateWorld(targetX, isTitle = false) {
      while (this.spawnedUpTo < targetX) {
        const startX = this.spawnedUpTo;
        const step = 280 + Math.random() * 210;
        const { blend } = this.getBiomeBlendAt(startX);

        // Spawn coin arcs (inviting ribbons over terrain)
        if (Math.random() < 0.78) {
          const count = 4 + Math.floor(Math.random() * 4);
          const arcHeight = Math.random() < 0.45 ? 88 : 34;
          const gap = 42;
          for (let i = 0; i < count; i++) {
            const cx = startX + i * gap;
            const t = count > 1 ? i / (count - 1) : 0.5;
            const arch = Math.sin(t * Math.PI) * arcHeight;
            this.coins.push({
              x: cx,
              y: this.getTerrainY(cx) - 44 - arch,
              taken: false,
              phase: i * 0.45,
            });
          }
        }

        // Spawn Power Relic Orb fairly frequently so player experiences superpowers!
        if (!isTitle && startX > 520 && Math.random() < 0.27) {
          const types = ["shield", "dash", "flare", "magnet"];
          const pType = types[Math.floor(Math.random() * types.length)];
          const ox = startX + 120 + Math.random() * 90;
          this.orbs.push({
            x: ox,
            y: this.getTerrainY(ox) - 86 - Math.random() * 28,
            type: pType,
            taken: false,
            phase: Math.random() * Math.PI * 2,
          });
        }

        // Spawn flock of crows/ravens for moody Limbo storytelling
        if (Math.random() < 0.22) {
          const rx = startX + 80;
          const ry = this.getTerrainY(rx) - 18;
          for (let c = 0; c < 3 + Math.floor(Math.random() * 3); c++) {
            this.crows.push({
              x: rx + (Math.random() - 0.5) * 80,
              y: ry - Math.random() * 6,
              vx: 0,
              vy: 0,
              flying: false,
              flap: Math.random() * Math.PI * 2,
              size: 5 + Math.random() * 3,
            });
          }
        }

        // Spawn fair, readable, jumpable obstacles (skip during title attract & safe start)
        if (!isTitle && startX > 720 && Math.random() < 0.56) {
          const obsX = startX + step * 0.6;
          const r = Math.random();
          let kind = "boulder";
          let w = 36, h = 30;
          if (blend.dominant.id === "smoke" || blend.dominant.id === "viaduct") {
            kind = r < 0.55 ? "barrier" : "vent";
            w = kind === "barrier" ? 30 : 42;
            h = kind === "barrier" ? 42 : 24;
          } else if (blend.dominant.id === "desert") {
            kind = r < 0.6 ? "ruin" : "boulder";
            w = 34;
            h = 38;
          } else if (blend.dominant.id === "snow") {
            kind = r < 0.5 ? "icicle_rock" : "barrier";
            w = 34;
            h = 34;
          } else {
            kind = r < 0.5 ? "roots" : "boulder";
            w = 38;
            h = 32;
          }
          // Ensure no overlapping obstacle
          const lastObs = this.obstacles[this.obstacles.length - 1];
          if (!lastObs || obsX - lastObs.x > 340) {
            this.obstacles.push({
              x: obsX,
              y: this.getTerrainY(obsX),
              kind,
              w,
              h,
              hit: false,
              shattered: false,
              cleared: false,
            });
          }
        }

        this.spawnedUpTo += step;
      }
    }

    spawnCreature() {
      // Pick one of 3 mysterious shadow creature archetypes!
      const roll = Math.random();
      let type = "stalker";
      if (roll < 0.44) type = "stalker";
      else if (roll < 0.76) type = "watcher";
      else type = "wraith";

      const isBehind = type === "stalker";
      const spawnX = isBehind ? this.bike.x - this.w * 0.42 : this.bike.x + this.w * 0.62;
      const baseY = this.getTerrainY(spawnX);

      this.creatures.push({
        type,
        x: spawnX,
        y: type === "wraith" ? baseY - 170 : baseY,
        vx: 0,
        vy: 0,
        life: type === "stalker" ? 11.0 : 8.5,
        maxLife: type === "stalker" ? 11.0 : 8.5,
        phase: Math.random() * Math.PI * 2,
        banished: false,
        banishTimer: 0,
        passed: false,
        aggro: 0,
        alerted: false,
        scale: type === "watcher" ? 1.15 : 1.0,
      });

      // Scatter nearby crows dramatically!
      this.crows.forEach((c) => {
        if (Math.abs(c.x - this.bike.x) < this.w * 0.9) {
          c.flying = true;
          c.vx = 140 + Math.random() * 140;
          c.vy = -120 - Math.random() * 140;
        }
      });

      this.audio.playCreatureAppear();
      this.shake = Math.max(this.shake, 7);
      vibrate([80, 40, 120]);
      const names = {
        stalker: "A shadow is chasing!",
        watcher: "Something looms ahead!",
        wraith: "Shade descending!",
      };
      this.showToast(names[type], "danger", 2.4);
    }

    activatePower(type, fromOrb = false) {
      if (!POWER_META[type]) return false;

      if (!fromOrb) {
        if ((this.charges[type] || 0) > 0) {
          this.charges[type]--;
        } else if (this.runCoins + this.save.coins >= POWER_META[type].cost) {
          // Spend banked coins seamlessly during play!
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
      this.flashAlpha = 0.28;
      this.emitBurst(this.bike.x, this.bike.y - 26, 20, POWER_META[type].color);
      this.showToast(POWER_META[type].name, "reward", 1.8);

      // Soul Flare immediately pushes back & can banish close shadows!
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
      this.flashAlpha = 0.35;
      vibrate(70);
      this.emitBurst(c.x, c.y - 50, 28, "#dde7f0");
      this.addFloatText(c.x, c.y - 100, "+180 BANISHED", "#e4edf2");
    }

    addFloatText(x, y, text, color = "#e9d9a7") {
      this.floatTexts.push({ x, y, text, color, life: 1.15, maxLife: 1.15 });
    }

    emitBurst(x, y, count, color = "#e9d9a7") {
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 55 + Math.random() * 190;
        this.bursts.push({
          x,
          y,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp - 30,
          r: 1.5 + Math.random() * 3.0,
          life: 0.45 + Math.random() * 0.45,
          maxLife: 0.9,
          color,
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
      this.biomeBannerTimer = 3.2;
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
      vibrate([140, 60, 180]);
      this.shake = 16;
      this.flashAlpha = 0.45;
      this.dom.panicOverlay.style.opacity = "0";
      this.dom.toast.classList.remove("show");
      this.dom.biomeBanner.classList.remove("show");

      const finalScore = Math.floor(this.score);
      const isNewBest = finalScore > this.save.bestScore;
      this.save.totalRuns++;
      this.save.coins += this.runCoins;
      this.save.totalEscapes += this.escapedCount;
      if (finalScore > this.save.bestScore) this.save.bestScore = finalScore;
      if (this.distMeters > this.save.bestDist) this.save.bestDist = this.distMeters;

      // Record on Top 10 local scoreboard
      const entry = {
        name: (this.save.name || "Traveler").trim() || "Traveler",
        score: finalScore,
        dist: this.distMeters,
        coins: this.runCoins,
        escaped: this.escapedCount,
        biome: this.furthestBiomeName,
        date: new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      };
      this.save.board.push(entry);
      this.save.board.sort((a, b) => b.score - a.score);
      this.save.board = this.save.board.slice(0, 10);
      persistSave(this.save);

      // Update game over UI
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
      }, 480);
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
      if (this.dom.pauseMute) {
        this.dom.pauseMute.textContent = this.save.muted ? "Off" : "On";
      }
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
        this.dom.boardContainer.innerHTML = `<div class="board-empty">No journeys recorded yet. Begin riding into the mist.</div>`;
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
        const btn = card.querySelector("button");
        btn.addEventListener("click", () => {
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
      const text = `I rode ${this.distMeters}m through ${this.furthestBiomeName} in Hollow Ride and scored ${Math.floor(this.score).toLocaleString()} points (escaped ${this.escapedCount} shadow creatures)!`;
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

      // Keyboard
      window.addEventListener("keydown", (e) => {
        if (e.target && e.target.tagName === "INPUT") return;
        const k = e.key.toLowerCase();
        if (k === " " || k === "arrowup" || k === "w") {
          e.preventDefault();
          if (this.state === "title") this.startGame();
          else if (this.state === "playing") {
            if (!this.keys.jump) this.bike.jumpBuf = 0.16;
            this.keys.jump = true;
          }
        } else if (k === "arrowright" || k === "d") {
          this.keys.right = true;
        } else if (k === "arrowleft" || k === "a") {
          this.keys.left = true;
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
        if (k === " " || k === "arrowup" || k === "w") this.keys.jump = false;
        if (k === "arrowright" || k === "d") this.keys.right = false;
        if (k === "arrowleft" || k === "a") this.keys.left = false;
      });

      // Touch buttons
      const bindHold = (id, onDown, onUp) => {
        const el = document.getElementById(id);
        const start = (ev) => { ev.preventDefault(); ev.stopPropagation(); el.classList.add("pressed"); onDown(); };
        const end = (ev) => { ev.preventDefault(); el.classList.remove("pressed"); onUp(); };
        el.addEventListener("pointerdown", start);
        el.addEventListener("pointerup", end);
        el.addEventListener("pointercancel", end);
        el.addEventListener("pointerleave", end);
      };

      bindHold("btn-brake", () => { this.touch.brake = true; }, () => { this.touch.brake = false; });
      bindHold("btn-pedal", () => { this.touch.pedal = true; }, () => { this.touch.pedal = false; });
      bindHold("btn-jump", () => {
        this.audio.init();
        this.touch.jump = true;
        this.bike.jumpBuf = 0.16;
      }, () => { this.touch.jump = false; });

      // Tapping canvas in playing state also jumps (feels effortless on Android phones!)
      this.canvas.addEventListener("pointerdown", () => {
        if (this.state === "playing") {
          this.audio.init();
          this.touch.jump = true;
          this.bike.jumpBuf = 0.16;
        }
      });
      this.canvas.addEventListener("pointerup", () => { this.touch.jump = false; });

      // Power slots
      ["shield", "dash", "flare"].forEach((t) => {
        document.getElementById("slot-" + t).addEventListener("click", (e) => {
          e.stopPropagation();
          if (this.state === "playing") this.activatePower(t);
        });
      });

      // UI buttons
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

      // Expose pause hook for Android lifecycle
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
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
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

    update(dt, isTitle) {
      this.worldTime += dt;
      const bike = this.bike;
      const { idx: biomeIdx, blend } = this.getBiomeBlendAt(bike.x);

      this.audio.setBiomeTone(blend.toneMult);

      if (!isTitle && biomeIdx !== this.lastBiomeIdx) {
        this.lastBiomeIdx = biomeIdx;
        this.furthestBiomeName = BIOMES[biomeIdx].name;
        this.showBiomeBanner(BIOMES[biomeIdx]);
      }

      // Active power timers
      if (!isTitle) {
        Object.keys(this.activePowers).forEach((k) => {
          if (this.activePowers[k] > 0) {
            this.activePowers[k] = Math.max(0, this.activePowers[k] - dt);
          }
        });
      }

      const isDash = this.activePowers.dash > 0;
      const isShield = this.activePowers.shield > 0;
      const isFlare = this.activePowers.flare > 0;
      const isMagnet = this.activePowers.magnet > 0;

      // Speed control (smooth auto-cruise + player pedal/brake)
      const distProgress = Math.min(1.0, this.distMeters / 1600);
      let targetSpeed = isTitle ? 175 : (240 + distProgress * 120);
      const wantingFast = !isTitle && (this.keys.right || this.touch.pedal);
      const wantingSlow = !isTitle && (this.keys.left || this.touch.brake);
      if (wantingFast) targetSpeed += 120;
      if (wantingSlow) targetSpeed -= 115;
      if (isDash) targetSpeed = 520 + distProgress * 80;

      const slope = this.getTerrainSlope(bike.x);
      targetSpeed += slope * 85; // downhill feels thrilling & faster!
      targetSpeed = Math.max(125, Math.min(620, targetSpeed));
      bike.vx += (targetSpeed - bike.vx) * Math.min(1, dt * (isDash ? 7.5 : 3.6));
      bike.x += bike.vx * dt;

      // Ground & Jump physics
      const wheelBase = 48;
      const yR = this.getTerrainY(bike.x - wheelBase * 0.5);
      const yF = this.getTerrainY(bike.x + wheelBase * 0.5);
      const groundY = (yR + yF) * 0.5 - 26;
      const groundAngle = Math.atan2(yF - yR, wheelBase);

      if (bike.grounded) {
        bike.coyote = 0.13;
      } else {
        bike.coyote = Math.max(0, bike.coyote - dt);
      }
      if (bike.jumpBuf > 0) bike.jumpBuf -= dt;

      if (!isTitle && bike.jumpBuf > 0 && bike.coyote > 0) {
        bike.vy = isDash ? -570 : -520;
        bike.grounded = false;
        bike.coyote = 0;
        bike.jumpBuf = 0;
        bike.squash = -0.22;
        this.audio.playJump();
        this.emitBurst(bike.x - 10, groundY + 22, 6, "rgba(210,218,224,0.6)");
        vibrate(18);
      }

      // Variable jump height when button released early
      const holdingJump = this.keys.jump || this.touch.jump;
      const gravity = !bike.grounded && bike.vy < 0 && !holdingJump ? 1850 : 1280;

      bike.vy += gravity * dt;
      bike.y += bike.vy * dt;

      if (bike.y >= groundY) {
        if (!bike.grounded && bike.vy > 190) {
          this.audio.playLand(Math.min(1, bike.vy / 650));
          bike.squash = Math.min(0.28, bike.vy / 1900);
          this.emitBurst(bike.x + 12, groundY + 23, 5, "rgba(205,212,218,0.55)");
        }
        bike.y = groundY;
        bike.vy = 0;
        bike.grounded = true;
        bike.angle += (groundAngle - bike.angle) * Math.min(1, dt * 14);
      } else {
        bike.grounded = false;
        const airTilt = Math.max(-0.42, Math.min(0.28, bike.vy * 0.00055));
        bike.angle += (airTilt - bike.angle) * Math.min(1, dt * 5);
      }

      bike.squash += (0 - bike.squash) * Math.min(1, dt * 12);
      bike.wheelAngle += (bike.vx / 24) * dt;
      bike.pedalPhase += (bike.vx / 48) * dt * (bike.grounded ? 1 : 0.25);

      // Update boy scarf & girl hair flowing ribbons (matched accurately to neck/head coords)
      const cosA = Math.cos(bike.angle), sinA = Math.sin(bike.angle);
      const localToWorld = (lx, ly) => ({
        x: bike.x + lx * cosA - ly * sinA,
        y: bike.y + lx * sinA + ly * cosA,
      });
      const bounce = Math.sin(bike.pedalPhase * 2) * 1.1;
      const scarfAnchor = localToWorld(-1.5, -21 + bounce);
      this.updateRibbon(bike.scarfPts, scarfAnchor.x, scarfAnchor.y, bike.vx, dt, 1.0);
      const hairAnchor = localToWorld(-27.5, -31 + bounce);
      this.updateRibbon(bike.hairPts, hairAnchor.x, hairAnchor.y, bike.vx * 1.05, dt, 0.9);

      // Blink timer
      bike.blinkTimer -= dt;
      if (bike.blinkTimer < -0.14) bike.blinkTimer = 2.4 + Math.random() * 3.5;

      // Score & distance
      if (!isTitle) {
        this.distMeters = Math.max(0, Math.floor((bike.x - 160) / PIXELS_PER_METER));
        this.score = this.distMeters * 2 + this.bonusScore + this.runCoins * 10;
      }

      // Coin combo decay
      if (this.comboTimer > 0) {
        this.comboTimer -= dt;
        if (this.comboTimer <= 0) this.coinCombo = 0;
      }

      // Populate ahead
      this.populateWorld(bike.x + this.w * 1.8, isTitle);

      // Coins collection & magnet pull
      const magnetRange = (isMagnet || isFlare) ? 280 : (62 + (this.save.upgrades.magnet || 0) * 34);
      for (let i = this.coins.length - 1; i >= 0; i--) {
        const c = this.coins[i];
        if (c.x < bike.x - 400) {
          this.coins.splice(i, 1);
          continue;
        }
        if (c.taken) {
          this.coins.splice(i, 1);
          continue;
        }
        const dx = bike.x - c.x;
        const dy = (bike.y - 24) - c.y;
        const d = Math.hypot(dx, dy);
        if (d < magnetRange) {
          const pull = (isMagnet || isFlare) ? 620 : 280;
          c.x += (dx / Math.max(1, d)) * pull * dt;
          c.y += (dy / Math.max(1, d)) * pull * dt;
        }
        if (d < 44 && !isTitle) {
          c.taken = true;
          const mult = isMagnet ? 2 : 1;
          this.runCoins += mult;
          this.coinCombo++;
          this.comboTimer = 1.6;
          this.bonusScore += this.coinCombo >= 5 ? 10 : 0;
          this.audio.playCoin();
          this.emitBurst(c.x, c.y, 6, "#e9d9a7");
          if (this.coinCombo === 5 || this.coinCombo === 10) {
            this.addFloatText(c.x, c.y - 18, `×${this.coinCombo} STREAK`, "#e9d9a7");
          }
          this.syncPowerSlots();
        }
      }

      // Power Relic Orbs
      for (let i = this.orbs.length - 1; i >= 0; i--) {
        const o = this.orbs[i];
        if (o.x < bike.x - 300 || o.taken) {
          this.orbs.splice(i, 1);
          continue;
        }
        const d = Math.hypot(bike.x - o.x, (bike.y - 24) - o.y);
        if (d < 52 && !isTitle) {
          o.taken = true;
          this.activatePower(o.type, true);
        }
      }

      // Obstacles collision
      for (let i = this.obstacles.length - 1; i >= 0; i--) {
        const ob = this.obstacles[i];
        if (ob.x < bike.x - 350) {
          this.obstacles.splice(i, 1);
          continue;
        }
        if (ob.shattered) continue;

        const obTop = ob.y - ob.h;
        const bikeBottom = bike.y + 24;
        const dx = Math.abs(bike.x - ob.x);

        if (!ob.cleared && bike.x > ob.x + ob.w * 0.6 && !isTitle) {
          ob.cleared = true;
          this.bonusScore += 15;
        }

        if (dx < ob.w * 0.56 + 16 && bikeBottom > obTop + 8 && !isTitle) {
          if (isDash || isShield) {
            ob.shattered = true;
            this.bonusScore += 40;
            this.audio.playBanish();
            this.shake = Math.max(this.shake, 7);
            this.emitBurst(ob.x, ob.y - ob.h * 0.5, 16, "#b8c2cc");
            this.addFloatText(ob.x, ob.y - ob.h - 20, "+40 SMASH", "#cfd9e2");
          } else {
            this.triggerGameOver("Stumbled in the dark");
            return;
          }
        }
      }

      // Random Shadow Creature Spawning & AI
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
          // Chases behind the boy & girl at dramatic bursts!
          const chaseSpeed = bike.vx + 22 + Math.sin(cr.phase * 0.45) * 65 - (isDash ? 210 : 0) - (isFlare ? 130 : 0);
          cr.x += chaseSpeed * dt;
          cr.y = gy;
          const distBehind = bike.x - cr.x;
          if (distBehind < 420 && distBehind > -40) {
            maxThreat = Math.max(maxThreat, 1 - Math.max(0, distBehind - 60) / 380);
          }
          // Contact check
          if (distBehind < 44 && distBehind > -32 && Math.abs((bike.y - 16) - (cr.y - 44)) < 58) {
            if (isShield || isDash || isFlare) {
              this.banishCreature(cr);
            } else {
              this.triggerGameOver("Caught by the Shadow Stalker");
              return;
            }
          }
          if (cr.life <= 0 || distBehind > this.w * 0.85) {
            if (!cr.passed) {
              cr.passed = true;
              this.escapedCount++;
              this.bonusScore += 120;
              this.audio.playEscape();
              this.addFloatText(bike.x, bike.y - 95, "+120 ESCAPED", "#dce8f2");
              this.showToast("Outran the shadow", "reward", 1.8);
            }
            this.creatures.splice(i, 1);
          }
        } else if (cr.type === "watcher") {
          // Looms ahead and lunges forward slightly — jump over or dash/shield past!
          cr.x -= (isFlare ? -60 : 45) * dt;
          cr.y = gy;
          const dist = Math.hypot(bike.x - cr.x, bike.y - (cr.y - 68));
          if (Math.abs(cr.x - bike.x) < 520) {
            maxThreat = Math.max(maxThreat, 1 - Math.abs(cr.x - bike.x) / 520);
          }
          if (Math.abs(bike.x - cr.x) < 42 && (bike.y + 18) > cr.y - 78) {
            if (isShield || isDash || isFlare) {
              this.banishCreature(cr);
            } else {
              this.triggerGameOver("Claimed by the Shadow Watcher");
              return;
            }
          }
          if (cr.x < bike.x - 280) {
            if (!cr.passed) {
              cr.passed = true;
              this.escapedCount++;
              this.bonusScore += 100;
              this.audio.playEscape();
              this.addFloatText(bike.x, bike.y - 95, "+100 EVADED", "#dce8f2");
            }
            this.creatures.splice(i, 1);
          }
        } else {
          // Wraith swoops silently from above right into the lantern beam!
          const targetX = bike.x + 12;
          const dx = targetX - cr.x;
          cr.x += (bike.vx * 0.78 + Math.sign(dx) * 80) * dt;
          const diveY = gy - 95 + Math.sin(cr.phase * 0.9) * 58;
          cr.y += (diveY - cr.y) * Math.min(1, dt * 3.0);
          const dist = Math.hypot(bike.x - cr.x, (bike.y - 26) - cr.y);
          if (dist < 420) {
            maxThreat = Math.max(maxThreat, 1 - dist / 420);
          }
          if (dist < 48) {
            if (isShield || isDash || isFlare) {
              this.banishCreature(cr);
            } else {
              this.triggerGameOver("Taken by the Night Wraith");
              return;
            }
          }
          if (cr.life <= 0) {
            this.escapedCount++;
            this.bonusScore += 110;
            this.audio.playEscape();
            this.addFloatText(bike.x, bike.y - 95, "+110 BANISHED", "#dce8f2");
            this.creatures.splice(i, 1);
          }
        }
      }

      // Panic smoothing, girl glances back nervously when shadow appears!
      const pTarget = Math.min(1, maxThreat * 1.15);
      this.panic += (pTarget - this.panic) * Math.min(1, dt * (pTarget > this.panic ? 3.5 : 1.4));
      bike.girlLookBack += ((this.panic > 0.25 ? 1 : 0) - bike.girlLookBack) * Math.min(1, dt * 6);
      this.audio.setPanic(isTitle ? 0 : this.panic);
      this.audio.update(dt, Math.min(1, bike.vx / 460), bike.grounded, !isTitle);

      // Update crows
      for (let i = this.crows.length - 1; i >= 0; i--) {
        const c = this.crows[i];
        if (!c.flying && Math.abs(c.x - bike.x) < 230) {
          c.flying = true;
          c.vx = 130 + Math.random() * 140;
          c.vy = -100 - Math.random() * 110;
        }
        if (c.flying) {
          c.x += c.vx * dt;
          c.y += c.vy * dt;
          c.flap += dt * 15;
        }
        if (c.x < bike.x - 400 || c.y < -200) this.crows.splice(i, 1);
      }

      // Update particles & bursts
      this.updateParticles(dt);

      // Camera smooth follow with forward lookahead & subtle panic zoom
      const lookAhead = this.w * (isTitle ? 0.14 : 0.26);
      const targetCamX = bike.x - lookAhead;
      const targetCamY = bike.y - this.h * 0.62;
      this.camX += (targetCamX - this.camX) * Math.min(1, dt * 8);
      this.camY += (targetCamY - this.camY) * Math.min(1, dt * 5);
      const targetZoom = 1 + this.panic * 0.055 - (isDash ? 0.04 : 0);
      this.camZoom += (targetZoom - this.camZoom) * Math.min(1, dt * 3.5);

      this.shake *= Math.pow(0.08, dt);
      this.flashAlpha = Math.max(0, this.flashAlpha - dt * 1.1);

      // UI updates
      if (!isTitle) {
        this.dom.hudScore.textContent = Math.floor(this.score).toLocaleString();
        this.dom.hudDist.textContent = `${this.distMeters}m`;
        this.dom.hudCoins.textContent = this.runCoins;
        this.renderActivePowerBars();
        this.syncPowerSlots();

        // Panic vignette pulse with heartbeat rhythm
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
          p.x += (-65 - this.bike.vx * 0.2) * dt;
          p.y += (55 + Math.sin(p.phase) * 14) * dt;
        } else if (pType === "sand") {
          p.x += (-180 - this.bike.vx * 0.3) * dt;
          p.y += (8 + Math.sin(p.phase * 2) * 16) * dt;
        } else if (pType === "smoke") {
          p.x += (-40 - this.bike.vx * 0.15) * dt;
          p.y += (-32 + Math.sin(p.phase) * 8) * dt;
        } else {
          p.x += (-35 - this.bike.vx * 0.12) * dt;
          p.y += (Math.sin(p.phase) * 18 - 6) * dt;
        }
        if (p.x < this.camX - 120) {
          p.x = this.camX + this.w + Math.random() * 180;
          p.y = this.camY + Math.random() * this.h;
        }
        if (p.y < this.camY - 120 || p.y > this.camY + this.h + 120) {
          p.y = pType === "smoke" ? this.camY + this.h + 20 : this.camY - 40;
          p.x = this.camX + Math.random() * (this.w + 200);
        }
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

      // 1) Atmospheric Sky Gradient
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, rgb(blend.skyTop));
      sky.addColorStop(0.54, rgb(blend.skyMid));
      sky.addColorStop(1, rgb(blend.skyBot));
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      // 2) Pale Moon / Diffuse Sun Disc behind mist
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

      // 3) Volumetric God-Rays piercing clouds (Limbo/Inside mood!)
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

      // 4) Layered Parallax Mountains & Dunes
      this.drawParallaxLayer(0.10, h * 0.54, 92, blend.mountainFar, blend.dominant.id === "mountains");
      this.drawFogBand(h * 0.56, 110, rgb(blend.fogColor, 0.22));
      this.drawParallaxLayer(0.24, h * 0.62, 62, blend.mountainMid, blend.dominant.id === "mountains" || blend.dominant.id === "snow");
      this.drawDistantSilhouettes(blend);
      this.drawFogBand(h * 0.68, 120, rgb(blend.fogColor, 0.26));

      // World space transform (with subtle camera zoom & panic shake)
      ctx.save();
      const sx = (Math.random() - 0.5) * this.shake;
      const sy = (Math.random() - 0.5) * this.shake;
      ctx.translate(w * 0.5 + sx, h * 0.5 + sy);
      ctx.scale(this.camZoom, this.camZoom);
      ctx.translate(-w * 0.5 - this.camX, -h * 0.5 - this.camY);

      // 5) Ground props behind bike
      this.drawWorldProps(blend);

      // 6) Terrain ground silhouette with crisp rim highlight
      this.drawTerrain(blend);

      // 7) Lantern Dynamo Cone Light (in front of bike!)
      this.drawLanternBeam();

      // 8) Crows
      this.drawCrows();

      // 9) Obstacles
      this.drawObstacles(blend);

      // 10) Coins & Power Relic Orbs
      this.drawCoins();
      this.drawOrbs();

      // 11) Shadow Creatures
      this.drawCreatures();

      // 12) Little Boy & Girl on the Bicycle!
      this.drawBikeAndRiders(blend);

      // 13) Ambient particles & bursts
      this.drawParticles(blend);
      this.drawBursts();
      this.drawFloatTexts();

      ctx.restore();

      // 14) Foreground smoke/mist wispy silhouette layer
      this.drawFogBand(h * 0.90, 90, rgb(blend.fogColor, 0.14));

      // 15) Subtle cinema film grain
      if (this.grain) {
        ctx.save();
        ctx.globalAlpha = 0.72;
        ctx.fillStyle = this.grain;
        ctx.translate((this.elapsed * 32) % 160, (this.elapsed * 19) % 160);
        ctx.fillRect(-160, -160, w + 320, h + 320);
        ctx.restore();
      }

      // 16) Impact / Power-up subtle white flash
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
        if (jagged) {
          y -= Math.abs(Math.sin(wx * 0.011)) * amp * 0.5;
        }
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
          // Distant cooling towers & smokestacks with drifting plumes
          const tw = 46 + r * 30;
          const th = 95 + r * 65;
          ctx.beginPath();
          ctx.moveTo(sx - tw * 0.6, sy + 20);
          ctx.quadraticCurveTo(sx - tw * 0.25, sy - th * 0.5, sx - tw * 0.35, sy - th);
          ctx.lineTo(sx + tw * 0.35, sy - th);
          ctx.quadraticCurveTo(sx + tw * 0.25, sy - th * 0.5, sx + tw * 0.6, sy + 20);
          ctx.closePath();
          ctx.fill();
        } else if (type === "viaduct") {
          // Distant stone arches
          ctx.fillRect(sx - 12, sy - 90, 24, 120);
          ctx.lineWidth = 10;
          ctx.beginPath();
          ctx.arc(sx + spacing * 0.5, sy - 30, spacing * 0.48, Math.PI, 0);
          ctx.stroke();
        } else if (type === "desert") {
          // Distant monolith / ruined windmill tower
          ctx.fillRect(sx - 9, sy - 70 - r * 50, 18, 90 + r * 50);
          if (r > 0.7) {
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(sx - 28, sy - 85);
            ctx.lineTo(sx + 28, sy - 85);
            ctx.stroke();
          }
        } else if (type === "pine" || type === "rock_pine") {
          // Tall misty silhouette conifers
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
      const start = Math.floor((this.camX - 180) / spacing);
      const end = Math.ceil((this.camX + this.w + 180) / spacing);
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
          // Leaning telephone pole or ruined signpost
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
          // Hanging street lantern post with warm dying glow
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

    drawTerrain(blend) {
      const ctx = this.ctx;
      const startX = Math.floor(this.camX - 40);
      const endX = Math.ceil(this.camX + this.w + 40);
      const step = 12;

      // Ground body
      ctx.beginPath();
      ctx.moveTo(startX, this.camY + this.h + 120);
      for (let x = startX; x <= endX; x += step) {
        ctx.lineTo(x, this.getTerrainY(x));
      }
      ctx.lineTo(endX, this.camY + this.h + 120);
      ctx.closePath();
      ctx.fillStyle = rgb(blend.groundColor);
      ctx.fill();

      // Subtle atmospheric rim highlight along road edge
      ctx.beginPath();
      for (let x = startX; x <= endX; x += step) {
        const y = this.getTerrainY(x);
        if (x === startX) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = rgb(blend.rimColor, 0.34);
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }

    drawLanternBeam() {
      const ctx = this.ctx;
      const bike = this.bike;
      const isFlare = this.activePowers.flare > 0;
      const lanternLvl = this.save.upgrades.lantern || 0;
      const range = (isFlare ? 560 : 285) + lanternLvl * 45;
      const spread = isFlare ? 0.56 : 0.28;

      // Subtle flicker when shadow creature is close!
      const flicker = this.panic > 0.25 ? (0.68 + Math.random() * 0.32) : 1.0;

      const cosA = Math.cos(bike.angle), sinA = Math.sin(bike.angle);
      const lx = bike.x + 21 * cosA - (-9) * sinA;
      const ly = bike.y + 21 * sinA + (-9) * cosA;
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(bike.angle);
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

    drawBikeAndRiders(blend) {
      const ctx = this.ctx;
      const b = this.bike;
      const isShield = this.activePowers.shield > 0;
      const isDash = this.activePowers.dash > 0;
      const isFlare = this.activePowers.flare > 0;

      // Dash wind streaks behind bike
      if (isDash) {
        ctx.save();
        ctx.strokeStyle = "rgba(230, 240, 248, 0.46)";
        ctx.lineWidth = 2;
        for (let i = 0; i < 6; i++) {
          const wy = b.y - 52 + i * 13 + Math.sin(this.worldTime * 28 + i) * 3;
          const len = 45 + (i % 3) * 35;
          ctx.beginPath();
          ctx.moveTo(b.x - 24, wy);
          ctx.lineTo(b.x - 24 - len, wy);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Soft flowing ribbons (drawn in world coordinates!)
      this.drawRibbon(b.scarfPts, "#d7dfe6", 4.2, 0.86); // boy's scarf
      this.drawRibbon(b.hairPts, "#090b0e", 5.5, 0.96);  // girl's flowing hair

      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.angle);
      ctx.scale(1 + b.squash * 0.5, 1 - b.squash * 0.5);

      const wheelY = 12;
      const rearX = -24;
      const frontX = 24;
      const wheelR = 14;

      // Soft contact shadow on ground
      if (b.grounded) {
        ctx.fillStyle = "rgba(0,0,0,0.45)";
        ctx.beginPath();
        ctx.ellipse(0, wheelY + wheelR + 1, 38, 5, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Helper to draw spoked vintage wheel
      const drawWheel = (wx) => {
        ctx.save();
        ctx.translate(wx, wheelY);
        ctx.strokeStyle = "#08090c";
        ctx.lineWidth = 3.6;
        ctx.beginPath();
        ctx.arc(0, 0, wheelR, 0, Math.PI * 2);
        ctx.stroke();

        // Crisp subtle rim highlight
        ctx.strokeStyle = rgb(blend.rimColor, 0.32);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(0, 0, wheelR - 1.2, 0, Math.PI * 2);
        ctx.stroke();

        // Rotating spokes
        ctx.rotate(b.wheelAngle);
        ctx.strokeStyle = "rgba(180, 192, 204, 0.25)";
        ctx.lineWidth = 1;
        for (let s = 0; s < 6; s++) {
          const a = (s * Math.PI) / 3;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(a) * wheelR, Math.sin(a) * wheelR);
          ctx.stroke();
        }
        ctx.fillStyle = "#181c22";
        ctx.beginPath();
        ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      };

      drawWheel(rearX);
      drawWheel(frontX);

      // Bicycle Diamond Frame + Rear Passenger Rack
      ctx.strokeStyle = "#090b0f";
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      // Rear rack for the girl
      ctx.moveTo(rearX - 9, wheelY - 14);
      ctx.lineTo(rearX + 14, wheelY - 14);
      ctx.moveTo(rearX, wheelY);
      ctx.lineTo(rearX - 4, wheelY - 14);
      // Frame triangle
      ctx.moveTo(rearX, wheelY);
      ctx.lineTo(-2, wheelY); // bottom bracket
      ctx.lineTo(-7, wheelY - 21); // seat tube
      ctx.lineTo(rearX, wheelY);
      ctx.moveTo(-2, wheelY);
      ctx.lineTo(17, wheelY - 22); // down tube
      ctx.lineTo(-7, wheelY - 21); // top tube
      // Fork & curved handlebar
      ctx.moveTo(frontX, wheelY);
      ctx.lineTo(15, wheelY - 28);
      ctx.lineTo(8, wheelY - 30);
      ctx.stroke();

      // Subtle metallic rim on frame
      ctx.strokeStyle = rgb(blend.rimColor, 0.25);
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(-7, wheelY - 21);
      ctx.lineTo(17, wheelY - 22);
      ctx.stroke();

      // Front Headlamp Dynamo
      ctx.fillStyle = isFlare ? "#fff9e0" : "#f2e3bc";
      ctx.beginPath();
      ctx.arc(21, wheelY - 21, isFlare ? 4.8 : 3.2, 0, Math.PI * 2);
      ctx.fill();

      // ---- LITTLE GIRL (sitting behind boy on rear rack) ----
      const bounce = Math.sin(b.pedalPhase * 2) * 1.1;
      ctx.save();
      ctx.translate(rearX + 2, wheelY - 16 + bounce);
      // Dangling legs
      ctx.strokeStyle = "#08090c";
      ctx.lineWidth = 3.2;
      const swing = Math.sin(b.pedalPhase * 1.1) * 3.5;
      ctx.beginPath();
      ctx.moveTo(2, 1);
      ctx.lineTo(8 + swing * 0.4, 10);
      ctx.lineTo(6 + swing, 17);
      ctx.stroke();
      // Small coat / dress silhouette
      ctx.fillStyle = "#08090c";
      ctx.beginPath();
      ctx.moveTo(-8, 4);
      ctx.lineTo(-4, -18);
      ctx.lineTo(6, -18);
      ctx.lineTo(10, 4);
      ctx.closePath();
      ctx.fill();
      // Arms holding onto boy's shoulders
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(4, -14);
      ctx.lineTo(16, -16);
      ctx.stroke();
      // Head
      ctx.beginPath();
      ctx.arc(0, -26, 7.6, 0, Math.PI * 2);
      ctx.fill();
      // Subtle small ribbon / bow silhouette
      ctx.fillStyle = "#d9e2ea";
      ctx.beginPath();
      ctx.arc(-6.5, -28, 2.2, 0, Math.PI * 2);
      ctx.fill();
      // Glowing Limbo eyes (looks back nervously if creature stalks!)
      if (b.blinkTimer > 0) {
        const ex = b.girlLookBack > 0.4 ? -3.2 : 2.6;
        ctx.fillStyle = "#f2f6fa";
        ctx.beginPath();
        ctx.arc(ex, -26.5, 1.55, 0, Math.PI * 2);
        ctx.arc(ex + (b.girlLookBack > 0.4 ? -2.2 : 2.2), -26.5, 1.15, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // ---- LITTLE BOY (pedaling the bicycle!) ----
      ctx.save();
      ctx.translate(-3, wheelY - 22 + bounce);
      // Animated pedaling leg (front/back)
      const pedalX = Math.cos(b.pedalPhase) * 6;
      const pedalY = 22 + Math.sin(b.pedalPhase) * 6;
      const kneeX = pedalX * 0.5 + 8;
      const kneeY = 10 + Math.sin(b.pedalPhase) * 3;
      ctx.strokeStyle = "#08090c";
      ctx.lineWidth = 3.8;
      ctx.beginPath();
      ctx.moveTo(0, 2);
      ctx.lineTo(kneeX, kneeY);
      ctx.lineTo(pedalX, pedalY);
      ctx.stroke();

      // Boy torso leaning slightly forward (more tense when panic!)
      const lean = 0.22 + this.panic * 0.16 + (isDash ? 0.18 : 0);
      ctx.save();
      ctx.rotate(lean);
      ctx.fillStyle = "#07080b";
      ctx.beginPath();
      ctx.roundRect(-6.5, -20, 13, 22, 4);
      ctx.fill();
      // Crisp rim light along back
      ctx.strokeStyle = rgb(blend.rimColor, 0.24);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-6, -18);
      ctx.lineTo(-6, -1);
      ctx.stroke();

      // Reaching arm to handlebar
      ctx.strokeStyle = "#07080b";
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(3, -15);
      ctx.lineTo(13, -10);
      ctx.lineTo(14, -4);
      ctx.stroke();

      // Boy head with tousled hair tuft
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

      // Glowing expressive Limbo eyes (widen slightly when scared!)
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

      // ---- SPIRIT SHIELD PROTECTION DOME ----
      if (isShield) {
        const pulse = 1 + Math.sin(this.worldTime * 8) * 0.04;
        const sg = ctx.createRadialGradient(-2, -16, 18, -2, -16, 56 * pulse);
        sg.addColorStop(0, "rgba(200, 231, 245, 0.05)");
        sg.addColorStop(0.82, "rgba(200, 231, 245, 0.22)");
        sg.addColorStop(1, "rgba(220, 242, 255, 0.62)");
        ctx.fillStyle = sg;
        ctx.strokeStyle = "rgba(215, 238, 250, 0.78)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(-2, -14, 54 * pulse, 0, Math.PI * 2);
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
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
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

        // Soft warm glow
        const g = ctx.createRadialGradient(c.x, y, 2, c.x, y, 20);
        g.addColorStop(0, "rgba(238, 218, 162, 0.44)");
        g.addColorStop(1, "rgba(238, 218, 162, 0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(c.x, y, 20, 0, Math.PI * 2);
        ctx.fill();

        // Antique coin silhouette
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

    drawObstacles(blend) {
      const ctx = this.ctx;
      for (let i = 0; i < this.obstacles.length; i++) {
        const ob = this.obstacles[i];
        if (ob.shattered) continue;
        ctx.save();
        ctx.translate(ob.x, ob.y + 4);
        ctx.fillStyle = "#07080a";
        ctx.strokeStyle = rgb(blend.rimColor, 0.42);
        ctx.lineWidth = 1.6;

        if (ob.kind === "barrier") {
          ctx.beginPath();
          ctx.rect(-ob.w * 0.45, -ob.h, ob.w * 0.9, ob.h);
          ctx.fill();
          ctx.stroke();
          // Cracked cross beam visual cue
          ctx.beginPath();
          ctx.moveTo(-ob.w * 0.45, -ob.h + 12);
          ctx.lineTo(ob.w * 0.45, -ob.h + 26);
          ctx.stroke();
        } else if (ob.kind === "vent") {
          // Rising smoke vent
          ctx.fillRect(-ob.w * 0.5, -ob.h, ob.w, ob.h);
          ctx.strokeRect(-ob.w * 0.5, -ob.h, ob.w, ob.h);
          ctx.fillStyle = "rgba(180, 180, 180, 0.25)";
          for (let s = 0; s < 3; s++) {
            const sy = -ob.h - ((this.worldTime * 38 + s * 18) % 48);
            ctx.beginPath();
            ctx.arc(Math.sin(this.worldTime * 4 + s) * 8, sy, 8 + s * 2, 0, Math.PI * 2);
            ctx.fill();
          }
        } else {
          // Jagged boulder / roots / ruin
          ctx.beginPath();
          ctx.moveTo(-ob.w * 0.55, 0);
          ctx.lineTo(-ob.w * 0.3, -ob.h * 0.85);
          ctx.lineTo(0, -ob.h);
          ctx.lineTo(ob.w * 0.32, -ob.h * 0.72);
          ctx.lineTo(ob.w * 0.55, 0);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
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

        // Eerie dark smoky aura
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
          // Iconic Limbo-inspired SPIDER-LIMBED SHADOW!
          const bodyY = -58 + Math.sin(cr.phase * 1.4) * 6;
          ctx.lineWidth = 4.2;
          ctx.lineCap = "round";
          for (let l = 0; l < 6; l++) {
            const side = l < 3 ? -1 : 1;
            const idx = l % 3;
            const stride = Math.sin(cr.phase * 2.2 + idx * 1.9 + side) * 18;
            const kneeX = side * (36 + idx * 14) + stride * 0.4;
            const kneeY = bodyY - 24 + idx * 8;
            const footX = side * (48 + idx * 18) + stride;
            const footY = 4;
            ctx.beginPath();
            ctx.moveTo(0, bodyY);
            ctx.quadraticCurveTo(kneeX, kneeY, footX, footY);
            ctx.stroke();
          }
          // Menacing ink body
          ctx.beginPath();
          ctx.ellipse(0, bodyY, 26, 20, 0.1, 0, Math.PI * 2);
          ctx.fill();
          // Piercing glowing eyes
          ctx.fillStyle = "#f4f6fa";
          ctx.shadowColor = "rgba(255,255,255,0.9)";
          ctx.shadowBlur = 10;
          ctx.beginPath();
          ctx.arc(10, bodyY - 3, 3.2, 0, Math.PI * 2);
          ctx.arc(18, bodyY - 5, 2.3, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
        } else if (cr.type === "watcher") {
          // Towering looming humanoid shadow silhouette
          const sway = Math.sin(cr.phase * 0.9) * 8;
          ctx.beginPath();
          ctx.moveTo(-24, 6);
          ctx.quadraticCurveTo(-18, -68, -22 + sway, -120);
          ctx.lineTo(22 + sway, -120);
          ctx.quadraticCurveTo(18, -68, 24, 6);
          ctx.closePath();
          ctx.fill();
          // Long sweeping shadow arms
          ctx.lineWidth = 7;
          ctx.beginPath();
          ctx.moveTo(-18 + sway, -108);
          ctx.quadraticCurveTo(-48, -62 + Math.sin(cr.phase) * 18, -56, -24 + Math.cos(cr.phase) * 14);
          ctx.moveTo(18 + sway, -108);
          ctx.quadraticCurveTo(44, -68, 38, -20);
          ctx.stroke();
          // Tilted horned head
          ctx.beginPath();
          ctx.ellipse(sway, -138, 17, 22, -0.18, 0, Math.PI * 2);
          ctx.fill();
          // Eyes
          ctx.fillStyle = "#f4f6fa";
          ctx.shadowColor = "rgba(255,255,255,0.85)";
          ctx.shadowBlur = 10;
          ctx.beginPath();
          ctx.arc(-8 + sway, -138, 2.8, 0, Math.PI * 2);
          ctx.arc(-1 + sway, -140, 2.4, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
        } else {
          // Floating Wraith shade with tattered smoke ribbons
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
      ctx.font = "600 12px ui-sans-serif, system-ui, sans-serif";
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
