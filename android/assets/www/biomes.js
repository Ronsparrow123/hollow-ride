/* Atmospheric Biomes for Hollow Ride
 * Seamless blending between mountains, deserts, snow, smoke, viaducts, and misty woods.
 */
(function () {
  "use strict";

  const BIOMES = [
    {
      id: "woods",
      name: "Whisper Woods",
      subtitle: "Where the fog remembers",
      skyTop: [12, 16, 20],
      skyMid: [38, 45, 52],
      skyBot: [92, 102, 108],
      fogColor: [116, 126, 132],
      mountainFar: [28, 34, 40],
      mountainMid: [18, 22, 26],
      groundColor: [8, 9, 11],
      rimColor: [176, 190, 198],
      rayColor: "rgba(218, 232, 240, 0.08)",
      amp1: 42,
      amp2: 18,
      amp3: 6,
      particleType: "spore",
      particleCount: 44,
      toneMult: 1.0,
      propType: "pine",
    },
    {
      id: "mountains",
      name: "Black Peaks",
      subtitle: "High silence among the stones",
      skyTop: [10, 13, 18],
      skyMid: [30, 36, 46],
      skyBot: [82, 92, 104],
      fogColor: [104, 115, 128],
      mountainFar: [24, 30, 38],
      mountainMid: [14, 17, 22],
      groundColor: [7, 8, 10],
      rimColor: [170, 184, 202],
      rayColor: "rgba(205, 220, 240, 0.075)",
      amp1: 68,
      amp2: 26,
      amp3: 9,
      particleType: "ash",
      particleCount: 50,
      toneMult: 0.94,
      propType: "rock_pine",
    },
    {
      id: "desert",
      name: "Ashen Desert",
      subtitle: "Pale dust over forgotten tracks",
      skyTop: [20, 18, 16],
      skyMid: [58, 53, 47],
      skyBot: [122, 112, 98],
      fogColor: [142, 131, 116],
      mountainFar: [44, 40, 35],
      mountainMid: [26, 23, 20],
      groundColor: [10, 9, 8],
      rimColor: [212, 198, 174],
      rayColor: "rgba(240, 222, 190, 0.085)",
      amp1: 48,
      amp2: 20,
      amp3: 4,
      particleType: "sand",
      particleCount: 64,
      toneMult: 1.06,
      propType: "desert",
    },
    {
      id: "snow",
      name: "Hollow Snow",
      subtitle: "Cold light beneath a hollow sky",
      skyTop: [16, 22, 30],
      skyMid: [58, 69, 82],
      skyBot: [142, 155, 168],
      fogColor: [168, 180, 192],
      mountainFar: [48, 58, 70],
      mountainMid: [28, 34, 42],
      groundColor: [11, 14, 18],
      rimColor: [228, 238, 248],
      rayColor: "rgba(232, 242, 252, 0.10)",
      amp1: 40,
      amp2: 16,
      amp3: 5,
      particleType: "snow",
      particleCount: 95,
      toneMult: 1.12,
      propType: "birch",
    },
    {
      id: "smoke",
      name: "Smoke Marsh",
      subtitle: "Soot hangs low over the reeds",
      skyTop: [9, 9, 10],
      skyMid: [28, 26, 26],
      skyBot: [72, 68, 64],
      fogColor: [88, 84, 78],
      mountainFar: [22, 20, 20],
      mountainMid: [13, 12, 12],
      groundColor: [6, 6, 6],
      rimColor: [152, 144, 134],
      rayColor: "rgba(195, 182, 164, 0.06)",
      amp1: 28,
      amp2: 12,
      amp3: 7,
      particleType: "smoke",
      particleCount: 60,
      toneMult: 0.89,
      propType: "industrial",
    },
    {
      id: "viaduct",
      name: "Silent Viaduct",
      subtitle: "Old iron suspended in the mist",
      skyTop: [12, 14, 18],
      skyMid: [42, 46, 52],
      skyBot: [108, 114, 120],
      fogColor: [128, 134, 140],
      mountainFar: [30, 34, 38],
      mountainMid: [17, 19, 22],
      groundColor: [8, 9, 10],
      rimColor: [192, 200, 208],
      rayColor: "rgba(220, 228, 236, 0.08)",
      amp1: 30,
      amp2: 10,
      amp3: 4,
      particleType: "ember",
      particleCount: 48,
      toneMult: 0.97,
      propType: "viaduct",
    },
  ];

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function lerpRGB(c1, c2, t) {
    return [
      Math.round(lerp(c1[0], c2[0], t)),
      Math.round(lerp(c1[1], c2[1], t)),
      Math.round(lerp(c1[2], c2[2], t)),
    ];
  }

  function rgb(c, a) {
    if (a === undefined) return `rgb(${c[0]},${c[1]},${c[2]})`;
    return `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  }

  function blendBiomes(a, b, t) {
    return {
      skyTop: lerpRGB(a.skyTop, b.skyTop, t),
      skyMid: lerpRGB(a.skyMid, b.skyMid, t),
      skyBot: lerpRGB(a.skyBot, b.skyBot, t),
      fogColor: lerpRGB(a.fogColor, b.fogColor, t),
      mountainFar: lerpRGB(a.mountainFar, b.mountainFar, t),
      mountainMid: lerpRGB(a.mountainMid, b.mountainMid, t),
      groundColor: lerpRGB(a.groundColor, b.groundColor, t),
      rimColor: lerpRGB(a.rimColor, b.rimColor, t),
      rayColor: t < 0.5 ? a.rayColor : b.rayColor,
      amp1: lerp(a.amp1, b.amp1, t),
      amp2: lerp(a.amp2, b.amp2, t),
      amp3: lerp(a.amp3, b.amp3, t),
      toneMult: lerp(a.toneMult, b.toneMult, t),
      dominant: t < 0.5 ? a : b,
    };
  }

  window.HollowBiomes = {
    BIOMES,
    lerp,
    lerpRGB,
    rgb,
    blendBiomes,
  };
})();
