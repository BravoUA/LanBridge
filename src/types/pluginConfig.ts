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
  // Advanced reliability & studio features
  enableDiscovery: boolean;
  enableDriftAsrc: boolean;
  enableFec: boolean;
  enableEncryption: boolean;
  encryptionKey: string;
  autoDownloadObsSdk: boolean;
  // Interactive network simulator settings (UI only)
  simPacketLossPct: number;
  simJitterMs: number;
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
  compressionRatio: number;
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
    description: 'Повністю без втрат зі стисненням приблизно на 40–50% і фіксованим малим блоком libFLAC.',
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
    description: 'Гнучкий бітрейт 64–512 кбіт/с у режимі наднизької затримки з підтримкою FEC/PLC.',
    bestFor: 'Передача через Wi-Fi, VPN, мобільний звʼязок або обмежений канал із втратами пакетів.',
  },
};

export interface StudioPreset {
  id: string;
  label: string;
  detail: string;
  patch: Partial<PluginConfig>;
}

export const STUDIO_PRESETS: StudioPreset[] = [
  {
    id: 'lan_ultra_low',
    label: 'Кабель 1 Gbps',
    detail: 'PCM24 · 48 кГц · 64 семпли',
    patch: {
      codec: 'pcm24',
      sampleRate: 48000,
      bufferSamples: 64,
      jitterPackets: 1,
      channels: 2,
      transport: 'multicast',
      targetHost: '239.255.10.10',
      enableFec: false,
      enableDriftAsrc: true,
      dscpQoS: true,
      simPacketLossPct: 0,
      simJitterMs: 0.2,
    },
  },
  {
    id: 'wifi_flac',
    label: 'Wi-Fi без втрат',
    detail: 'FLAC L1 · 48 кГц · 128 семплів',
    patch: {
      codec: 'flac',
      flacLevel: 1,
      sampleRate: 48000,
      bufferSamples: 128,
      jitterPackets: 3,
      channels: 2,
      transport: 'multicast',
      targetHost: '239.255.10.10',
      enableFec: true,
      enableDriftAsrc: true,
      dscpQoS: true,
      simPacketLossPct: 0.5,
      simJitterMs: 2.5,
    },
  },
  {
    id: 'opus_stream',
    label: 'Opus 256 кбіт/с',
    detail: 'Низький трафік · FEC увімк.',
    patch: {
      codec: 'opus',
      opusBitrateKbps: 256,
      sampleRate: 48000,
      bufferSamples: 128,
      jitterPackets: 2,
      channels: 2,
      transport: 'unicast',
      targetHost: '192.168.1.50',
      enableFec: true,
      enableDriftAsrc: true,
      dscpQoS: true,
      simPacketLossPct: 1.5,
      simJitterMs: 4.0,
    },
  },
  {
    id: 'quad_studio',
    label: '4 канали (Мікс + Мік)',
    detail: 'PCM16 · 48 кГц · 4ch',
    patch: {
      codec: 'pcm16',
      sampleRate: 48000,
      bufferSamples: 128,
      jitterPackets: 2,
      channels: 4,
      transport: 'multicast',
      targetHost: '239.255.10.10',
      enableFec: false,
      enableDriftAsrc: true,
      dscpQoS: true,
      simPacketLossPct: 0,
      simJitterMs: 0.5,
    },
  },
];

