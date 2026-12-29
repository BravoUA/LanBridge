# obs-lanbridge (Standalone OBS Studio Plugin)

Окремий нативний плагін входу аудіо для **OBS Studio** (Windows, Linux, macOS), який приймає потік напряму з плагіна **LanBridge** у Reaper без віртуальних кабелів (VB-CABLE / BlackHole).

## Можливості
- Протокол **LanBridge v3** (28-байтний заголовок)
- Фільтрація за **Stream Name Filter** (кілька окремих потоків на одній IP/порту; пусто або `*` — приймати будь-який)
- Точне **PSK-шифрування** (будь-якої довжини; TX і RX повинні мати однаковий ключ або обидва порожні)
- Кодеки: **PCM 24-bit**, **PCM 16-bit**, **Opus Low-Delay** (із PLC при втраті пакетів)
- Живе оновлення `Host`, `Port`, `Stream Name Filter` і `PSK` без перезапуску OBS

## Встановлення (Windows)
1. Завантажте артефакт **`obs-lanbridge-Windows-x64`** із GitHub Actions (`Build OBS Plugin`).
2. Розпакуйте архів і запустіть у PowerShell (від імені адміністратора):
   ```powershell
   .\install-windows.ps1
   ```
   Скрипт автоматично створить `C:\ProgramData\obs-studio\plugins\obs-lanbridge\bin\64bit\` і скопіює `obs-lanbridge.dll`.
3. Перезапустіть **OBS Studio** → **Sources** → **`+`** → **BravoUA: LanBridge Audio Input**.
4. Вкажіть `Multicast / Sender IP` (`239.255.10.10`), `UDP Port` (`49160`), за потреби `Stream Name Filter` і `PSK`.

## Встановлення (Linux)
```bash
mkdir -p ~/.config/obs-studio/plugins/obs-lanbridge/bin/64bit/
cp obs-lanbridge/bin/64bit/obs-lanbridge.so ~/.config/obs-studio/plugins/obs-lanbridge/bin/64bit/
```

## Встановлення (macOS)
```bash
mkdir -p ~/Library/Application\ Support/obs-studio/plugins/
cp -R obs-lanbridge.plugin ~/Library/Application\ Support/obs-studio/plugins/
```
