import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Check } from 'lucide-react';
import {
  calculateStreamMetrics,
  DEFAULT_CONFIG,
  PluginConfig,
} from './types/pluginConfig';
import { useStudioAudio } from './hooks/useStudioAudio';
import { downloadProjectZip } from './utils/downloadZip';
import { PluginWorkbench } from './components/PluginWorkbench';
import { CodeExplorer } from './components/CodeExplorer';
import { ObsBridgeGuide } from './components/ObsBridgeGuide';
import { GithubBuildConfig } from './components/GithubBuildConfig';

type WorkspaceTab = 'workbench' | 'code' | 'obs' | 'build';

const STORAGE_KEY = 'lanbridge-config-v1';

const NAV_ITEMS: { id: WorkspaceTab; label: string }[] = [
  { id: 'workbench', label: 'Пульт плагіна' },
  { id: 'code', label: 'Вихідний код' },
  { id: 'obs', label: 'OBS та драйвер' },
  { id: 'build', label: 'Збірка GitHub' },
];

function loadSavedConfig(): PluginConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<PluginConfig>;
    return {
      ...DEFAULT_CONFIG,
      ...parsed,
      platforms: { ...DEFAULT_CONFIG.platforms, ...(parsed.platforms ?? {}) },
      formats: { ...DEFAULT_CONFIG.formats, ...(parsed.formats ?? {}) },
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export default function App() {
  const [config, setConfig] = useState<PluginConfig>(loadSavedConfig);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('workbench');
  const [zipStatus, setZipStatus] = useState<'idle' | 'building' | 'done'>('idle');

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch {
      // ignore storage quota errors
    }
  }, [config]);

  const updateConfig = useCallback(
    <K extends keyof PluginConfig>(key: K, value: PluginConfig[K]) => {
      setConfig((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  const applyPreset = useCallback((patch: Partial<PluginConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const metrics = useMemo(() => calculateStreamMetrics(config), [config]);

  const {
    source,
    selectSource,
    monitorOutput,
    toggleMonitor,
    audioError,
    sampleMeters,
  } = useStudioAudio(config.gainDb, config.mute, metrics.effectiveDropRatePct);

  const handleDownloadZip = useCallback(async () => {
    if (zipStatus === 'building') return;
    setZipStatus('building');
    try {
      await downloadProjectZip(config);
      setZipStatus('done');
      window.setTimeout(() => setZipStatus('idle'), 2200);
    } catch {
      setZipStatus('idle');
    }
  }, [config, zipStatus]);

  return (
    <div className="min-h-screen flex flex-col bg-[#0f1115] text-[#e6e9ef]">
      {/* Top Bar Contract: exactly 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-[#0f1115]/95 backdrop-blur border-b border-[#262b36]">
        <div className="max-w-[1360px] mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand emblem + wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('workbench')}
            className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-[#e6e9ef] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <img
              src="/lanbridge-logo.png"
              alt="LanBridge logo"
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-lg object-cover border border-[#262b36]"
            />
            <span>LanBridge</span>
            <span className="text-[11px] font-semibold text-[#9aa3b2] tracking-wide mt-0.5">
              {config.manufacturer}
            </span>
          </button>

          {/* Zone 2: 4 concise single-line nav links */}
          <nav
            aria-label="Основна навігація"
            className="hidden md:flex items-center gap-7 text-sm font-medium h-full"
          >
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative h-full flex items-center whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active ? 'text-[#e6e9ef]' : 'text-[#9aa3b2] hover:text-[#e6e9ef]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#e5a93b]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action */}
          <button
            type="button"
            onClick={handleDownloadZip}
            className="flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#e5a93b] text-[#0f1115] hover:bg-[#f0b852] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {zipStatus === 'done' ? (
              <>
                <Check className="w-3.5 h-3.5" />
                Збережено
              </>
            ) : (
              <>
                <Download className="w-3.5 h-3.5" />
                {zipStatus === 'building' ? 'Збірка…' : 'Завантажити ZIP'}
              </>
            )}
          </button>
        </div>

        {/* Mobile secondary row only below md breakpoint */}
        <nav
          aria-label="Мобільна навігація"
          className="md:hidden flex items-center gap-1 px-4 pb-2.5 overflow-x-auto border-t border-[#262b36]/60 pt-2"
        >
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active ? 'bg-[#e5a93b]/15 text-[#f8dfb0]' : 'text-[#9aa3b2]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1360px] w-full mx-auto px-5 sm:px-8 py-8 sm:py-10">
        {activeTab === 'workbench' && (
          <PluginWorkbench
            config={config}
            metrics={metrics}
            onChange={updateConfig}
            onApplyPreset={applyPreset}
            audioSource={source}
            onSelectSource={selectSource}
            monitorOutput={monitorOutput}
            onToggleMonitor={toggleMonitor}
            audioError={audioError}
            sampleMeters={sampleMeters}
          />
        )}

        {activeTab === 'code' && (
          <CodeExplorer config={config} onChange={updateConfig} />
        )}

        {activeTab === 'obs' && (
          <ObsBridgeGuide config={config} metrics={metrics} />
        )}

        {activeTab === 'build' && (
          <GithubBuildConfig
            config={config}
            onChange={updateConfig}
            onDownloadZip={handleDownloadZip}
          />
        )}
      </main>

      {/* Quiet minimal footer */}
      <footer className="border-t border-[#262b36] mt-8">
        <div className="max-w-[1360px] mx-auto px-5 sm:px-8 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#6c7587]">
          <span>
            {config.pluginName} · Відкритий аудіопротокол ({config.license})
          </span>
          <span>
            Reaper (VST3 / AU / CLAP) · OBS Studio · GitHub Actions CI
          </span>
        </div>
      </footer>
    </div>
  );
}
