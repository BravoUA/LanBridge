import { useState } from 'react';
import { Check, Copy, ArrowRight } from 'lucide-react';
import { ObsMethod, OperatingSystem, PluginConfig, StreamMetrics } from '../types/pluginConfig';

interface ObsBridgeGuideProps {
  config: PluginConfig;
  metrics: StreamMetrics;
}

function CopyCommandBlock({ title, command }: { title: string; command: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="border border-[#262b36] rounded-lg overflow-hidden bg-[#0d0f13]">
      <div className="flex items-center justify-between px-4 py-2 border-b border-[#262b36] bg-[#14171e]">
        <span className="text-xs font-medium text-[#9aa3b2]">{title}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="flex items-center gap-1.5 text-xs text-[#e6e9ef] hover:text-[#e5a93b] transition-colors cursor-pointer whitespace-nowrap"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-[#22c55e]" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? 'Скопійовано' : 'Копіювати'}
        </button>
      </div>
      <pre className="p-4 text-xs font-mono text-[#d4dae5] overflow-x-auto whitespace-pre-wrap break-all leading-relaxed m-0">
        {command}
      </pre>
    </div>
  );
}

export function ObsBridgeGuide({ config, metrics }: ObsBridgeGuideProps) {
  const [os, setOs] = useState<OperatingSystem>('windows');
  const [method, setMethod] = useState<ObsMethod>('native_plugin');

  const safeName = config.pluginName.replace(/[^a-zA-Z0-9_-]/g, '') || 'LanBridge';

  const firewallCmd =
    os === 'windows'
      ? `New-NetFirewallRule -DisplayName "${config.pluginName} UDP" -Direction Inbound -Protocol UDP -LocalPort ${config.port} -Action Allow`
      : os === 'linux'
        ? `sudo ufw allow ${config.port}/udp comment "${config.pluginName} Audio Stream"`
        : `# macOS автоматично запитає дозвіл при першому запуску OBS або ${config.pluginName} Standalone.\n# Щоб перевірити потік: sudo tcpdump -i en0 udp port ${config.port}`;

  const virtualDriverCmd =
    os === 'linux'
      ? `pactl load-module module-null-sink sink_name=lanbridge_line sink_properties=device.description="${safeName}_LineOut"\npactl load-module module-remap-source master=lanbridge_line.monitor source_name=lanbridge_mic source_properties=device.description="${safeName}_VirtualMic"`
      : os === 'macos'
        ? `brew install blackhole-2ch\n# Після встановлення оберіть "BlackHole 2ch" як Output у ${config.pluginName} Standalone RX\n# та як Mic/Auxiliary Audio в налаштуваннях OBS Studio.`
        : `# Встановіть безкоштовний VB-CABLE (або ASIO Link Pro) для створення віртуального мікрофону.\n# У ${config.pluginName} Standalone (RX) оберіть вихід: CABLE Input (VB-Audio Virtual Cable)\n# В OBS Studio → Sources → Audio Input Capture → CABLE Output (VB-Audio Virtual Cable)`;

  const pluginInstallPath =
    os === 'windows'
      ? `# Цієї папки може ще не бути — команда створить її автоматично:\nNew-Item -ItemType Directory -Force -Path "$env:ProgramData\\obs-studio\\plugins\\obs-${safeName.toLowerCase()}\\bin\\64bit"\n# Потім скопіюйте сюди obs-${safeName.toLowerCase()}.dll (якщо він зібраний із libobs)`
      : os === 'macos'
        ? `mkdir -p ~/Library/Application\\ Support/obs-studio/plugins/\n# Скопіюйте obs-${safeName.toLowerCase()}.plugin у цю папку`
        : `mkdir -p ~/.config/obs-studio/plugins/obs-${safeName.toLowerCase()}/bin/64bit/\n# Скопіюйте obs-${safeName.toLowerCase()}.so у цю папку`;

  const reaperPluginPath =
    os === 'windows'
      ? `VST3: C:\\Program Files\\Common Files\\VST3\\${safeName}.vst3\nCLAP: C:\\Program Files\\Common Files\\CLAP\\${safeName}.clap`
      : os === 'macos'
        ? `VST3: ~/Library/Audio/Plug-Ins/VST3/${safeName}.vst3\nAU:   ~/Library/Audio/Plug-Ins/Components/${safeName}.component\nCLAP: ~/Library/Audio/Plug-Ins/CLAP/${safeName}.clap`
        : `VST3: ~/.vst3/${safeName}.vst3\nCLAP: ~/.clap/${safeName}.clap`;

  const extraDriverLatency = method === 'native_plugin' ? 0 : os === 'linux' ? 2.6 : 5.3;

  return (
    <div className="space-y-10">
      <div className="space-y-2 max-w-2xl">
        <h1 className="text-2xl font-bold tracking-tight text-[#e6e9ef]">
          Підключення до OBS Studio та віртуального драйвера
        </h1>
        <p className="text-sm leading-relaxed text-[#9aa3b2]">
          Оберіть операційну систему й спосіб прийому сигналу. Нативний плагін OBS виключає зайвий
          прошарок драйвера, а режим віртуального мікрофону підходить одночасно для OBS, Discord і
          Zoom.
        </p>
      </div>

      {/* Controls: OS & Method */}
      <div className="flex flex-col md:flex-row gap-4">
        <div className="flex items-center p-1 bg-[#171a21] border border-[#262b36] rounded-lg w-fit">
          {(
            [
              { id: 'windows', label: 'Windows 10/11' },
              { id: 'macos', label: 'macOS' },
              { id: 'linux', label: 'Linux (PipeWire)' },
            ] as { id: OperatingSystem; label: string }[]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setOs(item.id)}
              className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                os === item.id
                  ? 'bg-[#e5a93b] text-[#0f1115]'
                  : 'text-[#9aa3b2] hover:text-[#e6e9ef]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center p-1 bg-[#171a21] border border-[#262b36] rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setMethod('native_plugin')}
            className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              method === 'native_plugin'
                ? 'bg-[#e5a93b] text-[#0f1115]'
                : 'text-[#9aa3b2] hover:text-[#e6e9ef]'
            }`}
          >
            Нативний плагін OBS (Рекомендовано)
          </button>
          <button
            type="button"
            onClick={() => setMethod('virtual_driver')}
            className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              method === 'virtual_driver'
                ? 'bg-[#e5a93b] text-[#0f1115]'
                : 'text-[#9aa3b2] hover:text-[#e6e9ef]'
            }`}
          >
            Віртуальний мікрофон / Line-In
          </button>
        </div>
      </div>

      {/* Signal Routing Flow Diagram */}
      <div className="bg-[#171a21] border border-[#262b36] rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[#e6e9ef]">Маршрут проходження аудіосигналу</h2>
          <span className="font-mono text-xs tabular-nums text-[#e5a93b]">
            Разом до OBS: ~{(metrics.totalLatencyMs + extraDriverLatency).toFixed(2)} мс
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr] items-center gap-3">
          <div className="p-4 rounded-lg bg-[#12141a] border border-[#262b36]">
            <div className="text-xs text-[#6c7587]">Крок 1</div>
            <div className="text-sm font-semibold text-[#e6e9ef] mt-1">Reaper Master</div>
            <div className="text-xs text-[#9aa3b2] mt-1 font-mono tabular-nums">
              {config.sampleRate} Гц · {config.bufferSamples} семплів
            </div>
          </div>

          <ArrowRight className="w-4 h-4 text-[#6c7587] hidden md:block mx-auto" />

          <div className="p-4 rounded-lg bg-[#12141a] border border-[#262b36]">
            <div className="text-xs text-[#6c7587]">Крок 2</div>
            <div className="text-sm font-semibold text-[#e6e9ef] mt-1">{config.pluginName} TX</div>
            <div className="text-xs text-[#9aa3b2] mt-1 font-mono tabular-nums">
              UDP {config.targetHost}:{config.port}
            </div>
          </div>

          <ArrowRight className="w-4 h-4 text-[#6c7587] hidden md:block mx-auto" />

          <div className="p-4 rounded-lg bg-[#12141a] border border-[#e5a93b]/50">
            <div className="text-xs text-[#e5a93b]">
              {method === 'native_plugin' ? 'Прямий прийом' : 'Віртуальний пристрій'}
            </div>
            <div className="text-sm font-semibold text-[#e6e9ef] mt-1">
              {method === 'native_plugin'
                ? 'obs-lanbridge'
                : os === 'windows'
                  ? 'VB-CABLE / SysVAD'
                  : os === 'macos'
                    ? 'BlackHole 2ch'
                    : 'PipeWire Null-Sink'}
            </div>
            <div className="text-xs text-[#9aa3b2] mt-1 font-mono tabular-nums">
              {extraDriverLatency === 0 ? '+0.00 мс' : `+${extraDriverLatency.toFixed(1)} мс`}
            </div>
          </div>

          <ArrowRight className="w-4 h-4 text-[#6c7587] hidden md:block mx-auto" />

          <div className="p-4 rounded-lg bg-[#12141a] border border-[#262b36]">
            <div className="text-xs text-[#6c7587]">Крок 4</div>
            <div className="text-sm font-semibold text-[#e6e9ef] mt-1">OBS Studio</div>
            <div className="text-xs text-[#9aa3b2] mt-1">
              {method === 'native_plugin' ? 'Audio Input Source' : 'Mic / Line-In Capture'}
            </div>
          </div>
        </div>
      </div>

      {/* Step-by-step instructions & commands */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#171a21] border border-[#262b36] rounded-xl p-6 space-y-4">
          <h3 className="text-base font-semibold text-[#e6e9ef]">
            {method === 'native_plugin'
              ? '01. Встановлення нативного плагіна OBS'
              : '01. Створення віртуального мікрофону'}
          </h3>

          {method === 'native_plugin' ? (
            <div className="space-y-3 text-sm text-[#9aa3b2] leading-relaxed">
              {os === 'windows' && (
                <p className="text-xs text-[#f8dfb0] bg-[#e5a93b]/10 border border-[#e5a93b]/35 rounded-lg p-3">
                  На Windows стандартна збірка GitHub Actions створює <strong className="text-[#e6e9ef]">{safeName}.vst3</strong>,{' '}
                  <strong className="text-[#e6e9ef]">{safeName}.clap</strong> і <strong className="text-[#e6e9ef]">{safeName}.exe</strong> (Standalone).
                  Щоб одразу передати звук у OBS без компіляції <code className="font-mono">libobs</code>, перейдіть на вкладку{' '}
                  <strong className="text-[#e6e9ef]">«Віртуальний мікрофон / Line-In»</strong> (Standalone RX + VB-CABLE).
                </p>
              )}
              <p>
                У репозиторії є файл{' '}
                <code className="font-mono text-xs text-[#e6e9ef]">
                  Source/ObsBridge/obs-lanbridge.c
                </code>
                . Папку плагінів OBS потрібно створити вручну, якщо вона ще не існує:
              </p>
              <CopyCommandBlock
                title={
                  os === 'windows'
                    ? 'PowerShell: створити папку плагіна OBS'
                    : 'Термінал: створити папку плагіна OBS'
                }
                command={pluginInstallPath}
              />
              <CopyCommandBlock title="Куди копіювати плагін для Reaper" command={reaperPluginPath} />
              <p className="text-xs text-[#9aa3b2]">
                Після перезапуску OBS натисніть «+» у панелі Sources → оберіть{' '}
                <strong className="text-[#e6e9ef]">{config.pluginName} Audio Input</strong>, вкажіть
                IP <code className="font-mono text-[#e6e9ef]">{config.targetHost}</code>, порт{' '}
                <code className="font-mono text-[#e6e9ef]">{config.port}</code> та за потреби{' '}
                <strong className="text-[#e6e9ef]">Stream Name Filter</strong>{' '}
                (наприклад, <code className="font-mono text-[#e6e9ef]">{config.streamName || 'Reaper Master'}</code>;
                пусто або <code className="font-mono text-[#e6e9ef]">*</code> — приймати будь-який потік).
                {config.enableEncryption && (
                  <>
                    {' '}
                    Також введіть ваш ключ шифрування у полі{' '}
                    <strong className="text-[#e6e9ef]">Optional Encryption Key (PSK)</strong>.
                  </>
                )}
              </p>
            </div>
          ) : (
            <div className="space-y-3 text-sm text-[#9aa3b2] leading-relaxed">
              <p>
                Цей спосіб створює повноцінний віртуальний пристрій мікрофону / Line Output, який
                бачить не лише OBS Studio, а й Discord, Teams, Zoom чи браузер.
              </p>
              <CopyCommandBlock title="Куди копіювати плагін для Reaper" command={reaperPluginPath} />
              <CopyCommandBlock
                title={
                  os === 'linux'
                    ? 'Команди PipeWire / PulseAudio'
                    : os === 'macos'
                      ? 'Встановлення BlackHole (Homebrew)'
                      : 'Налаштування VB-CABLE на Windows'
                }
                command={virtualDriverCmd}
              />
            </div>
          )}
        </div>

        <div className="bg-[#171a21] border border-[#262b36] rounded-xl p-6 space-y-4">
          <h3 className="text-base font-semibold text-[#e6e9ef]">
            02. Відкриття порту в локальній мережі
          </h3>
          <p className="text-sm text-[#9aa3b2] leading-relaxed">
            Щоб UDP-пакети проходили з компʼютера з Reaper на компʼютер або OBS без затримок,
            додайте правило брандмауера для порту{' '}
            <code className="font-mono text-xs text-[#e6e9ef]">{config.port}/udp</code>.
          </p>
          <CopyCommandBlock
            title={
              os === 'windows'
                ? 'PowerShell (від імені адміністратора)'
                : os === 'linux'
                  ? 'Термінал (UFW Firewall)'
                  : 'macOS (діагностика потоку)'
            }
            command={firewallCmd}
          />
          <p className="text-xs text-[#6c7587] leading-relaxed">
            Порада: для передачі без жодної втрати пакетів (PCM 24-bit) використовуйте дротовий
            Gigabit Ethernet. Якщо передаєте по Wi-Fi — оберіть кодек FLAC або Opus на вкладці
            «Пульт плагіна».
          </p>
        </div>
      </div>
    </div>
  );
}
