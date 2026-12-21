import { useEffect, useRef } from 'react';
import { MeterSnapshot } from '../hooks/useStudioAudio';

interface PluginMeterCanvasProps {
  sampleMeters: () => MeterSnapshot;
  muted: boolean;
  codecLabel: string;
}

export function PluginMeterCanvas({ sampleMeters, muted, codecLabel }: PluginMeterCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const holdRef = useRef({ l: -60, r: -60, decayL: 0, decayR: 0 });
  const clipTimerRef = useRef({ l: 0, r: 0 });
  const corrSmoothRef = useRef(0.85);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    const dbToNorm = (db: number) => Math.max(0, Math.min(1, (db + 60) / 60));

    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      const w = rect.width;
      const h = rect.height;
      const snap = sampleMeters();

      ctx.clearRect(0, 0, w, h);

      // Background recess
      ctx.fillStyle = '#0d0f13';
      ctx.fillRect(0, 0, w, h);

      // Oscilloscope area
      const waveTop = 10;
      const waveH = Math.max(70, h * 0.44);
      const waveMid = waveTop + waveH / 2;

      ctx.strokeStyle = '#1d222c';
      ctx.lineWidth = 1;
      for (let i = 0; i <= 4; i++) {
        const y = waveTop + (waveH / 4) * i;
        ctx.beginPath();
        ctx.moveTo(16, y);
        ctx.lineTo(w - 16, y);
        ctx.stroke();
      }
      for (let i = 1; i < 6; i++) {
        const x = 16 + ((w - 32) / 6) * i;
        ctx.beginPath();
        ctx.moveTo(x, waveTop);
        ctx.lineTo(x, waveTop + waveH);
        ctx.stroke();
      }

      // Waveform path
      ctx.beginPath();
      const wf = snap.waveform;
      const drawW = w - 32;
      for (let i = 0; i < wf.length; i++) {
        const x = 16 + (i / (wf.length - 1)) * drawW;
        const y = waveMid - wf[i] * (waveH * 0.44);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = muted
        ? '#4b5563'
        : snap.packetDropped
          ? '#ef4444'
          : '#e5a93b';
      ctx.lineWidth = 1.75;
      ctx.stroke();

      // Top-left LUFS & Top-right status
      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#9aa3b2';
      const lufsStr = snap.lufsShortTerm <= -59 ? '-∞' : snap.lufsShortTerm.toFixed(1);
      ctx.fillText(`Short-Term: ${lufsStr} LUFS`, 20, waveTop + 14);

      ctx.textAlign = 'right';
      if (snap.packetDropped && !muted) {
        ctx.fillStyle = '#ef4444';
        ctx.fillText('ВТРАТА ПАКЕТА', w - 20, waveTop + 14);
      } else {
        ctx.fillStyle = '#6c7587';
        ctx.fillText(muted ? 'ПОТІК ПРИГЛУШЕНО' : codecLabel, w - 20, waveTop + 14);
      }
      ctx.textAlign = 'left';

      // Peak hold updates
      const hold = holdRef.current;
      if (snap.dbL >= hold.l) {
        hold.l = snap.dbL;
        hold.decayL = 40;
      } else if (hold.decayL > 0) hold.decayL--;
      else hold.l = Math.max(-60, hold.l - 0.6);

      if (snap.dbR >= hold.r) {
        hold.r = snap.dbR;
        hold.decayR = 40;
      } else if (hold.decayR > 0) hold.decayR--;
      else hold.r = Math.max(-60, hold.r - 0.6);

      if (snap.clipL) clipTimerRef.current.l = 60;
      else if (clipTimerRef.current.l > 0) clipTimerRef.current.l--;
      if (snap.clipR) clipTimerRef.current.r = 60;
      else if (clipTimerRef.current.r > 0) clipTimerRef.current.r--;

      // Stereo meters section
      const meterStartY = waveTop + waveH + 18;
      const labelX = 16;
      const barX = 36;
      const readoutW = 62;
      const barW = Math.max(80, w - barX - readoutW - 22);
      const barH = 12;

      const drawMeterBar = (
        label: string,
        y: number,
        db: number,
        holdDb: number,
        clipping: boolean
      ) => {
        ctx.fillStyle = '#9aa3b2';
        ctx.font = '600 11px "JetBrains Mono", monospace';
        ctx.fillText(label, labelX, y + 10);

        ctx.fillStyle = '#1b1f28';
        ctx.fillRect(barX, y, barW, barH);

        const norm = dbToNorm(db);
        const fillW = norm * barW;
        const segments = 48;
        const segW = barW / segments;
        const activeSegs = Math.round((fillW / barW) * segments);

        for (let s = 0; s < activeSegs; s++) {
          const ratio = s / segments;
          if (ratio > 0.92) ctx.fillStyle = '#ef4444';
          else if (ratio > 0.78) ctx.fillStyle = '#e5a93b';
          else ctx.fillStyle = '#22c55e';
          ctx.fillRect(barX + s * segW + 1, y + 1, Math.max(1, segW - 2), barH - 2);
        }

        const holdX = barX + dbToNorm(holdDb) * barW;
        if (holdDb > -59) {
          ctx.fillStyle = holdDb > -1 ? '#ef4444' : '#e6e9ef';
          ctx.fillRect(holdX - 1, y, 2, barH);
        }

        ctx.fillStyle = clipping ? '#ef4444' : '#e6e9ef';
        ctx.font = '500 11px "JetBrains Mono", monospace';
        ctx.textAlign = 'right';
        const txt = db <= -59 ? '-∞ dB' : `${db >= 0 ? '+' : ''}${db.toFixed(1)}`;
        ctx.fillText(txt, w - 16, y + 10);
        ctx.textAlign = 'left';
      };

      drawMeterBar('L', meterStartY, snap.dbL, hold.l, clipTimerRef.current.l > 0);
      drawMeterBar('R', meterStartY + 21, snap.dbR, hold.r, clipTimerRef.current.r > 0);

      // dBFS ticks
      const scaleY = meterStartY + 44;
      const ticks = [-48, -36, -24, -12, -6, 0];
      ctx.fillStyle = '#6c7587';
      ctx.font = '400 10px "JetBrains Mono", monospace';
      ticks.forEach((tick) => {
        const tx = barX + dbToNorm(tick) * barW;
        ctx.fillRect(tx, scaleY - 9, 1, 4);
        ctx.textAlign = tick === 0 ? 'right' : 'center';
        ctx.fillText(`${tick}`, tx, scaleY + 3);
      });

      // Phase Correlation meter bar (-1 .. +1)
      corrSmoothRef.current = corrSmoothRef.current * 0.85 + snap.correlation * 0.15;
      const corrY = scaleY + 22;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#9aa3b2';
      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.fillText('Фаза', labelX, corrY + 6);

      ctx.fillStyle = '#1b1f28';
      ctx.fillRect(barX + 18, corrY, barW - 18, 6);

      const cBarX = barX + 18;
      const cBarW = barW - 18;
      const centerX = cBarX + cBarW / 2;
      ctx.fillStyle = '#343b49';
      ctx.fillRect(centerX, corrY - 2, 1, 10);

      const corrNorm = (Math.max(-1, Math.min(1, corrSmoothRef.current)) + 1) / 2;
      const markerX = cBarX + corrNorm * cBarW;
      ctx.fillStyle = corrSmoothRef.current < 0 ? '#ef4444' : '#22c55e';
      ctx.fillRect(markerX - 3, corrY - 1, 6, 8);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#e6e9ef';
      ctx.fillText(
        `${corrSmoothRef.current >= 0 ? '+' : ''}${corrSmoothRef.current.toFixed(2)}`,
        w - 16,
        corrY + 6
      );
      ctx.textAlign = 'left';

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [codecLabel, muted, sampleMeters]);

  return (
    <canvas
      ref={canvasRef}
      className="w-full h-[250px] block rounded-lg border border-[#262b36]"
      aria-label="Осцилограф, Short-Term LUFS, стереоіндикатор піків та фазометр"
    />
  );
}
