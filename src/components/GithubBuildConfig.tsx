import { useMemo, useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { PluginConfig } from '../types/pluginConfig';
import { generateRepositoryFiles } from '../generators/projectGenerator';

interface GithubBuildConfigProps {
  config: PluginConfig;
  onChange: <K extends keyof PluginConfig>(key: K, value: PluginConfig[K]) => void;
  onDownloadZip: () => void;
}

export function GithubBuildConfig({ config, onChange, onDownloadZip }: GithubBuildConfigProps) {
  const [copiedCmd, setCopiedCmd] = useState(false);

  const safeName = config.pluginName.replace(/[^a-zA-Z0-9_-]/g, '') || 'LanBridge';

  const workflowFile = useMemo(() => {
    const files = generateRepositoryFiles(config);
    return files.find((f) => f.path === '.github/workflows/build.yml')!;
  }, [config]);

  const gitPushCmd = `git init
git add .
git commit -m "Initial ${config.pluginName} v${config.version}"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/${safeName}.git
git push -u origin main

# Щоб GitHub Actions автоматично створив Release із готовими файлами:
git tag v${config.version}
git push origin v${config.version}`;

  const handleCopyCmd = async () => {
    try {
      await navigator.clipboard.writeText(gitPushCmd);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      setCopiedCmd(false);
    }
  };

  const togglePlatform = (key: keyof PluginConfig['platforms']) => {
    const next = { ...config.platforms, [key]: !config.platforms[key] };
    // Ensure at least one OS stays selected
    if (!next.windows && !next.macos && !next.linux) return;
    onChange('platforms', next);
  };

  const toggleFormat = (key: keyof PluginConfig['formats']) => {
    onChange('formats', { ...config.formats, [key]: !config.formats[key] });
  };

  return (
    <div className="space-y-10">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-2 max-w-2xl">
          <h1 className="text-2xl font-bold tracking-tight text-[#e6e9ef]">
            Автоматична кросплатформна збірка через GitHub Actions
          </h1>
          <p className="text-sm leading-relaxed text-[#9aa3b2]">
            Вам не потрібно встановлювати компілятори локально. Оберіть потрібні платформи та
            формати плагіна — завантажте архів і відправте його в GitHub-репозиторій.
          </p>
        </div>

        <button
          type="button"
          onClick={onDownloadZip}
          className="flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#e5a93b] text-[#0f1115] hover:bg-[#f0b852] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-4 h-4" />
          Завантажити готовий ZIP
        </button>
      </div>

      {/* Platform & Format Toggles */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#171a21] border border-[#262b36] rounded-xl p-6 space-y-4">
          <h2 className="text-base font-semibold text-[#e6e9ef]">Цільові платформи збірки</h2>
          <div className="divide-y divide-[#262b36]">
            {(
              [
                {
                  key: 'windows',
                  title: 'Windows x64',
                  detail: 'Visual Studio 2022 · VST3, Standalone .exe, OBS DLL',
                },
                {
                  key: 'macos',
                  title: 'macOS Universal (Apple Silicon + Intel)',
                  detail: 'Xcode · arm64 + x86_64 · VST3, AU (.component), OBS',
                },
                {
                  key: 'linux',
                  title: 'Linux x64 (Ubuntu 22.04+)',
                  detail: 'Ninja / GCC · VST3, CLAP, PipeWire / JACK підтримка',
                },
              ] as const
            ).map((item) => (
              <label
                key={item.key}
                className="flex items-center justify-between gap-4 py-3.5 first:pt-1 last:pb-1 cursor-pointer"
              >
                <div>
                  <div className="text-sm font-medium text-[#e6e9ef]">{item.title}</div>
                  <div className="text-xs text-[#9aa3b2] mt-0.5">{item.detail}</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.platforms[item.key]}
                  onChange={() => togglePlatform(item.key)}
                  className="accent-[#e5a93b] w-4 h-4 rounded cursor-pointer shrink-0"
                />
              </label>
            ))}
          </div>
        </div>

        <div className="bg-[#171a21] border border-[#262b36] rounded-xl p-6 space-y-4">
          <h2 className="text-base font-semibold text-[#e6e9ef]">Формати плагінів і модулі</h2>
          <div className="divide-y divide-[#262b36]">
            {(
              [
                {
                  key: 'vst3',
                  title: 'VST3',
                  detail: 'Стандартний формат для Reaper на Windows, macOS і Linux',
                },
                {
                  key: 'clap',
                  title: 'CLAP',
                  detail: 'Сучасний відкритий формат з нативною підтримкою у Reaper',
                },
                {
                  key: 'au',
                  title: 'AU (Audio Units)',
                  detail: 'Для macOS (Reaper, Logic Pro, GarageBand)',
                },
                {
                  key: 'standalone',
                  title: 'Standalone (RX/TX додаток)',
                  detail: 'Для прийому потоку й виводу у віртуальний мікрофон',
                },
                {
                  key: 'obsSource',
                  title: 'Нативний плагін OBS Studio',
                  detail: 'Джерело obs-lanbridge для прямого прийому UDP в OBS',
                },
              ] as const
            ).map((item) => (
              <label
                key={item.key}
                className="flex items-center justify-between gap-4 py-3 first:pt-1 last:pb-1 cursor-pointer"
              >
                <div>
                  <div className="text-sm font-medium text-[#e6e9ef]">{item.title}</div>
                  <div className="text-xs text-[#9aa3b2] mt-0.5">{item.detail}</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.formats[item.key]}
                  onChange={() => toggleFormat(item.key)}
                  className="accent-[#e5a93b] w-4 h-4 rounded cursor-pointer shrink-0"
                />
              </label>
            ))}
          </div>
          {config.formats.obsSource && (
            <label className="flex items-center justify-between gap-4 pt-3 mt-1 border-t border-[#262b36] cursor-pointer">
              <div>
                <div className="text-sm font-medium text-[#e6e9ef]">
                  Автоматично завантажувати OBS Studio SDK (libobs)
                </div>
                <div className="text-xs text-[#9aa3b2] mt-0.5">
                  Клонує obs-studio 30.2.3 у runner, щоб obs-lanbridge компілювався без ручної установки
                </div>
              </div>
              <input
                type="checkbox"
                checked={config.autoDownloadObsSdk}
                onChange={(e) => onChange('autoDownloadObsSdk', e.target.checked)}
                className="accent-[#e5a93b] w-4 h-4 rounded cursor-pointer shrink-0"
              />
            </label>
          )}
        </div>
      </div>

      {/* Git Push & Workflow Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-5 bg-[#171a21] border border-[#262b36] rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#e6e9ef]">Публікація та запуск збірки</h2>
            <button
              type="button"
              onClick={handleCopyCmd}
              className="flex items-center gap-1.5 text-xs text-[#e6e9ef] hover:text-[#e5a93b] transition-colors cursor-pointer whitespace-nowrap"
            >
              {copiedCmd ? <Check className="w-3.5 h-3.5 text-[#22c55e]" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedCmd ? 'Скопійовано' : 'Копіювати'}
            </button>
          </div>
          <p className="text-xs text-[#9aa3b2] leading-relaxed">
            Розпакуйте ZIP-архів у порожню папку й виконайте команди нижче. Після створення тегу{' '}
            <code className="font-mono text-[#e6e9ef]">v{config.version}</code> готові архіви
            зʼявляться у розділі Releases.
          </p>
          <pre className="p-4 rounded-lg bg-[#0d0f13] border border-[#262b36] text-xs font-mono text-[#d4dae5] overflow-x-auto leading-relaxed m-0">
            {gitPushCmd}
          </pre>
        </div>

        <div className="xl:col-span-7 bg-[#171a21] border border-[#262b36] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#262b36] flex items-center justify-between">
            <span className="text-xs font-mono font-semibold text-[#e6e9ef]">
              .github/workflows/build.yml
            </span>
            <span className="text-xs text-[#9aa3b2]">Оновлюється автоматично</span>
          </div>
          <pre className="p-4 bg-[#0d0f13] text-xs font-mono text-[#d4dae5] overflow-auto max-h-[420px] leading-relaxed m-0">
            {workflowFile.content}
          </pre>
        </div>
      </div>
    </div>
  );
}
