// Faux micro injecté avant le chargement de la page : getUserMedia renvoie un flux Web Audio
// qui joue un coup de fût synthétique (modes de membrane + burst d'attaque) toutes les 1,5 s,
// sur fond de léger bruit. La fréquence se change en direct via window.__fakeF0 ; window.__fakeSeq
// (tableau de fréquences) impose les prochains coups un par un, avant de revenir à __fakeF0 ;
// window.__fakeModes (tableau [ratio, amplitude, constante de temps]) remplace les modes du fût, pour jouer
// un fût aux modes exactement harmoniques, ou sans fondamental comme une grosse caisse mal captée.
(() => {
  window.__fakeF0 = window.__fakeF0 || 200;
  window.__fakeHits = 0;
  const MODES = [
    [1, 1, 0.35],
    [1.594, 0.6, 0.12],
    [2.136, 0.4, 0.08],
    [2.296, 0.3, 0.07],
    [2.653, 0.25, 0.05],
  ];
  navigator.mediaDevices.enumerateDevices = async () => [
    { kind: "audioinput", deviceId: "fake", groupId: "g", label: "Micro de test (synthétique)", toJSON() {} },
  ];
  navigator.mediaDevices.getUserMedia = async () => {
    const ctx = new AudioContext();
    await ctx.resume();
    const sr = ctx.sampleRate;
    const dest = ctx.createMediaStreamDestination();
    // Bruit de fond continu.
    const nb = ctx.createBuffer(1, sr * 2, sr);
    const nd = nb.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = (Math.random() * 2 - 1) * 0.003;
    const ns = ctx.createBufferSource();
    ns.buffer = nb;
    ns.loop = true;
    ns.connect(dest);
    ns.start();
    const hit = () => {
      const f0 = window.__fakeSeq && window.__fakeSeq.length ? window.__fakeSeq.shift() : window.__fakeF0;
      const b = ctx.createBuffer(1, sr, sr);
      const d = b.getChannelData(0);
      const modes = window.__fakeModes || MODES;
      const ph = modes.map(() => Math.random() * 6.283);
      for (let i = 0; i < d.length; i++) {
        const t = i / sr;
        let s = 0;
        for (let m = 0; m < modes.length; m++) s += modes[m][1] * Math.exp(-t / modes[m][2]) * Math.sin(6.2832 * f0 * modes[m][0] * t + ph[m]);
        s += 0.8 * Math.exp(-t / 0.006) * (Math.random() * 2 - 1);
        d[i] = 0.3 * s;
      }
      const src = ctx.createBufferSource();
      src.buffer = b;
      src.connect(dest);
      src.start();
      window.__fakeHits++;
    };
    setTimeout(hit, 400);
    setInterval(hit, 1500);
    const stream = dest.stream;
    const track = stream.getAudioTracks()[0];
    // getSettings d'une piste Web Audio ne renvoie pas les contraintes : on imite un micro réel.
    const orig = track.getSettings.bind(track);
    track.getSettings = () => ({ ...orig(), echoCancellation: false, noiseSuppression: false, autoGainControl: false, sampleRate: sr });
    Object.defineProperty(track, "label", { value: "Micro de test (synthétique)" });
    return stream;
  };
})();
