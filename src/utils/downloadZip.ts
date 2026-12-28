import JSZip from 'jszip';
import { PluginConfig } from '../types/pluginConfig';
import { generateRepositoryFiles } from '../generators/projectGenerator';

export async function downloadProjectZip(config: PluginConfig): Promise<void> {
  const zip = new JSZip();
  const folderName = config.pluginName.replace(/[^a-zA-Z0-9_-]/g, '') || 'LanBridge';
  const root = zip.folder(folderName);
  if (!root) return;

  const files = generateRepositoryFiles(config);
  for (const file of files) {
    root.file(file.path, file.content);
  }

  // Also include a non-hidden copy of build.yml so browsers/explorers that hide .github don't miss it
  const workflowFile = files.find((f) => f.path === '.github/workflows/build.yml');
  if (workflowFile) {
    root.file('build-workflow-COPY-TO-.github-workflows-build.yml', workflowFile.content);
  }

  // Add clean .gitignore for CMake build folders
  root.file(
    '.gitignore',
    `build/\ndist/\nartifacts/\nrelease-zips/\n*.user\n.DS_Store\n.vscode/\n`
  );

  // Add license file matching user's choice
  const year = new Date().getFullYear();
  const licenseText =
    config.license === 'MIT'
      ? `MIT License\n\nCopyright (c) ${year} ${config.manufacturer}\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, subject to standard MIT terms.\n`
      : config.license === 'Apache-2.0'
        ? `Apache License, Version 2.0\nCopyright (c) ${year} ${config.manufacturer}\nLicensed under the Apache License, Version 2.0.\n`
        : `GNU General Public License v3.0\nCopyright (c) ${year} ${config.manufacturer}\nThis program is free software under the terms of GPLv3.\n`;

  root.file('LICENSE', licenseText);

  try {
    const logoResp = await fetch('/lanbridge-logo.png');
    if (logoResp.ok) {
      const logoBytes = await logoResp.arrayBuffer();
      root.file('Assets/LanBridgeIcon.png', logoBytes);
      root.file('obs-lanbridge/assets/lanbridge-logo.png', logoBytes);
    }
  } catch {
    // Non-fatal if logo asset cannot be fetched offline
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${folderName}-v${config.version}-source.zip`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
