# Віртуальний мікрофон / Line-In для OBS Studio

LanBridge підтримує **два способи** підключення потоку з Reaper Master до OBS Studio:

## 1. Рекомендований: нативний плагін OBS Studio (нульова додаткова затримка)
Файл `Source/ObsBridge/obs-lanbridge.c` реєструє джерело **LanBridge Audio Input** безпосередньо всередині OBS Studio.
- Підтримка **PCM24, PCM16 та Opus** (з FEC/PLC).
- Опційне поле пароля **PSK** для шифрування потоку в спільній Wi-Fi мережі.
- Прямий прийом UDP (`239.255.10.10:49160`) без віртуальної звукової карти.

## 2. Віртуальний драйвер мікрофона / Line Output (для Discord, Zoom, браузера, OBS)
Запустіть зібраний додаток **LanBridge Standalone (режим RX)** і спрямуйте його вихід у віртуальний пристрій:

- **Linux (PipeWire / PulseAudio):**
  ```bash
  pactl load-module module-null-sink sink_name=lanbridge_sink sink_properties=device.description="LanBridge_Line"
  pactl load-module module-remap-source master=lanbridge_sink.monitor source_name=lanbridge_mic source_properties=device.description="LanBridge_Mic"
  ```
- **macOS (CoreAudio HAL):**
  Встановіть відкритий **BlackHole 2ch** (MIT/GPL), оберіть його як вихід у LanBridge Standalone RX і як мікрофон в OBS Studio.
- **Windows (WASAPI / Virtual Cable):**
  Виберіть **VB-CABLE Input** як вихід у LanBridge Standalone RX. В OBS додайте **Audio Input Capture → CABLE Output**.
