import { useCallback, useEffect, useRef, useState } from 'react';

export type SignalSource = 'off' | 'synth' | 'tone' | 'mic';

export interface MeterSnapshot {
  peakL: number;
  peakR: number;
  rmsL: number;
  rmsR: number;
  dbL: number;
  dbR: number;
  clipL: boolean;
  clipR: boolean;
  waveform: Float32Array;
}

function linearToDb(value: number): number {
  if (value <= 0.0001) return -60;
  return Math.max(-60, Math.min(6, 20 * Math.log10(value)));
}

export function useStudioAudio(gainDb: number, mute: boolean) {
  const [source, setSource] = useState<SignalSource>('synth');
  const [isAudioStarted, setIsAudioStarted] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [monitorOutput, setMonitorOutput] = useState(false);

  const ctxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const monitorGainRef = useRef<GainNode | null>(null);
  const analyserLRef = useRef<AnalyserNode | null>(null);
  const analyserRRef = useRef<AnalyserNode | null>(null);
  const stopSourceRef = useRef<(() => void) | null>(null);

  const timeBufLRef = useRef<Float32Array<ArrayBuffer>>(new Float32Array(new ArrayBuffer(512 * 4)));
  const timeBufRRef = useRef<Float32Array<ArrayBuffer>>(new Float32Array(new ArrayBuffer(512 * 4)));
  const simPhaseRef = useRef(0);

  // Sync gain & mute smoothly without audio clicks
  useEffect(() => {
    const ctx = ctxRef.current;
    const gainNode = gainNodeRef.current;
    if (ctx && gainNode) {
      const targetGain = mute ? 0 : Math.pow(10, gainDb / 20);
      gainNode.gain.setTargetAtTime(targetGain, ctx.currentTime, 0.015);
    }
  }, [gainDb, mute]);

  useEffect(() => {
    const ctx = ctxRef.current;
    const mon = monitorGainRef.current;
    if (ctx && mon) {
      mon.gain.setTargetAtTime(monitorOutput ? 0.35 : 0, ctx.currentTime, 0.02);
    }
  }, [monitorOutput]);

  const stopActiveNodes = useCallback(() => {
    if (stopSourceRef.current) {
      stopSourceRef.current();
      stopSourceRef.current = null;
    }
  }, []);

  const ensureContext = useCallback(async () => {
    if (!ctxRef.current) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const gain = ctx.createGain();
      const mon = ctx.createGain();
      const splitter = ctx.createChannelSplitter(2);
      const analyserL = ctx.createAnalyser();
      const analyserR = ctx.createAnalyser();

      analyserL.fftSize = 512;
      analyserR.fftSize = 512;

      gain.gain.value = mute ? 0 : Math.pow(10, gainDb / 20);
      mon.gain.value = monitorOutput ? 0.35 : 0;

      gain.connect(splitter);
      splitter.connect(analyserL, 0);
      splitter.connect(analyserR, 1);

      gain.connect(mon);
      mon.connect(ctx.destination);

      ctxRef.current = ctx;
      gainNodeRef.current = gain;
      monitorGainRef.current = mon;
      analyserLRef.current = analyserL;
      analyserRRef.current = analyserR;
    }

    if (ctxRef.current.state === 'suspended') {
      await ctxRef.current.resume();
    }
    return ctxRef.current;
  }, [gainDb, mute, monitorOutput]);

  const selectSource = useCallback(
    async (next: SignalSource) => {
      setAudioError(null);
      stopActiveNodes();
      setSource(next);

      if (next === 'off') {
        setIsAudioStarted(false);
        return;
      }

      if (next === 'synth' && !monitorOutput && !isAudioStarted) {
        // Keep simulated animation silky even before user clicks monitor/mic
        return;
      }

      try {
        const ctx = await ensureContext();
        const bus = gainNodeRef.current!;

        if (next === 'tone') {
          const osc = ctx.createOscillator();
          const trim = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = 1000;
          trim.gain.value = 0.25;
          osc.connect(trim);
          trim.connect(bus);
          osc.start();
          setIsAudioStarted(true);
          stopSourceRef.current = () => {
            try {
              osc.stop();
              osc.disconnect();
              trim.disconnect();
            } catch {
              // ignore already stopped
            }
          };
          return;
        }

        if (next === 'synth') {
          const freqs = [220, 261.63, 329.63, 392.0];
          const oscs: OscillatorNode[] = [];
          const gains: GainNode[] = [];
          const panners: StereoPannerNode[] = [];
          const master = ctx.createGain();
          master.gain.value = 0.22;
          master.connect(bus);

          freqs.forEach((f, idx) => {
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            const pan = ctx.createStereoPanner();
            osc.type = idx % 2 === 0 ? 'triangle' : 'sine';
            osc.frequency.value = f;
            pan.pan.value = idx % 2 === 0 ? -0.45 : 0.45;
            g.gain.value = idx === 0 ? 0.45 : 0.28;
            osc.connect(g);
            g.connect(pan);
            pan.connect(master);
            osc.start();
            oscs.push(osc);
            gains.push(g);
            panners.push(pan);
          });

          const interval = window.setInterval(() => {
            const now = ctx.currentTime;
            const step = Math.floor(now * 2) % 4;
            gains.forEach((g, idx) => {
              const target = idx === step ? 0.52 : idx === 0 ? 0.32 : 0.14;
              g.gain.setTargetAtTime(target, now, 0.08);
            });
          }, 250);

          setIsAudioStarted(true);
          stopSourceRef.current = () => {
            window.clearInterval(interval);
            oscs.forEach((o) => {
              try {
                o.stop();
                o.disconnect();
              } catch {
                // ignore
              }
            });
            gains.forEach((g) => g.disconnect());
            panners.forEach((p) => p.disconnect());
            master.disconnect();
          };
          return;
        }

        if (next === 'mic') {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          const mic = ctx.createMediaStreamSource(stream);
          mic.connect(bus);
          setIsAudioStarted(true);
          stopSourceRef.current = () => {
            mic.disconnect();
            stream.getTracks().forEach((t) => t.stop());
          };
        }
      } catch {
        setAudioError('Не вдалося отримати доступ до аудіопристрою. Перевірте дозвіл мікрофона.');
        setSource('synth');
        setIsAudioStarted(false);
      }
    },
    [ensureContext, isAudioStarted, monitorOutput, stopActiveNodes]
  );

  const toggleMonitor = useCallback(async () => {
    const next = !monitorOutput;
    setMonitorOutput(next);
    if (next && source !== 'off' && !isAudioStarted) {
      await ensureContext();
      // Start active Web Audio signal when enabling live speaker monitoring
      if (source === 'synth' || source === 'tone') {
        const ctx = ctxRef.current!;
        const bus = gainNodeRef.current!;
        stopActiveNodes();

        if (source === 'tone') {
          const osc = ctx.createOscillator();
          const trim = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = 1000;
          trim.gain.value = 0.25;
          osc.connect(trim);
          trim.connect(bus);
          osc.start();
          stopSourceRef.current = () => {
            try {
              osc.stop();
              osc.disconnect();
              trim.disconnect();
            } catch {
              // ignore
            }
          };
        } else {
          const freqs = [220, 261.63, 329.63, 392.0];
          const master = ctx.createGain();
          master.gain.value = 0.22;
          master.connect(bus);
          const oscs = freqs.map((f, idx) => {
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            const pan = ctx.createStereoPanner();
            osc.type = idx % 2 === 0 ? 'triangle' : 'sine';
            osc.frequency.value = f;
            pan.pan.value = idx % 2 === 0 ? -0.45 : 0.45;
            g.gain.value = idx === 0 ? 0.4 : 0.2;
            osc.connect(g);
            g.connect(pan);
            pan.connect(master);
            osc.start();
            return osc;
          });
          stopSourceRef.current = () => {
            oscs.forEach((o) => {
              try {
                o.stop();
                o.disconnect();
              } catch {
                // ignore
              }
            });
            master.disconnect();
          };
        }
        setIsAudioStarted(true);
      }
    }
  }, [ensureContext, isAudioStarted, monitorOutput, source, stopActiveNodes]);

  // Read live meter data without triggering React re-renders inside animation loop
  const sampleMeters = useCallback((): MeterSnapshot => {
    const bufL = timeBufLRef.current;
    const bufR = timeBufRRef.current;

    if (source === 'off') {
      bufL.fill(0);
      return {
        peakL: 0,
        peakR: 0,
        rmsL: 0,
        rmsR: 0,
        dbL: -60,
        dbR: -60,
        clipL: false,
        clipR: false,
        waveform: bufL,
      };
    }

    if (isAudioStarted && analyserLRef.current && analyserRRef.current) {
      analyserLRef.current.getFloatTimeDomainData(bufL);
      analyserRRef.current.getFloatTimeDomainData(bufR);

      let peakL = 0;
      let peakR = 0;
      let sumL = 0;
      let sumR = 0;
      for (let i = 0; i < bufL.length; i++) {
        const l = Math.abs(bufL[i]);
        const r = Math.abs(bufR[i]);
        if (l > peakL) peakL = l;
        if (r > peakR) peakR = r;
        sumL += l * l;
        sumR += r * r;
      }
      const rmsL = Math.sqrt(sumL / bufL.length);
      const rmsR = Math.sqrt(sumR / bufR.length);
      return {
        peakL,
        peakR,
        rmsL,
        rmsR,
        dbL: linearToDb(peakL),
        dbR: linearToDb(peakR),
        clipL: peakL >= 0.99,
        clipR: peakR >= 0.99,
        waveform: bufL,
      };
    }

    // Smooth mathematical preview signal for immediate visual feedback on page load
    simPhaseRef.current += 0.045;
    const t = simPhaseRef.current;
    const gainLin = mute ? 0 : Math.pow(10, gainDb / 20);
    const pulse = source === 'tone' ? 0.55 : 0.34 + 0.24 * Math.abs(Math.sin(t * 0.7)) + 0.14 * Math.abs(Math.sin(t * 1.9));
    const peakL = Math.min(1.15, pulse * gainLin * (0.94 + 0.08 * Math.sin(t * 1.3)));
    const peakR = Math.min(1.15, pulse * gainLin * (0.91 + 0.1 * Math.cos(t * 1.1)));

    for (let i = 0; i < bufL.length; i++) {
      const phase = (i / bufL.length) * Math.PI * 2;
      if (source === 'tone') {
        bufL[i] = Math.sin(phase * 6 + t * 5) * peakL * 0.85;
      } else {
        bufL[i] =
          (Math.sin(phase * 3 + t * 4) * 0.55 +
            Math.sin(phase * 7 - t * 2.5) * 0.3 +
            Math.sin(phase * 13 + t * 6) * 0.15) *
          peakL *
          0.78;
      }
    }

    return {
      peakL,
      peakR,
      rmsL: peakL * 0.707,
      rmsR: peakR * 0.707,
      dbL: linearToDb(peakL),
      dbR: linearToDb(peakR),
      clipL: peakL >= 0.99,
      clipR: peakR >= 0.99,
      waveform: bufL,
    };
  }, [gainDb, isAudioStarted, mute, source]);

  useEffect(() => {
    return () => {
      stopActiveNodes();
      if (ctxRef.current) {
        ctxRef.current.close().catch(() => {});
      }
    };
  }, [stopActiveNodes]);

  return {
    source,
    selectSource,
    monitorOutput,
    toggleMonitor,
    isAudioStarted,
    audioError,
    sampleMeters,
  };
}
