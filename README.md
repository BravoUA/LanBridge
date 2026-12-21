# LanBridge

Відкритий кросплатформний аудіоплагін для **Reaper** (VST3, AU, Standalone, CLAP) і **OBS Studio** для передачі аудіо локальною мережею з мінімальною затримкою та підтримкою Lossless-кодеків.

## Можливості версії 1.1.0
- **Кодеки:** PCM 24-bit, PCM 16-bit, **libFLAC** (низькозатримковий Lossless) та **Opus** (FEC + PLC)
- **Компенсація дрейфу частот (ASRC):** `Увімкнено`
- **Автовиявлення у LAN (UDP beacon):** `Увімкнено (порт 49161)`
- **Захист від втрати пакетів (FEC/PLC):** `Увімкнено`
- **Опційне PSK-шифрування:** `Вимкнено`
- **Автозавантаження OBS SDK у GitHub Actions:** `Увімкнено`

## Як зібрати через GitHub Actions
```bash
git init
git add .
git commit -m "Initial LanBridge v1.1.0"
git branch -M main
git remote add origin https://github.com/YOUR_USER/LanBridge.git
git push -u origin main
git tag v1.1.0
git push origin v1.1.0
```
