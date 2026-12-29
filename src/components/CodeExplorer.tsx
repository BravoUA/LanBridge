import { useMemo, useState } from 'react';
import { Check, Copy, Download, FileCode2 } from 'lucide-react';
import { PluginConfig } from '../types/pluginConfig';
import { GeneratedFile, generateRepositoryFiles } from '../generators/projectGenerator';

interface CodeExplorerProps {
  config: PluginConfig;
  onChange: <K extends keyof PluginConfig>(key: K, value: PluginConfig[K]) => void;
}

const CATEGORY_LABELS: Record<GeneratedFile['category'], string> = {
  ci: 'GitHub Actions',
  build: 'Збірка CMake',
  network: 'Мережа та протокол',
  dsp: 'Ядро плагіна (JUCE)',
  obs: 'OBS і драйвер',
  docs: 'Документація',
};

export function CodeExplorer({ config, onChange }: CodeExplorerProps) {
  const files = useMemo(() => generateRepositoryFiles(config), [config]);
  const [selectedPath, setSelectedPath] = useState<string>(files[0].path);
  const [copied, setCopied] = useState(false);

  const activeFile = useMemo(
    () => files.find((f) => f.path === selectedPath) ?? files[0],
    [files, selectedPath]
  );

  const lines = useMemo(() => activeFile.content.split('\n'), [activeFile.content]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleDownloadSingle = () => {
    const blob = new Blob([activeFile.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeFile.path.split('/').pop() || 'file.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const grouped = useMemo(() => {
    const map = new Map<GeneratedFile['category'], GeneratedFile[]>();
    for (const f of files) {
      const list = map.get(f.category) ?? [];
      list.push(f);
      map.set(f.category, list);
    }
    return Array.from(map.entries());
  }, [files]);

  return (
    <div className="space-y-8">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <h1 className="text-2xl font-bold tracking-tight text-[#e6e9ef]">
            Вихідний код відкритого репозиторію
          </h1>
          <p className="text-sm text-[#9aa3b2]">
            Усі файли нижче генеруються динамічно з вашими параметрами. Змініть метадані — і код
            CMake, C++, OBS та GitHub Actions оновиться автоматично.
          </p>
        </div>
        <div className="text-xs text-[#9aa3b2] whitespace-nowrap shrink-0 tabular-nums">
          {files.length} файлів · C++20 / C99 / CMake 3.22
        </div>
      </div>

      {/* Live Metadata Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 p-5 bg-[#171a21] border border-[#262b36] rounded-xl">
        <div className="space-y-1">
          <label htmlFor="meta-name" className="text-xs text-[#9aa3b2]">
            Назва плагіна
          </label>
          <input
            id="meta-name"
            type="text"
            value={config.pluginName}
            onChange={(e) => onChange('pluginName', e.target.value)}
            className="w-full px-3 py-2 text-xs font-mono bg-[#0f1115] border border-[#262b36] rounded-lg text-[#e6e9ef] focus:border-[#e5a93b] focus:outline-none"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="meta-manuf" className="text-xs text-[#9aa3b2]">
            Автор / організація
          </label>
          <input
            id="meta-manuf"
            type="text"
            value={config.manufacturer}
            onChange={(e) => onChange('manufacturer', e.target.value)}
            className="w-full px-3 py-2 text-xs font-mono bg-[#0f1115] border border-[#262b36] rounded-lg text-[#e6e9ef] focus:border-[#e5a93b] focus:outline-none"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="meta-bundle" className="text-xs text-[#9aa3b2]">
            Bundle ID
          </label>
          <input
            id="meta-bundle"
            type="text"
            value={config.bundleId}
            onChange={(e) => onChange('bundleId', e.target.value)}
            className="w-full px-3 py-2 text-xs font-mono bg-[#0f1115] border border-[#262b36] rounded-lg text-[#e6e9ef] focus:border-[#e5a93b] focus:outline-none"
          />
          <p className="text-[11px] text-[#9aa3b2]">
            Усі плагіни з однаковим полем «Автор / організація» (напр. BravoUA) та префіксом
            Bundle ID групуються в DAW в одну папку виробника.
          </p>
        </div>
        <div className="space-y-1">
          <label htmlFor="meta-ver" className="text-xs text-[#9aa3b2]">
            Версія
          </label>
          <input
            id="meta-ver"
            type="text"
            value={config.version}
            onChange={(e) => onChange('version', e.target.value)}
            className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-[#0f1115] border border-[#262b36] rounded-lg text-[#e6e9ef] focus:border-[#e5a93b] focus:outline-none"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="meta-lic" className="text-xs text-[#9aa3b2]">
            Ліцензія
          </label>
          <select
            id="meta-lic"
            value={config.license}
            onChange={(e) => onChange('license', e.target.value as PluginConfig['license'])}
            className="w-full px-3 py-2 text-xs font-mono bg-[#0f1115] border border-[#262b36] rounded-lg text-[#e6e9ef] focus:border-[#e5a93b] focus:outline-none cursor-pointer"
          >
            <option value="MIT">MIT</option>
            <option value="Apache-2.0">Apache-2.0</option>
            <option value="GPL-3.0">GPL-3.0</option>
          </select>
        </div>
      </div>

      {/* File Tree + Code Viewport */}
      <div className="grid grid-cols-1 lg:grid-cols-12 border border-[#262b36] rounded-xl overflow-hidden bg-[#171a21]">
        {/* Tree sidebar */}
        <aside className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-[#262b36] p-4 space-y-5 bg-[#12141a]">
          {grouped.map(([category, groupFiles]) => (
            <div key={category} className="space-y-1.5">
              <div className="px-2 text-[11px] font-semibold text-[#6c7587]">
                {CATEGORY_LABELS[category]}
              </div>
              <div className="space-y-0.5">
                {groupFiles.map((file) => {
                  const active = file.path === activeFile.path;
                  return (
                    <button
                      key={file.path}
                      type="button"
                      onClick={() => setSelectedPath(file.path)}
                      className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-left text-xs font-mono transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#e5a93b]/15 text-[#f8dfb0]'
                          : 'text-[#9aa3b2] hover:bg-[#1b1f28] hover:text-[#e6e9ef]'
                      }`}
                    >
                      <FileCode2 className="w-3.5 h-3.5 shrink-0 opacity-75" />
                      <span className="truncate">{file.path.split('/').pop()}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </aside>

        {/* Code Viewer */}
        <div className="lg:col-span-9 flex flex-col min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-[#262b36] bg-[#171a21]">
            <div className="min-w-0">
              <div className="text-xs font-mono font-semibold text-[#e6e9ef] truncate">
                {activeFile.path}
              </div>
              <div className="text-xs text-[#9aa3b2] mt-0.5">{activeFile.summary}</div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopy}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#262b36] bg-[#12141a] text-[#e6e9ef] hover:border-[#343b49] transition-colors whitespace-nowrap cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-[#22c55e]" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Скопійовано' : 'Копіювати'}
              </button>
              <button
                type="button"
                onClick={handleDownloadSingle}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#262b36] bg-[#12141a] text-[#e6e9ef] hover:border-[#343b49] transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Файл
              </button>
            </div>
          </div>

          <div className="overflow-auto max-h-[620px] bg-[#0d0f13] p-4">
            <pre className="text-xs font-mono leading-5 text-[#d4dae5] m-0">
              <code>
                {lines.map((line, i) => (
                  <div key={i} className="flex">
                    <span className="w-10 pr-4 text-right select-none text-[#4c5464] tabular-nums shrink-0">
                      {i + 1}
                    </span>
                    <span className="whitespace-pre">{line || ' '}</span>
                  </div>
                ))}
              </code>
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
