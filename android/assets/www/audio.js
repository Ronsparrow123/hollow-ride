/* Procedural Web Audio Engine for Hollow Ride
 * Calm mysterious ambient soundscape + dynamic panic heartbeat/dissonance when creatures appear.
 * Works 100% offline with zero external audio assets.
 */
(function () {
  "use strict";

  const SCALE_CALM = [146.83, 174.61, 196.0, 220.0, 261.63, 293.66, 329.63, 392.0]; // D Dorian sparse
  const COIN_NOTES = [587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66]; // D5 pentatonic shimmer

  class HollowAudio {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.calmBus = null;
      this.panicBus = null;
      this.sfxBus = null;
      this.windGain = null;
      this.windFilter = null;
      this.droneOscs = [];
      this.panicDroneOscs = [];
      this.panicFilter = null;
      this.reverbNode = null;
      this.initialized = false;
      this.muted = false;
      this.panicLevel = 0; // 0 = calm, 1 = intense panic
      this.targetPanic = 0;
      this.chimeTimer = 1.6;
      this.beatTimer = 0.5;
      this.chainTimer = 0.2;
      this.lastCoinTime = 0;
      this.coinStep = 0;
      this.paused = false;
      this.biomeTone = 1; // subtle pitch multiplier per biome
    }

    init() {
      if (this.initialized) {
        this.resume();
        return;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;

      try {
        this.ctx = new AC();
      } catch (e) {
        return;
      }

      const ctx = this.ctx;

      // Master bus + gentle compressor
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 18;
      comp.ratio.value = 3.2;
      comp.attack.value = 0.01;
      comp.release.value = 0.22;
      comp.connect(ctx.destination);

      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.78;
      this.master.connect(comp);

      // Sub-buses for smooth calm <-> panic crossfade
      this.calmBus = ctx.createGain();
      this.calmBus.gain.value = 0.85;
      this.calmBus.connect(this.master);

      this.panicBus = ctx.createGain();
      this.panicBus.gain.value = 0.0;
      this.panicBus.connect(this.master);

      this.sfxBus = ctx.createGain();
      this.sfxBus.gain.value = 0.82;
      this.sfxBus.connect(this.master);

      // Simple soft delay/echo acting as ethereal cavern reverb
      this.delayIn = ctx.createGain();
      this.delayIn.gain.value = 0.42;
      const delayL = ctx.createDelay(1.0);
      delayL.delayTime.value = 0.38;
      const fb = ctx.createGain();
      fb.gain.value = 0.44;
      const echoLP = ctx.createBiquadFilter();
      echoLP.type = "lowpass";
      echoLP.frequency.value = 1400;

      this.delayIn.connect(delayL);
      delayL.connect(echoLP);
      echoLP.connect(fb);
      fb.connect(delayL);
      echoLP.connect(this.calmBus);

      // 1) Soothing Ambient Drone Pad (D2, A2, F3 airy shimmer)
      const droneLP = ctx.createBiquadFilter();
      droneLP.type = "lowpass";
      droneLP.frequency.value = 460;
      droneLP.Q.value = 1.2;
      droneLP.connect(this.calmBus);

      const lfo = ctx.createOscillator();
      lfo.type = "sine";
      lfo.frequency.value = 0.09;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 180;
      lfo.connect(lfoGain);
      lfoGain.connect(droneLP.frequency);
      lfo.start();

      const freqs = [73.42, 110.0, 146.83, 174.61 * 0.5]; // Warm low D minor/open fifths
      freqs.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        osc.type = idx % 2 === 0 ? "sine" : "triangle";
        osc.frequency.value = f;
        osc.detune.value = (idx - 1.5) * 4.5;
        const g = ctx.createGain();
        g.gain.value = idx < 2 ? 0.14 : 0.045;
        osc.connect(g);
        g.connect(droneLP);
        osc.start();
        this.droneOscs.push({ osc, baseFreq: f });
      });

      // 2) Continuous Soft Wind Noise Buffer (calm breeze + panic rush)
      const noiseLen = ctx.sampleRate * 3;
      const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < noiseLen; i++) {
        const white = Math.random() * 2 - 1;
        data[i] = (lastOut + 0.025 * white) / 1.025; // pink/brownish soft wind
        lastOut = data[i];
      }
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = noiseBuf;
      windSrc.loop = true;

      this.windFilter = ctx.createBiquadFilter();
      this.windFilter.type = "bandpass";
      this.windFilter.frequency.value = 260;
      this.windFilter.Q.value = 1.4;

      this.windGain = ctx.createGain();
      this.windGain.gain.value = 0.09;

      windSrc.connect(this.windFilter);
      this.windFilter.connect(this.windGain);
      this.windGain.connect(this.master);
      windSrc.start();

      // 3) Panic Dissonant Bowed Cluster (fades in when shadow creature appears)
      this.panicFilter = ctx.createBiquadFilter();
      this.panicFilter.type = "bandpass";
      this.panicFilter.frequency.value = 520;
      this.panicFilter.Q.value = 2.4;
      this.panicFilter.connect(this.panicBus);

      const pFreqs = [69.3, 73.42, 103.83, 207.65, 293.66]; // eerie minor 2nd / tritone tension
      pFreqs.forEach((f, i) => {
        const osc = ctx.createOscillator();
        osc.type = i < 2 ? "sawtooth" : "triangle";
        osc.frequency.value = f;
        osc.detune.value = (i - 2) * 11;
        const g = ctx.createGain();
        g.gain.value = i < 2 ? 0.09 : 0.045;
        osc.connect(g);
        g.connect(this.panicFilter);
        osc.start();
        this.panicDroneOscs.push({ osc, baseFreq: f });
      });

      this.initialized = true;
      this.resume();
    }

    resume() {
      if (this.ctx && this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
    }

    setPaused(paused) {
      this.paused = paused;
      if (!this.initialized || !this.master) return;
      const now = this.ctx.currentTime;
      const target = this.muted ? 0 : paused ? 0.22 : 0.78;
      this.master.gain.setTargetAtTime(target, now, 0.12);
    }

    setMuted(muted) {
      this.muted = muted;
      if (!this.initialized || !this.master) return;
      const now = this.ctx.currentTime;
      this.master.gain.setTargetAtTime(muted ? 0 : (this.paused ? 0.22 : 0.78), now, 0.08);
    }

    setBiomeTone(mult) {
      if (!this.initialized || Math.abs(this.biomeTone - mult) < 0.005) return;
      this.biomeTone = mult;
      const now = this.ctx.currentTime;
      this.droneOscs.forEach((d) => {
        d.osc.frequency.setTargetAtTime(d.baseFreq * mult, now, 1.8);
      });
    }

    setPanic(level) {
      this.targetPanic = Math.max(0, Math.min(1, level));
    }

    update(dt, speedRatio, isGrounded, isPlaying) {
      if (!this.initialized || !this.ctx || this.ctx.state !== "running") return;
      const now = this.ctx.currentTime;

      // Smoothly transition panic level
      const rate = this.targetPanic > this.panicLevel ? 2.8 : 0.9;
      this.panicLevel += (this.targetPanic - this.panicLevel) * Math.min(1, dt * rate);

      // Crossfade calm vs panic buses
      const calmTarget = 0.85 * (1 - this.panicLevel * 0.68);
      const panicTarget = this.panicLevel * 0.72;
      this.calmBus.gain.setTargetAtTime(calmTarget, now, 0.15);
      this.panicBus.gain.setTargetAtTime(panicTarget, now, 0.12);

      // Modulate wind frequency & intensity with bike speed + panic
      const windFreq = 220 + speedRatio * 420 + this.panicLevel * 560;
      const windAmt = (0.06 + speedRatio * 0.09 + this.panicLevel * 0.16) * (this.paused ? 0.3 : 1);
      this.windFilter.frequency.setTargetAtTime(windFreq, now, 0.2);
      this.windGain.gain.setTargetAtTime(windAmt, now, 0.2);

      // Modulate panic bowed filter
      const pf = 340 + this.panicLevel * 760 + Math.sin(now * 3.1) * 120;
      this.panicFilter.frequency.setTargetAtTime(pf, now, 0.12);

      if (this.paused) return;

      // Sparse soothing kalimba / bell chimes (quieter when in danger)
      this.chimeTimer -= dt;
      if (this.chimeTimer <= 0 && this.panicLevel < 0.65) {
        this.playCalmChime();
        this.chimeTimer = 2.0 + Math.random() * 2.8;
      }

      // Panic heartbeat (lub-dub accelerates as creature closes in!)
      if (this.panicLevel > 0.12) {
        const bpm = 68 + this.panicLevel * 82; // 68 -> 150 BPM
        this.beatTimer -= dt;
        if (this.beatTimer <= 0) {
          this.playHeartbeat(0.3 + this.panicLevel * 0.7);
          this.beatTimer = 60 / bpm;
        }
      } else {
        this.beatTimer = 0.25;
      }

      // Subtle bicycle chain/spoke click while riding fast on ground
      if (isPlaying && isGrounded && speedRatio > 0.22) {
        this.chainTimer -= dt;
        if (this.chainTimer <= 0) {
          this.playWheelTick(speedRatio);
          this.chainTimer = Math.max(0.085, 0.23 - speedRatio * 0.11);
        }
      }
    }

    playCalmChime() {
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const note = SCALE_CALM[Math.floor(Math.random() * SCALE_CALM.length)] * this.biomeTone;
      const octave = Math.random() > 0.55 ? 2 : 1;

      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(note * octave, now);

      const overtone = ctx.createOscillator();
      overtone.type = "triangle";
      overtone.frequency.setValueAtTime(note * octave * 2.002, now);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.09, now + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 3.4);

      const og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, now);
      og.gain.linearRampToValueAtTime(0.025, now + 0.02);
      og.gain.exponentialRampToValueAtTime(0.0001, now + 1.2);

      osc.connect(g);
      overtone.connect(og);
      og.connect(g);
      g.connect(this.calmBus);
      g.connect(this.delayIn);

      osc.start(now);
      overtone.start(now);
      osc.stop(now + 3.5);
      overtone.stop(now + 1.3);
    }

    playHeartbeat(intensity) {
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const hit = (offset, freqStart, peak) => {
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freqStart, now + offset);
        osc.frequency.exponentialRampToValueAtTime(34, now + offset + 0.14);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now + offset);
        g.gain.linearRampToValueAtTime(peak * intensity, now + offset + 0.018);
        g.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.22);
        osc.connect(g);
        g.connect(this.sfxBus);
        osc.start(now + offset);
        osc.stop(now + offset + 0.24);
      };
      hit(0, 72, 0.34);
      hit(0.16, 62, 0.22);
    }

    playWheelTick(speedRatio) {
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(220 + Math.random() * 80, now);
      osc.frequency.exponentialRampToValueAtTime(90, now + 0.022);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.012 * speedRatio, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);
      osc.connect(g);
      g.connect(this.sfxBus);
      osc.start(now);
      osc.stop(now + 0.032);
    }

    playCoin() {
      if (!this.initialized || this.muted) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;
      if (now - this.lastCoinTime < 0.7) {
        this.coinStep = Math.min(COIN_NOTES.length - 1, this.coinStep + 1);
      } else {
        this.coinStep = 0;
      }
      this.lastCoinTime = now;
      const f = COIN_NOTES[this.coinStep];

      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 1.015, now + 0.14);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.13, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);

      osc.connect(g);
      g.connect(this.sfxBus);
      g.connect(this.delayIn);
      osc.start(now);
      osc.stop(now + 0.38);
    }

    playBikeBell() {
      if (!this.initialized || this.muted) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const ring = (offset) => {
        [1567.98, 3135.96].forEach((f, idx) => {
          const osc = ctx.createOscillator();
          osc.type = "sine";
          osc.frequency.value = f;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, now + offset);
          g.gain.linearRampToValueAtTime(idx === 0 ? 0.07 : 0.025, now + offset + 0.006);
          g.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.45);
          osc.connect(g);
          g.connect(this.sfxBus);
          osc.start(now + offset);
          osc.stop(now + offset + 0.48);
        });
      };
      ring(0);
      ring(0.14);
    }

    playJump() {
      if (!this.initialized || this.muted) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(340, now + 0.16);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.12, now + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
      osc.connect(g);
      g.connect(this.sfxBus);
      osc.start(now);
      osc.stop(now + 0.21);
    }

    playLand(strength) {
      if (!this.initialized || this.muted) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(95, now);
      osc.frequency.exponentialRampToValueAtTime(38, now + 0.11);
      const g = ctx.createGain();
      g.gain.setValueAtTime(Math.min(0.22, 0.08 + strength * 0.1), now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
      osc.connect(g);
      g.connect(this.sfxBus);
      osc.start(now);
      osc.stop(now + 0.16);
    }

    playCreatureAppear() {
      if (!this.initialized || this.muted) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;

      // Deep eerie sub-drop sting + metallic scrape
      const sub = ctx.createOscillator();
      sub.type = "sawtooth";
      sub.frequency.setValueAtTime(110, now);
      sub.frequency.exponentialRampToValueAtTime(36, now + 0.9);
      const subLP = ctx.createBiquadFilter();
      subLP.type = "lowpass";
      subLP.frequency.setValueAtTime(480, now);
      subLP.frequency.exponentialRampToValueAtTime(90, now + 0.9);
      const subG = ctx.createGain();
      subG.gain.setValueAtTime(0.001, now);
      subG.gain.linearRampToValueAtTime(0.28, now + 0.06);
      subG.gain.exponentialRampToValueAtTime(0.0001, now + 1.2);
      sub.connect(subLP);
      subLP.connect(subG);
      subG.connect(this.sfxBus);
      sub.start(now);
      sub.stop(now + 1.25);

      // Dissonant high shriek shimmer
      [587.33, 622.25].forEach((f) => {
        const osc = ctx.createOscillator();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(f, now);
        osc.frequency.exponentialRampToValueAtTime(f * 0.72, now + 0.85);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.055, now + 0.09);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);
        osc.connect(g);
        g.connect(this.sfxBus);
        osc.start(now);
        osc.stop(now + 1.0);
      });
    }

    playPowerUp(type) {
      if (!this.initialized || this.muted) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const chords = {
        shield: [293.66, 440.0, 587.33, 659.25],
        dash: [220.0, 329.63, 440.0, 659.25],
        flare: [261.63, 392.0, 523.25, 783.99],
        magnet: [329.63, 493.88, 659.25],
      };
      const notes = chords[type] || chords.shield;
      notes.forEach((f, i) => {
        const osc = ctx.createOscillator();
        osc.type = type === "dash" ? "sawtooth" : "sine";
        osc.frequency.setValueAtTime(f * (type === "dash" ? 0.7 : 1), now + i * 0.045);
        if (type === "dash") {
          osc.frequency.exponentialRampToValueAtTime(f * 1.45, now + i * 0.045 + 0.35);
        }
        const flt = ctx.createBiquadFilter();
        flt.type = "lowpass";
        flt.frequency.value = type === "dash" ? 1100 : 2200;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now + i * 0.045);
        g.gain.linearRampToValueAtTime(0.085, now + i * 0.045 + 0.05);
        g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.045 + 0.9);
        osc.connect(flt);
        flt.connect(g);
        g.connect(this.sfxBus);
        g.connect(this.delayIn);
        osc.start(now + i * 0.045);
        osc.stop(now + i * 0.045 + 0.95);
      });
    }

    playBanish() {
      if (!this.initialized || this.muted) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(52, now + 0.45);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.28, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
      osc.connect(g);
      g.connect(this.sfxBus);
      osc.start(now);
      osc.stop(now + 0.6);

      [523.25, 783.99, 1046.5].forEach((f, i) => {
        const bell = ctx.createOscillator();
        bell.type = "sine";
        bell.frequency.value = f;
        const bg = ctx.createGain();
        bg.gain.setValueAtTime(0.0001, now + i * 0.03);
        bg.gain.linearRampToValueAtTime(0.07, now + i * 0.03 + 0.02);
        bg.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);
        bell.connect(bg);
        bg.connect(this.delayIn);
        bell.connect(this.sfxBus);
        bell.start(now + i * 0.03);
        bell.stop(now + 0.7);
      });
    }

    playCrash() {
      if (!this.initialized || this.muted) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(28, now + 0.55);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 320;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.32, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.7);
      osc.connect(lp);
      lp.connect(g);
      g.connect(this.sfxBus);
      osc.start(now);
      osc.stop(now + 0.72);
    }

    playEscape() {
      if (!this.initialized || this.muted) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;
      [293.66, 440.0, 587.33].forEach((f, i) => {
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.value = f;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now + i * 0.07);
        g.gain.linearRampToValueAtTime(0.07, now + i * 0.07 + 0.05);
        g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.07 + 1.1);
        osc.connect(g);
        g.connect(this.delayIn);
        g.connect(this.calmBus);
        osc.start(now + i * 0.07);
        osc.stop(now + i * 0.07 + 1.2);
      });
    }
  }

  window.HollowAudio = HollowAudio;
})();
