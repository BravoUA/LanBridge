import { Volume2, VolumeX, Mic, Radio, Waves, ShieldCheck, AlertTriangle, CheckCircle2 } from 'lucide-react';
import {
  BufferSamples,
  ChannelCount,
  CODEC_SPECS,
  CodecId,
  PluginConfig,
  SampleRate,
  StreamMetrics,
  STUDIO_PRESETS,
  TransportMode,
} from '../types/pluginConfig';
import { MeterSnapshot, SignalSource } from '../hooks/useStudioAudio';
import { PluginMeterCanvas } from './PluginMeterCanvas';

interface PluginWorkbenchProps {
  config: PluginConfig;
  metrics: StreamMetrics;
  onChange: <K extends keyof PluginConfig>(key: K, value: PluginConfig[K]) => void;
  onApplyPreset: (patch: Partial<PluginConfig>) => void;
  audioSource: SignalSource;
  onSelectSource: (src: SignalSource) => void;
  monitorOutput: boolean;
  onToggleMonitor: () => void;
  audioError: string | null;
  sampleMeters: () => MeterSnapshot;
}

const SAMPLE_RATES: SampleRate[] = [44100, 48000, 96000];
const BUFFER_SIZES: BufferSamples[] = [32, 64, 128, 256, 512];
const CHANNELS: ChannelCount[] = [1, 2, 4];

function computeStreamIdHex(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed === '*') return 'ANY *';
  const bytes = new TextEncoder().encode(trimmed);
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    let c = bytes[i];
    if (c >= 65 && c <= 90) c += 32;
    hash ^= c;
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  if (hash === 0) hash = 1;
  return `#${hash.toString(16).toUpperCase().padStart(8, '0')}`;
}

