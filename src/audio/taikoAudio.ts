import type { SoundType } from 'donkaka-chart';

/**
 * 低遅延 Web Audio API 和太鼓シンセサイザー
 * 既存 donkaka の taikoAudio.ts をベースに、
 * - latencyHint: 'interactive'
 * - ノイズバッファの事前生成（打鍵時の GC・ループ負荷ゼロ）
 * を行い、スマホ連打・同時打ちでも遅延なく鳴るように最適化。
 */
export class TaikoAudio {
  private ctx: AudioContext | null = null;
  private donNoiseBuffer: AudioBuffer | null = null;
  private kaNoiseBuffer: AudioBuffer | null = null;
  private unlocked = false;

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });
      this.donNoiseBuffer = this.createNoiseBuffer(this.ctx, 0.06);
      this.kaNoiseBuffer = this.createNoiseBuffer(this.ctx, 0.16);
      this.unlocked = false;
    }
    return this.ctx;
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  /**
   * ユーザー操作直後に呼び出して AudioContext を即時アンロックする
   */
  async resume(): Promise<void> {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (!this.unlocked) {
      // iOS Safari 等での無音ロック解除用 1サンプル再生
      const silent = ctx.createBuffer(1, 1, ctx.sampleRate);
      const src = ctx.createBufferSource();
      src.buffer = silent;
      src.connect(ctx.destination);
      src.start(0);
      this.unlocked = true;
    }
  }

  /** 同期的にコンテキスト状態だけ整えて再生に備える */
  unlockSync(): AudioContext {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    return ctx;
  }

  get currentTime(): number {
    return this.ctx?.currentTime ?? 0;
  }

  /** カウントイン・メトロノーム用拍子木クリック音 */
  playClick(when?: number, isAccent = false, volume = 0.55): void {
    const ctx = this.unlockSync();
    const t = when ?? ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isAccent ? 1480 : 980, t);
    osc.frequency.exponentialRampToValueAtTime(isAccent ? 740 : 520, t + 0.035);

    gain.gain.setValueAtTime(volume * 0.45, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(t);
    osc.stop(t + 0.06);
  }

  /**
   * 指定した太鼓音種を即時または予約時刻に再生する
   */
  play(sound: SoundType, when?: number, volume = 1.0): void {
    const ctx = this.unlockSync();
    const t = when ?? ctx.currentTime;

    switch (sound) {
      case 'don':
        this.playDon(ctx, t, volume, true);
        break;
      case 'do':
        this.playDon(ctx, t, volume * 0.72, false);
        break;
      case 'ka':
        this.playKa(ctx, t, volume, true);
        break;
      case 'ka_sharp':
        this.playKa(ctx, t, volume * 0.82, false);
        break;
    }
  }

  private playDon(
    ctx: AudioContext,
    when: number,
    volume: number,
    strong: boolean,
  ): void {
    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(1, when);
    masterGain.connect(ctx.destination);

    // 胴鳴り（太い低音ピッチエンベロープ）
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const baseFreq = strong ? 88 : 80;
    osc.frequency.setValueAtTime(baseFreq * 2.6, when);
    osc.frequency.exponentialRampToValueAtTime(baseFreq, when + 0.048);

    const oscGain = ctx.createGain();
    oscGain.gain.setValueAtTime(volume * 0.85, when);
    oscGain.gain.exponentialRampToValueAtTime(0.001, when + (strong ? 0.65 : 0.42));

    osc.connect(oscGain);
    oscGain.connect(masterGain);

    // バチが皮に当たるアタックノイズ
    if (this.donNoiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.donNoiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(strong ? 360 : 280, when);

      const noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(volume * 0.58, when);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, when + 0.05);

      noise.connect(filter);
      filter.connect(noiseGain);
      noiseGain.connect(masterGain);

      noise.start(when);
      noise.stop(when + 0.06);
    }

    osc.start(when);
    osc.stop(when + (strong ? 0.7 : 0.45));
  }

  private playKa(
    ctx: AudioContext,
    when: number,
    volume: number,
    strong: boolean,
  ): void {
    // 縁打ちの高音アタックノイズ
    if (this.kaNoiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.kaNoiseBuffer;

      const highpass = ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.setValueAtTime(strong ? 3400 : 2600, when);
      highpass.Q.setValueAtTime(1.4, when);

      const bandpass = ctx.createBiquadFilter();
      bandpass.type = 'bandpass';
      bandpass.frequency.setValueAtTime(strong ? 4900 : 4100, when);
      bandpass.Q.setValueAtTime(1.8, when);

      const noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(volume * 0.95, when);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, when + (strong ? 0.14 : 0.1));

      noise.connect(highpass);
      highpass.connect(bandpass);
      bandpass.connect(noiseGain);
      noiseGain.connect(ctx.destination);

      noise.start(when);
      noise.stop(when + 0.16);
    }

    // 木製リムの硬質な芯
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(strong ? 1150 : 940, when);
    osc.frequency.exponentialRampToValueAtTime(210, when + 0.045);

    const oscGain = ctx.createGain();
    oscGain.gain.setValueAtTime(volume * 0.28, when);
    oscGain.gain.exponentialRampToValueAtTime(0.001, when + 0.055);

    osc.connect(oscGain);
    oscGain.connect(ctx.destination);

    osc.start(when);
    osc.stop(when + 0.065);
  }

  dispose(): void {
    void this.ctx?.close();
    this.ctx = null;
    this.donNoiseBuffer = null;
    this.kaNoiseBuffer = null;
    this.unlocked = false;
  }
}

export const taikoAudio = new TaikoAudio();
