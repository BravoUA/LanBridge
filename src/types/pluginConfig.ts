export type CodecId = 'pcm24' | 'pcm16' | 'flac' | 'opus';
export type TransportMode = 'multicast' | 'unicast' | 'rtp_aes67';
export type SampleRate = 44100 | 48000 | 96000;
export type BufferSamples = 32 | 64 | 128 | 256 | 512;
export type ChannelCount = 1 | 2 | 4;
export type PluginRole = 'tx' | 'rx';
export type OperatingSystem = 'windows' | 'macos' | 'linux';
export type ObsMethod = 'native_plugin' | 'virtual_driver';

export interface PlatformTargets {
  windows: boolean;
  macos: boolean;
  linux: boolean;
}

export interface PluginFormats {
  vst3: boolean;
  au: boolean;
  clap: boolean;
  standalone: boolean;
  obsSource: boolean;
}

export interface PluginConfig {
  pluginName: string;
  manufacturer: string;
  bundleId: string;
  version: string;
  license: 'MIT' | 'GPL-3.0' | 'Apache-2.0';
  role: PluginRole;
  codec: CodecId;
  sampleRate: SampleRate;
  bufferSamples: BufferSamples;
  jitterPackets: number;
  channels: ChannelCount;
  opusBitrateKbps: number;
  flacLevel: number;
  transport: TransportMode;
  targetHost: string;
  port: number;
  streamName: string;
  dscpQoS: boolean;
  gainDb: number;
  mute: boolean;
  platforms: PlatformTargets;
  formats: PluginFormats;
}

export interface CodecSpec {
  id: CodecId;
  name: string;
  shortName: string;
  lossless: boolean;
  frameOverheadMs: number;
  cpuPercentAt48kStereo: number;
  compressionRatio: number; // relative to PCM24
  description: string;
  bestFor: string;
}

export const CODEC_SPECS: Record<CodecId, CodecSpec> = {
  pcm24: {
    id: 'pcm24',
    name: 'PCM 24-bit Uncompressed',
    shortName: 'PCM24',
    lossless: true,
    frameOverheadMs: 0.0,
    cpuPercentAt48kStereo: 0.25,
    compressionRatio: 1.0,
    description: 'Прямий потік без стиснення. Мінімальна затримка й майже нульове навантаження на CPU.',
    bestFor: 'Локальна мережа 1 Gbps, майстер-шина Reaper → OBS на тому самому чи сусідньому ПК.',
  },
  pcm16: {
    id: 'pcm16',
    name: 'PCM 16-bit Uncompressed',
    shortName: 'PCM16',
    lossless: true,
    frameOverheadMs: 0.0,
    cpuPercentAt48kStereo: 0.2,
    compressionRatio: 0.667,
    description: 'Компактний нестиснутий формат із динамічним діапазоном 96 дБ.',
    bestFor: 'Економія смуги мережі без втрати якості та без витрат CPU на кодування.',
  },
  flac: {
    id: 'flac',
    name: 'FLAC Streaming (Low-Latency)',
    shortName: 'FLAC',
    lossless: true,
    frameOverheadMs: 0.45,
    cpuPercentAt48kStereo: 1.4,
    compressionRatio: 0.56,
    description: 'Повністю без втрат зі стисненням приблизно на 40–50% і фіксованим малим блоком.',
    bestFor: 'Wi-Fi 5/6 або багатоканальні потоки, де потрібна Lossless-якість і менший трафік.',
  },
  opus: {
    id: 'opus',
    name: 'Opus Restricted Low-Delay',
    shortName: 'Opus',
    lossless: false,
    frameOverheadMs: 2.5,
    cpuPercentAt48kStereo: 1.8,
    compressionRatio: 0.12,
    description: 'Гнучкий бітрейт від 64 до 512 кбіт/с у режимі наднизької затримки.',
    bestFor: 'Передача через Wi-Fi, VPN, мобільний звʼязок або обмежений канал.',
  },
};