export const DEFAULT_CONFIG: PluginConfig = {
  pluginName: 'LanBridge',
  manufacturer: 'OpenAudio',
  bundleId: 'org.openaudio.lanbridge',
  version: '1.1.0',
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
  enableDiscovery: true,
  enableDriftAsrc: true,
  enableFec: true,
  enableEncryption: false,
  encryptionKey: 'studio-lan-key-change-me',
  autoDownloadObsSdk: true,
  simPacketLossPct: 0,
  simJitterMs: 0.3,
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

export interface DiagnosticWarning {
  id: string;
  severity: 'ok' | 'warn' | 'error';
  title: string;
  detail: string;
}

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
  effectiveDropRatePct: number;
  fecOverheadKbps: number;
  diagnostics: DiagnosticWarning[];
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

  // FEC overhead (in-band Opus ~12% or XOR parity packet every 4 frames = 25% for PCM/FLAC)
  const fecOverheadKbps = config.enableFec
    ? config.codec === 'opus'
      ? payloadKbps * 0.12
      : payloadKbps * 0.25
    : 0;

  // IPv4 (20) + UDP (8) + LanBridge header (24) + optional AEAD tag (16)
  const authTagBytes = config.enableEncryption ? 16 : 0;
  const headerBytes = (config.transport === 'rtp_aes67' ? 56 : 52) + authTagBytes;
  const payloadBytesPerPacket = Math.ceil((payloadKbps * 1000) / 8 / packetsPerSecond);
  const bytesPerPacket = headerBytes + payloadBytesPerPacket;
  const wireKbps =
    (bytesPerPacket * 8 * packetsPerSecond) / 1000 + fecOverheadKbps;
  const megabytesPerMinute = ((wireKbps * 1000) / 8 / (1024 * 1024)) * 60;
  const mtuSafe = bytesPerPacket <= 1472;

  const sampleRateScale = config.sampleRate / 48000;
  const channelScale = config.channels / 2;
  const bufferPenalty = config.bufferSamples === 32 ? 1.35 : config.bufferSamples === 64 ? 1.1 : 1.0;
  const flacExtra = config.codec === 'flac' ? config.flacLevel * 0.35 : 0;
  const cipherCpu = config.enableEncryption ? 0.18 : 0;
  const asrcCpu = config.enableDriftAsrc ? 0.12 : 0;
  const estimatedCpuPercent = Math.min(
    28,
    (spec.cpuPercentAt48kStereo + flacExtra) * sampleRateScale * channelScale * bufferPenalty +
      cipherCpu +
      asrcCpu
  );

  // Estimate audible drop rate under simulated Wi-Fi jitter & packet loss
  const jitterOverflow =
    config.simJitterMs > jitterLatencyMs
      ? Math.min(8, ((config.simJitterMs - jitterLatencyMs) / Math.max(0.5, config.simJitterMs)) * 4.5)
      : 0;
  const rawLoss = config.simPacketLossPct + jitterOverflow;
  const effectiveDropRatePct = config.enableFec
    ? Math.max(0, rawLoss * (config.codec === 'opus' ? 0.18 : 0.28))
    : rawLoss;

  // Build CMake / Network diagnostics list
  const diagnostics: DiagnosticWarning[] = [];

  if (!mtuSafe) {
    diagnostics.push({
      id: 'mtu',
      severity: 'error',
      title: 'Перевищено MTU Ethernet (1500 байт)',
      detail: `Пакет ${bytesPerPacket} Б фрагментуватиметься. Зменште буфер до 64–128 семплів або перейдіть на FLAC / PCM16.`,
    });
  } else {
    diagnostics.push({
      id: 'mtu',
      severity: 'ok',
      title: 'Оптимальний розмір UDP-пакета',
      detail: `${bytesPerPacket} Б вміщується в один Ethernet-фрейм без фрагментації.`,
    });
  }

  if (config.simJitterMs > jitterLatencyMs && config.simJitterMs > 0.5) {
    diagnostics.push({
      id: 'jitter',
      severity: 'warn',
      title: 'Jitter перевищує буфер прийому',
      detail: `Джитер ${config.simJitterMs.toFixed(1)} мс > буфер ${jitterLatencyMs.toFixed(2)} мс. Збільште Jitter-буфер або розмір пакета.`,
    });
  }

  if (config.sampleRate === 96000 && config.channels === 4 && config.codec === 'pcm24') {
    diagnostics.push({
      id: 'bw',
      severity: 'warn',
      title: 'Високе навантаження на мережу (96 кГц / 4 кан.)',
      detail: `Смуга ${(wireKbps / 1000).toFixed(1)} Мбіт/с потребує виключно дротового 1 Gbps Ethernet.`,
    });
  }

  if (!config.enableDriftAsrc) {
    diagnostics.push({
      id: 'drift',
      severity: 'warn',
      title: 'Компенсацію дрейфу частот (ASRC) вимкнено',
      detail: 'На різних ПК після 20–40 хвилин стріму можливі періодичні клацання буфера.',
    });
  }

  if (config.enableEncryption && config.encryptionKey.trim().length < 8) {
    diagnostics.push({
      id: 'psk',
      severity: 'error',
      title: 'Занадто короткий ключ шифрування',
      detail: 'Для ChaCha20-Poly1305 вкажіть пароль щонайменше з 8 символів.',
    });
  }

  if (config.formats.obsSource && !config.autoDownloadObsSdk) {
    diagnostics.push({
      id: 'obs-sdk',
      severity: 'warn',
      title: 'Автозавантаження OBS SDK вимкнено',
      detail: 'GitHub Actions пропустить компіляцію obs-lanbridge, якщо libobs не встановлено в системі.',
    });
  }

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
    effectiveDropRatePct,
    fecOverheadKbps,
    diagnostics,
  };
}
