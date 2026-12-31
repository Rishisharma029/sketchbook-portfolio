/**
 * Gentle synthesized cotton-paper page-flip rustle using the Web Audio API.
 * Zero external audio assets needed.
 */
let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    audioCtx = new Ctor();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playPageFlipSound(direction: 'next' | 'prev' = 'next'): void {
  const ctx = getCtx();
  if (!ctx) return;

  try {
    const duration = 0.22;
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * duration);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);

    // Warm soft noise envelope resembling cotton sketchbook paper turning
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const env = Math.sin(Math.pow(t, 0.72) * Math.PI) * (1 - t * 0.28);
      data[i] = (Math.random() * 2 - 1) * env;
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    const startFreq = direction === 'next' ? 1150 : 980;
    const endFreq = direction === 'next' ? 2400 : 1850;
    filter.frequency.setValueAtTime(startFreq, ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(endFreq, ctx.currentTime + duration * 0.7);
    filter.Q.value = 0.9;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.09, ctx.currentTime + 0.045);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    source.start();
  } catch {
    // Ignore audio errors on restricted devices
  }
}

export const CLOTH_COVERS: { id: string; label: string; color: string; ink: string }[] = [
  { id: 'linen-cobalt', label: 'Cobalt', color: '#2b548f', ink: '#f4f6fa' },
  { id: 'linen-charcoal', label: 'Charcoal', color: '#1f1f1e', ink: '#e8e7e2' },
  { id: 'linen-cream', label: 'Natural', color: '#e9e4d8', ink: '#292723' },
  { id: 'linen-olive', label: 'Olive', color: '#4c5344', ink: '#f1f0ea' },
  { id: 'linen-clay', label: 'Clay', color: '#7a4b3f', ink: '#f6eee9' },
];