export function PluginWorkbench({
  config,
  metrics,
  onChange,
  onApplyPreset,
  audioSource,
  onSelectSource,
  monitorOutput,
  onToggleMonitor,
  audioError,
  sampleMeters,
}: PluginWorkbenchProps) {
  const activeSpec = CODEC_SPECS[config.codec];
  const totalForBar = Math.max(0.5, metrics.totalLatencyMs);
  const segBuffer = (metrics.bufferLatencyMs / totalForBar) * 100;
  const segCodec = (metrics.codecLatencyMs / totalForBar) * 100;
  const segNet = (metrics.networkLatencyMs / totalForBar) * 100;
  const segJitter = (metrics.jitterLatencyMs / totalForBar) * 100;
  const streamIdHex = computeStreamIdHex(config.streamName);

  return (
    <div className="space-y-10">
      {/* Intro Heading + Core Metrics Strip */}
      <section className="space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <h1 className="text-[clamp(1.75rem,3vw,2.5rem)] font-bold tracking-tight leading-[1.15] text-[#e6e9ef] [text-wrap:balance]">
              Аудіоміст для Reaper Master та OBS Studio
            </h1>
            <p className="text-[15px] leading-relaxed text-[#9aa3b2]">
              Налаштуйте кодек, захист від втрати пакетів, компенсацію дрейфу частот і мережевий
              транспорт. Усі параметри одразу переносяться у C++/JUCE, плагін OBS та GitHub Actions.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs text-[#9aa3b2] whitespace-nowrap shrink-0">
            <span>VST3 · AU · CLAP</span>
            <span aria-hidden="true">·</span>
            <span>ASRC · FEC · LAN Discovery</span>
            <span aria-hidden="true">·</span>
            <span>{config.license}</span>
          </div>
        </div>

        {/* One-Click Scenario Presets */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {STUDIO_PRESETS.map((preset) => {
            const isMatch =
              config.codec === preset.patch.codec &&
              config.bufferSamples === preset.patch.bufferSamples &&
              config.channels === preset.patch.channels;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onApplyPreset(preset.patch)}
                className={`text-left px-4 py-3 rounded-xl border transition-colors cursor-pointer ${
                  isMatch
                    ? 'bg-[#e5a93b]/12 border-[#e5a93b] text-[#e6e9ef]'
                    : 'bg-[#171a21] border-[#262b36] text-[#9aa3b2] hover:border-[#343b49] hover:text-[#e6e9ef]'
                }`}
              >
                <div className="text-sm font-semibold text-[#e6e9ef]">{preset.label}</div>
                <div className="text-xs text-[#9aa3b2] mt-0.5 tabular-nums">{preset.detail}</div>
              </button>
            );
          })}
        </div>

        {/* 4-column flat hairline metrics strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 border border-[#262b36] rounded-xl bg-[#171a21] divide-y lg:divide-y-0 lg:divide-x divide-[#262b36]">
          <div className="p-5 space-y-1">
            <div className="text-xs font-medium text-[#9aa3b2]">Орієнтовна затримка</div>
            <div className="font-mono text-2xl font-semibold tabular-nums text-[#e6e9ef]">
              {metrics.totalLatencyMs.toFixed(2)}{' '}
              <span className="text-sm font-normal text-[#9aa3b2]">мс</span>
            </div>
            <div className="text-xs text-[#6c7587] tabular-nums">
              Буфер {metrics.bufferLatencyMs.toFixed(2)} мс · Jitter {metrics.jitterLatencyMs.toFixed(2)} мс
            </div>
          </div>

          <div className="p-5 space-y-1">
            <div className="text-xs font-medium text-[#9aa3b2]">Смуга в локальній мережі</div>
            <div className="font-mono text-2xl font-semibold tabular-nums text-[#e6e9ef]">
              {(metrics.wireKbps / 1000).toFixed(2)}{' '}
              <span className="text-sm font-normal text-[#9aa3b2]">Мбіт/с</span>
            </div>
            <div className="text-xs text-[#6c7587] tabular-nums">
              {Math.round(metrics.wireKbps)} кбіт/с
              {metrics.fecOverheadKbps > 0 ? ` (+${Math.round(metrics.fecOverheadKbps)} FEC)` : ''}
            </div>
          </div>

          <div className="p-5 space-y-1">
            <div className="text-xs font-medium text-[#9aa3b2]">Розмір UDP-пакета</div>
            <div className="font-mono text-2xl font-semibold tabular-nums text-[#e6e9ef]">
              {metrics.bytesPerPacket}{' '}
              <span className="text-sm font-normal text-[#9aa3b2]">байт</span>
            </div>
            <div
              className={`text-xs tabular-nums ${metrics.mtuSafe ? 'text-[#22c55e]' : 'text-[#ef4444]'}`}
            >
              {metrics.mtuSafe ? 'Без фрагментації (MTU 1500)' : 'Перевищено ліміт MTU (1472 Б)'}
            </div>
          </div>

          <div className="p-5 space-y-1">
            <div className="text-xs font-medium text-[#9aa3b2]">Оцінка навантаження CPU</div>
            <div className="font-mono text-2xl font-semibold tabular-nums text-[#e6e9ef]">
              {metrics.estimatedCpuPercent.toFixed(2)}
              <span className="text-sm font-normal text-[#9aa3b2]">%</span>
            </div>
            <div className="text-xs text-[#6c7587] tabular-nums">
              {Math.round(metrics.packetsPerSecond)} пак./с · втрати{' '}
              {metrics.effectiveDropRatePct.toFixed(2)}%
            </div>
          </div>
        </div>
      </section>

      {/* Main Split: Live Plugin Preview + Controls */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-8 items-start">
        {/* Left: Interactive Hardware-Style Plugin Preview + Wi-Fi Simulator (7 cols) */}
        <div className="xl:col-span-7 space-y-6">
          <div className="bg-[#171a21] border border-[#262b36] rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-3">
                  <h2 className="text-lg font-semibold tracking-tight text-[#e6e9ef]">
                    {config.pluginName}
                  </h2>
                  <span className="text-xs text-[#9aa3b2] font-mono tabular-nums">
                    {config.streamName.trim() ? `${config.streamName.trim()} [${streamIdHex}]` : 'ANY *'} · {config.targetHost}:{config.port}
                  </span>
                </div>
                <p className="text-xs text-[#6c7587] mt-0.5">
                  {config.role === 'tx'
                    ? 'Режим передавача: встановлюється у Reaper Master → FX'
                    : 'Режим приймача: спрямовує аудіо в OBS або віртуальний мікрофон'}
                </p>
              </div>

              <div className="flex items-center p-1 bg-[#0f1115] rounded-lg border border-[#262b36]">
                <button
                  type="button"
                  onClick={() => onChange('role', 'tx')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    config.role === 'tx'
                      ? 'bg-[#e5a93b] text-[#0f1115]'
                      : 'text-[#9aa3b2] hover:text-[#e6e9ef]'
                  }`}
                >
                  TX Передавач
                </button>
                <button
                  type="button"
                  onClick={() => onChange('role', 'rx')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    config.role === 'rx'
                      ? 'bg-[#e5a93b] text-[#0f1115]'
                      : 'text-[#9aa3b2] hover:text-[#e6e9ef]'
                  }`}
                >
                  RX Приймач
                </button>
              </div>
            </div>

            <PluginMeterCanvas
              sampleMeters={sampleMeters}
              muted={config.mute}
              codecLabel={`${activeSpec.shortName} · ${(config.sampleRate / 1000).toFixed(1)} kHz · ${config.channels}ch`}
            />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-1">
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="gain-trim" className="font-medium text-[#9aa3b2]">
                    Підсилення шини (Trim)
                  </label>
                  <span className="font-mono tabular-nums text-[#e6e9ef]">
                    {config.gainDb > 0 ? '+' : ''}
                    {config.gainDb.toFixed(1)} dB
                  </span>
                </div>
                <input
                  id="gain-trim"
                  type="range"
                  min={-24}
                  max={12}
                  step={0.5}
                  value={config.gainDb}
                  onChange={(e) => onChange('gainDb', Number(e.target.value))}
                  className="studio-slider"
                />
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onChange('mute', !config.mute)}
                    className={`flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                      config.mute
                        ? 'bg-[#ef4444]/15 border-[#ef4444]/60 text-[#fca5a5]'
                        : 'bg-[#12141a] border-[#262b36] text-[#e6e9ef] hover:border-[#343b49]'
                    }`}
                  >
                    {config.mute ? (
                      <VolumeX className="w-3.5 h-3.5" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                    {config.mute ? 'Потік вимкнено' : 'Приглушити'}
                  </button>
                  <button
                    type="button"
                    onClick={onToggleMonitor}
                    className={`px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                      monitorOutput
                        ? 'bg-[#e5a93b]/15 border-[#e5a93b]/60 text-[#f8dfb0]'
                        : 'bg-[#12141a] border-[#262b36] text-[#9aa3b2] hover:text-[#e6e9ef]'
                    }`}
                  >
                    {monitorOutput ? 'Звук у динаміках: Увімк.' : 'Слухати тест'}
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                <div className="text-xs font-medium text-[#9aa3b2]">
                  Тестовий сигнал для індикаторів
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'synth', label: 'Студійний акорд', icon: Waves },
                      { id: 'tone', label: 'Тон 1 кГц', icon: Radio },
                      { id: 'mic', label: 'Мікрофон ПК', icon: Mic },
                      { id: 'off', label: 'Тиша', icon: VolumeX },
                    ] as const
                  ).map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onSelectSource(id)}
                      className={`flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                        audioSource === id
                          ? 'bg-[#e5a93b]/15 border-[#e5a93b] text-[#e6e9ef]'
                          : 'bg-[#12141a] border-[#262b36] text-[#9aa3b2] hover:text-[#e6e9ef]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      {label}
                    </button>
                  ))}
                </div>
                {audioError && <p className="text-xs text-[#fca5a5]">{audioError}</p>}
              </div>
            </div>

            {/* Latency Budget Stacked Bar */}
            <div className="pt-4 border-t border-[#262b36] space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#e6e9ef]">Структура повної затримки</span>
                <span className="font-mono tabular-nums text-[#e5a93b]">
                  {metrics.totalLatencyMs.toFixed(2)} мс
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-[#0f1115]">
                <div
                  style={{ width: `${segBuffer}%` }}
                  className="bg-[#e5a93b] h-full transition-all duration-200"
                />
                <div
                  style={{ width: `${segCodec}%` }}
                  className="bg-[#60a5fa] h-full transition-all duration-200"
                />
                <div
                  style={{ width: `${segNet}%` }}
                  className="bg-[#22c55e] h-full transition-all duration-200"
                />
                <div
                  style={{ width: `${segJitter}%` }}
                  className="bg-[#94a3b8] h-full transition-all duration-200"
                />
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-[#9aa3b2] tabular-nums">
                <span>Буфер: {metrics.bufferLatencyMs.toFixed(2)} мс</span>
                <span>Кодек: {metrics.codecLatencyMs.toFixed(2)} мс</span>
                <span>LAN: {metrics.networkLatencyMs.toFixed(2)} мс</span>
                <span>
                  Jitter ({config.jitterPackets} пак.): {metrics.jitterLatencyMs.toFixed(2)} мс
                </span>
              </div>
            </div>
          </div>

          {/* Wi-Fi Stress Simulator */}
          <div className="bg-[#171a21] border border-[#262b36] rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-[#e6e9ef]">
                  Симулятор стабільності мережі (Wi-Fi / VPN)
                </h3>
                <p className="text-xs text-[#9aa3b2] mt-0.5">
                  Перевірте, як буфер Jitter та FEC захищають аудіо при втраті пакетів.
                </p>
              </div>
              <div className="text-xs font-mono tabular-nums text-[#e6e9ef]">
                Відчутні обриви:{' '}
                <span
                  className={
                    metrics.effectiveDropRatePct > 0.5 ? 'text-[#ef4444]' : 'text-[#22c55e]'
                  }
                >
                  {metrics.effectiveDropRatePct.toFixed(2)}%
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="sim-loss" className="text-[#9aa3b2]">
                    Втрата пакетів у каналі
                  </label>
                  <span className="font-mono tabular-nums text-[#e6e9ef]">
                    {config.simPacketLossPct.toFixed(1)}%
                  </span>
                </div>
                <input
                  id="sim-loss"
                  type="range"
                  min={0}
                  max={5}
                  step={0.5}
                  value={config.simPacketLossPct}
                  onChange={(e) => onChange('simPacketLossPct', Number(e.target.value))}
                  className="studio-slider"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="sim-jitter" className="text-[#9aa3b2]">
                    Штучний Jitter затримок
                  </label>
                  <span className="font-mono tabular-nums text-[#e6e9ef]">
                    {config.simJitterMs.toFixed(1)} мс
                  </span>
                </div>
                <input
                  id="sim-jitter"
                  type="range"
                  min={0}
                  max={10}
                  step={0.5}
                  value={config.simJitterMs}
                  onChange={(e) => onChange('simJitterMs', Number(e.target.value))}
                  className="studio-slider"
                />
              </div>
            </div>

            {/* Live Diagnostics list */}
            <div className="pt-4 border-t border-[#262b36] space-y-2.5">
              <div className="text-xs font-medium text-[#9aa3b2]">
                Діагностика параметрів і CMake-збірки
              </div>
              <div className="space-y-2">
                {metrics.diagnostics.map((d) => (
                  <div
                    key={d.id}
                    className="flex items-start gap-2.5 text-xs leading-relaxed"
                  >
                    {d.severity === 'ok' ? (
                      <CheckCircle2 className="w-4 h-4 text-[#22c55e] shrink-0 mt-0.5" />
                    ) : d.severity === 'warn' ? (
                      <AlertTriangle className="w-4 h-4 text-[#e5a93b] shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-[#ef4444] shrink-0 mt-0.5" />
                    )}
                    <div>
                      <span className="font-medium text-[#e6e9ef]">{d.title}. </span>
                      <span className="text-[#9aa3b2]">{d.detail}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Right: DSP, Network & Reliability Parameters (5 cols) */}
        <div className="xl:col-span-5 bg-[#171a21] border border-[#262b36] rounded-xl p-6 space-y-6">
          <div className="space-y-3">
            <h2 className="text-base font-semibold text-[#e6e9ef]">Кодек і стиснення</h2>
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(CODEC_SPECS) as CodecId[]).map((id) => {
                const spec = CODEC_SPECS[id];
                const active = config.codec === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onChange('codec', id)}
                    className={`text-left px-3.5 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#e5a93b]/15 border-[#e5a93b] text-[#e6e9ef]'
                        : 'bg-[#12141a] border-[#262b36] text-[#9aa3b2] hover:border-[#343b49] hover:text-[#e6e9ef]'
                    }`}
                  >
                    <div className="text-sm font-semibold">{spec.shortName}</div>
                    <div className="text-xs text-[#6c7587] mt-0.5">
                      {spec.lossless ? 'Без втрат' : 'Гнучкий бітрейт'}
                    </div>
                  </button>
                );
              })}
            </div>
            <p className="text-xs leading-relaxed text-[#9aa3b2]">{activeSpec.description}</p>
          </div>

          {config.codec === 'opus' && (
            <div className="space-y-2 pt-2 border-t border-[#262b36]">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="opus-br" className="font-medium text-[#9aa3b2]">
                  Бітрейт Opus
                </label>
                <span className="font-mono tabular-nums text-[#e6e9ef]">
                  {config.opusBitrateKbps} кбіт/с
                </span>
              </div>
              <input
                id="opus-br"
                type="range"
                min={64}
                max={512}
                step={32}
                value={config.opusBitrateKbps}
                onChange={(e) => onChange('opusBitrateKbps', Number(e.target.value))}
                className="studio-slider"
              />
            </div>
          )}

          {config.codec === 'flac' && (
            <div className="space-y-2 pt-2 border-t border-[#262b36]">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="flac-lvl" className="font-medium text-[#9aa3b2]">
                  Рівень стиснення FLAC (нижче = менше CPU)
                </label>
                <span className="font-mono tabular-nums text-[#e6e9ef]">
                  Рівень {config.flacLevel}
                </span>
              </div>
              <input
                id="flac-lvl"
                type="range"
                min={0}
                max={5}
                step={1}
                value={config.flacLevel}
                onChange={(e) => onChange('flacLevel', Number(e.target.value))}
                className="studio-slider"
              />
            </div>
          )}

          <div className="space-y-4 pt-4 border-t border-[#262b36]">
            <div className="space-y-2">
              <div className="text-xs font-medium text-[#9aa3b2]">Частота дискретизації</div>
              <div className="grid grid-cols-3 gap-2">
                {SAMPLE_RATES.map((sr) => (
                  <button
                    key={sr}
                    type="button"
                    onClick={() => onChange('sampleRate', sr)}
                    className={`py-2 text-xs font-mono tabular-nums rounded-lg border transition-colors cursor-pointer ${
                      config.sampleRate === sr
                        ? 'bg-[#e5a93b]/15 border-[#e5a93b] text-[#e6e9ef]'
                        : 'bg-[#12141a] border-[#262b36] text-[#9aa3b2] hover:text-[#e6e9ef]'
                    }`}
                  >
                    {(sr / 1000).toFixed(sr === 44100 ? 1 : 0)} кГц
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium text-[#9aa3b2]">
                Розмір буфера / пакета (семпли)
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {BUFFER_SIZES.map((bs) => (
                  <button
                    key={bs}
                    type="button"
                    onClick={() => onChange('bufferSamples', bs)}
                    className={`py-2 text-xs font-mono tabular-nums rounded-lg border transition-colors cursor-pointer ${
                      config.bufferSamples === bs
                        ? 'bg-[#e5a93b]/15 border-[#e5a93b] text-[#e6e9ef]'
                        : 'bg-[#12141a] border-[#262b36] text-[#9aa3b2] hover:text-[#e6e9ef]'
                    }`}
                  >
                    {bs}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="text-xs font-medium text-[#9aa3b2]">Канали</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {CHANNELS.map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => onChange('channels', ch)}
                      className={`py-2 text-xs font-mono tabular-nums rounded-lg border transition-colors cursor-pointer ${
                        config.channels === ch
                          ? 'bg-[#e5a93b]/15 border-[#e5a93b] text-[#e6e9ef]'
                          : 'bg-[#12141a] border-[#262b36] text-[#9aa3b2] hover:text-[#e6e9ef]'
                      }`}
                    >
                      {ch}ch
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="jitter-pkts" className="font-medium text-[#9aa3b2]">
                    Jitter-буфер
                  </label>
                  <span className="font-mono tabular-nums text-[#e6e9ef]">
                    {config.jitterPackets} пак.
                  </span>
                </div>
                <div className="pt-2.5">
                  <input
                    id="jitter-pkts"
                    type="range"
                    min={0}
                    max={6}
                    step={1}
                    value={config.jitterPackets}
                    onChange={(e) => onChange('jitterPackets', Number(e.target.value))}
                    className="studio-slider"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-4 pt-4 border-t border-[#262b36]">
            <h3 className="text-sm font-semibold text-[#e6e9ef]">Мережевий транспорт</h3>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'multicast', label: 'Multicast' },
                  { id: 'unicast', label: 'Unicast' },
                  { id: 'rtp_aes67', label: 'RTP / AES67' },
                ] as { id: TransportMode; label: string }[]
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    onChange('transport', t.id);
                    if (t.id === 'unicast' && config.targetHost.startsWith('239.')) {
                      onChange('targetHost', '192.168.1.50');
                    } else if (t.id !== 'unicast' && !config.targetHost.startsWith('239.')) {
                      onChange('targetHost', '239.255.10.10');
                    }
                  }}
                  className={`py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                    config.transport === t.id
                      ? 'bg-[#e5a93b]/15 border-[#e5a93b] text-[#e6e9ef]'
                      : 'bg-[#12141a] border-[#262b36] text-[#9aa3b2] hover:text-[#e6e9ef]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2 space-y-1">
                <label htmlFor="target-host" className="text-xs text-[#9aa3b2]">
                  IP / Multicast адреса
                </label>
                <input
                  id="target-host"
                  type="text"
                  value={config.targetHost}
                  onChange={(e) => onChange('targetHost', e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#0f1115] border border-[#262b36] rounded-lg text-[#e6e9ef] focus:border-[#e5a93b] focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="udp-port" className="text-xs text-[#9aa3b2]">
                  Порт UDP
                </label>
                <input
                  id="udp-port"
                  type="number"
                  min={1024}
                  max={65535}
                  value={config.port}
                  onChange={(e) =>
                    onChange(
                      'port',
                      Math.max(1024, Math.min(65535, Number(e.target.value) || 49160))
                    )
                  }
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0f1115] border border-[#262b36] rounded-lg text-[#e6e9ef] focus:border-[#e5a93b] focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <label htmlFor="stream-name" className="text-[#9aa3b2]">
                  Імʼя / фільтр потоку (Stream Name)
                </label>
                <span className="font-mono tabular-nums text-[#e5a93b]">
                  ID: {streamIdHex}
                </span>
              </div>
              <input
                id="stream-name"
                type="text"
                placeholder="Наприклад: Reaper Master (* або пусто = будь-який RX)"
                value={config.streamName}
                onChange={(e) => onChange('streamName', e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-[#0f1115] border border-[#262b36] rounded-lg text-[#e6e9ef] focus:border-[#e5a93b] focus:outline-none"
              />
              <p className="text-[11px] text-[#6c7587] leading-snug">
                TX маркує пакети цим імʼям, а RX приймає лише збіги (на одній IP-адресі й порті можна вести кілька окремих потоків: Master, Vocals, Drums). Пусто або <code className="font-mono text-[#9aa3b2]">*</code> на RX — приймати будь-який потік.
              </p>
            </div>

            {/* Reliability & Security Modules */}
            <div className="pt-3 border-t border-[#262b36] space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#e6e9ef]">
                <ShieldCheck className="w-3.5 h-3.5 text-[#e5a93b]" />
                Надійність і захист потоку
              </div>

              <label className="flex items-center justify-between gap-3 text-xs text-[#c7cdd8] cursor-pointer">
                <span>Автовиявлення потоків у LAN (UDP beacon)</span>
                <input
                  type="checkbox"
                  checked={config.enableDiscovery}
                  onChange={(e) => onChange('enableDiscovery', e.target.checked)}
                  className="accent-[#e5a93b] w-4 h-4 rounded cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between gap-3 text-xs text-[#c7cdd8] cursor-pointer">
                <span>Компенсація дрейфу частот (ASRC)</span>
                <input
                  type="checkbox"
                  checked={config.enableDriftAsrc}
                  onChange={(e) => onChange('enableDriftAsrc', e.target.checked)}
                  className="accent-[#e5a93b] w-4 h-4 rounded cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between gap-3 text-xs text-[#c7cdd8] cursor-pointer">
                <span>Відновлення пакетів (FEC / Opus PLC)</span>
                <input
                  type="checkbox"
                  checked={config.enableFec}
                  onChange={(e) => onChange('enableFec', e.target.checked)}
                  className="accent-[#e5a93b] w-4 h-4 rounded cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between gap-3 text-xs text-[#c7cdd8] cursor-pointer">
                <span>Пріоритет пакетів DSCP EF (QoS)</span>
                <input
                  type="checkbox"
                  checked={config.dscpQoS}
                  onChange={(e) => onChange('dscpQoS', e.target.checked)}
                  className="accent-[#e5a93b] w-4 h-4 rounded cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between gap-3 text-xs text-[#c7cdd8] cursor-pointer">
                <span>Опційне PSK-шифрування потоку</span>
                <input
                  type="checkbox"
                  checked={config.enableEncryption}
                  onChange={(e) => onChange('enableEncryption', e.target.checked)}
                  className="accent-[#e5a93b] w-4 h-4 rounded cursor-pointer"
                />
              </label>

              {config.enableEncryption && (
                <div className="space-y-1 pt-1">
                  <label htmlFor="psk-input" className="text-xs text-[#9aa3b2]">
                    Спільний ключ (PSK, будь-яка довжина)
                  </label>
                  <input
                    id="psk-input"
                    type="text"
                    value={config.encryptionKey}
                    onChange={(e) => onChange('encryptionKey', e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-[#0f1115] border border-[#262b36] rounded-lg text-[#e6e9ef] focus:border-[#e5a93b] focus:outline-none"
                  />
                  <p className="text-[11px] text-[#6c7587] leading-snug">
                    TX і RX (або OBS) повинні мати однаковий ключ — при невідповідності пакети блокуються й росте лічильник <code className="font-mono text-[#9aa3b2]">KeyErr</code>.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Codec Comparison Table */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <h2 className="text-lg font-semibold text-[#e6e9ef]">Порівняння кодеків</h2>
          <p className="text-xs text-[#9aa3b2]">
            Розрахунки для 48 кГц · стерео · буфер 64 семпли
          </p>
        </div>
        <div className="overflow-x-auto border border-[#262b36] rounded-xl bg-[#171a21]">
          <table className="w-full text-sm text-left border-collapse">
            <thead>
              <tr className="border-b border-[#262b36] text-xs font-medium text-[#9aa3b2]">
                <th className="py-3 px-4">Кодек</th>
                <th className="py-3 px-4">Тип</th>
                <th className="py-3 px-4 text-right">Бітрейт</th>
                <th className="py-3 px-4 text-right">Затримка кодека</th>
                <th className="py-3 px-4 text-right">CPU (1 ядро)</th>
                <th className="py-3 px-4">Рекомендований сценарій</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#262b36] text-xs">
              {(Object.keys(CODEC_SPECS) as CodecId[]).map((id) => {
                const s = CODEC_SPECS[id];
                const isSelected = config.codec === id;
                const kbpsLabel =
                  id === 'pcm24'
                    ? '2 304 кбіт/с'
                    : id === 'pcm16'
                      ? '1 536 кбіт/с'
                      : id === 'flac'
                        ? '~1 280 кбіт/с'
                        : `${config.opusBitrateKbps} кбіт/с`;
                return (
                  <tr
                    key={id}
                    onClick={() => onChange('codec', id)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#e5a93b]/8 text-[#e6e9ef]'
                        : 'hover:bg-[#1e222b] text-[#c7cdd8]'
                    }`}
                  >
                    <td className="py-3.5 px-4 font-semibold whitespace-nowrap">{s.name}</td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      {s.lossless ? 'Lossless' : 'Low-Delay Lossy'}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {kbpsLabel}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {s.frameOverheadMs.toFixed(2)} мс
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      ~{s.cpuPercentAt48kStereo.toFixed(2)}%
                    </td>
                    <td className="py-3.5 px-4 text-[#9aa3b2] max-w-sm">{s.bestFor}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