export const DEFAULT_CONFIG: PluginConfig = {
  pluginName: 'LanBridge',
  manufacturer: 'OpenAudio',
  bundleId: 'org.openaudio.lanbridge',
  version: '1.0.0',
  license: 'MIT',
  role: 'tx',
  codec: 'pcm24',
  sampleRate: 48000,
  bufferSamples: 64,
  jitterPackets: 2,
  channels: 2,
  opusBitrateKbps: 256,
  flacLevel: 1,
  transport: 'multicast',
  targetHost: '239.255.10.10',
  port: 49160,
  streamName: 'Reaper Master',
  dscpQoS: true,
  gainDb: 0,
  mute: false,
  platforms: {
    windows: true,
    macos: true,
    linux: true,
  },
  formats: {
    vst3: true,
    au: true,
    clap: true,
    standalone: true,
    obsSource: true,
  },
};

export interface StreamMetrics {
  bufferLatencyMs: number;
  codecLatencyMs: number;
  networkLatencyMs: number;
  jitterLatencyMs: number;
  totalLatencyMs: number;
  payloadKbps: number;
  wireKbps: number;
  megabytesPerMinute: number;
  packetsPerSecond: number;
  bytesPerPacket: number;
  mtuSafe: boolean;
  estimatedCpuPercent: number;
  bitDepthLabel: string;
}

export function calculateStreamMetrics(config: PluginConfig): StreamMetrics {
  const spec = CODEC_SPECS[config.codec];
  const bufferLatencyMs = (config.bufferSamples / config.sampleRate) * 1000;
  const codecLatencyMs =
    config.codec === 'flac'
      ? spec.frameOverheadMs + config.flacLevel * 0.12
      : spec.frameOverheadMs;
  const networkLatencyMs = config.transport === 'unicast' ? 0.35 : 0.45;
  const jitterLatencyMs = bufferLatencyMs * config.jitterPackets;
  const totalLatencyMs = bufferLatencyMs + codecLatencyMs + networkLatencyMs + jitterLatencyMs;

  const packetsPerSecond = config.sampleRate / config.bufferSamples;

  let payloadKbps = 0;
  let bitDepthLabel = '24-bit int';
  if (config.codec === 'pcm24') {
    payloadKbps = (config.sampleRate * 24 * config.channels) / 1000;
    bitDepthLabel = '24-bit PCM';
  } else if (config.codec === 'pcm16') {
    payloadKbps = (config.sampleRate * 16 * config.channels) / 1000;
    bitDepthLabel = '16-bit PCM';
  } else if (config.codec === 'flac') {
    const levelFactor = Math.max(0.42, 0.62 - config.flacLevel * 0.032);
    payloadKbps = ((config.sampleRate * 24 * config.channels) / 1000) * levelFactor;
    bitDepthLabel = `FLAC L${config.flacLevel}`;
  } else {
    payloadKbps = config.opusBitrateKbps * Math.max(1, config.channels / 2);
    bitDepthLabel = `${config.opusBitrateKbps} kbps`;
  }

  // IPv4 (20) + UDP (8) + LanBridge header (16) = 44 bytes (RTP/AES67 adds 4 bytes)
  const headerBytes = config.transport === 'rtp_aes67' ? 48 : 44;
  const payloadBytesPerPacket = Math.ceil((payloadKbps * 1000) / 8 / packetsPerSecond);
  const bytesPerPacket = headerBytes + payloadBytesPerPacket;
  const wireKbps = (bytesPerPacket * 8 * packetsPerSecond) / 1000;
  const megabytesPerMinute = ((wireKbps * 1000) / 8 / (1024 * 1024)) * 60;
  const mtuSafe = bytesPerPacket <= 1472;

  const sampleRateScale = config.sampleRate / 48000;
  const channelScale = config.channels / 2;
  const bufferPenalty = config.bufferSamples === 32 ? 1.35 : config.bufferSamples === 64 ? 1.1 : 1.0;
  const flacExtra = config.codec === 'flac' ? config.flacLevel * 0.35 : 0;
  const estimatedCpuPercent = Math.min(
    24,
    (spec.cpuPercentAt48kStereo + flacExtra) * sampleRateScale * channelScale * bufferPenalty
  );

  return {
    bufferLatencyMs,
    codecLatencyMs,
    networkLatencyMs,
    jitterLatencyMs,
    totalLatencyMs,
    payloadKbps,
    wireKbps,
    megabytesPerMinute,
    packetsPerSecond,
    bytesPerPacket,
    mtuSafe,
    estimatedCpuPercent,
    bitDepthLabel,
  };
}
