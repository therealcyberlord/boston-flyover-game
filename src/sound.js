// Every sound is made here with Web Audio, so there is nothing to download or credit.
export function newSound(ctx) {
  const master = new GainNode(ctx);
  master.connect(ctx.destination);
  const noise = new AudioBuffer({ length: ctx.sampleRate * 2, sampleRate: ctx.sampleRate });
  noise.getChannelData(0).forEach((_, i, data) => (data[i] = Math.random() * 2 - 1));
  const hiss = () => new AudioBufferSourceNode(ctx, { buffer: noise, loop: true });
  const filter = (type, frequency) => new BiquadFilterNode(ctx, { type, frequency });

  // the engine: a saw at the rate the blades pass, and one near half of it, slightly out of tune
  const hum = filter('lowpass', 450);
  hum.connect(new GainNode(ctx, { gain: 0.08 })).connect(master);
  const blades = [1, 0.505].map((ratio) => {
    const o = new OscillatorNode(ctx, { type: 'sawtooth', frequency: 60 * ratio });
    o.connect(hum);
    o.start();
    return { ratio, frequency: o.frequency };
  });

  const rushing = (frequency) => {
    const source = hiss(),
      band = filter('bandpass', frequency),
      volume = new GainNode(ctx, { gain: 0 });
    source.connect(band).connect(volume).connect(master);
    source.start();
    return { frequency: band.frequency, gain: volume.gain };
  };
  const wind = rushing(300),
    water = rushing(1500);

  const ease = (param, goal) => param.setTargetAtTime(goal, ctx.currentTime, 0.1); // no clicks

  /** Plays a source once: a fast rise, then dying away. */
  const once = (source, level, length, out = source, at = ctx.currentTime) => {
    const volume = new GainNode(ctx, { gain: 0 });
    out.connect(volume).connect(master);
    volume.gain.setValueAtTime(0, at);
    volume.gain.linearRampToValueAtTime(level, at + 0.01);
    volume.gain.exponentialRampToValueAtTime(0.001, at + length);
    source.start(at);
    source.stop(at + length);
  };
  const sweep = (param, from, to, length) => {
    param.setValueAtTime(from, ctx.currentTime);
    param.exponentialRampToValueAtTime(to, ctx.currentTime + length);
  };
  /** A hit: noise that gets duller, over a low thump that drops. */
  const burst = (level, length, bright, dull, high, low) => {
    const source = hiss(),
      muffle = filter('lowpass', bright),
      thump = new OscillatorNode(ctx);
    sweep(muffle.frequency, bright, dull, length);
    sweep(thump.frequency, high, low, 0.3);
    once(source, level, length, source.connect(muffle));
    once(thump, level, 0.5);
  };

  return {
    update({ speed }, touch) {
      for (const b of blades) ease(b.frequency, (52 + 0.32 * speed) * b.ratio);
      ease(wind.gain, 0.2 * (speed / 150) ** 2);
      ease(wind.frequency, 300 + 6 * speed);
      ease(water.gain, 0.35 * touch ** 2 * (speed / 150));
    },
    splash: () => burst(0.4, 1, 4000, 400, 120, 45),
    crash: () => burst(0.5, 1.5, 1200, 100, 80, 30),
    chime() {
      [784, 1175, 1568].forEach((frequency, i) => once(new OscillatorNode(ctx, { frequency }), 0.15, 0.8, undefined, ctx.currentTime + i * 0.09));
    },
  };
}
