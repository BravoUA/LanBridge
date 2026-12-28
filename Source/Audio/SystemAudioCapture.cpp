#include "SystemAudioCapture.h"
#include <algorithm>
#include <cmath>
#include <cstring>
#include <vector>

#if defined(_WIN32)
  #ifndef NOMINMAX
    #define NOMINMAX
  #endif
  #ifndef WIN32_LEAN_AND_MEAN
    #define WIN32_LEAN_AND_MEAN
  #endif
  #include <windows.h>
  #include <objbase.h>
  #include <mmdeviceapi.h>
  #include <audioclient.h>
  #include <mmreg.h>
#endif

namespace lanbridge {

#if defined(_WIN32)
namespace {

static const GUID kSubTypeIeeeFloat = {
    0x00000003, 0x0000, 0x0010,
    { 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71 }
};

static const GUID kSubTypePcm = {
    0x00000001, 0x0000, 0x0010,
    { 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71 }
};

static bool inspectWaveFormat(const WAVEFORMATEX* fmt, bool& outIsFloat, int& outBits, int& outSrcCh) noexcept {
    if (fmt == nullptr || fmt->nChannels == 0 || fmt->nSamplesPerSec == 0)
        return false;

    outSrcCh = static_cast<int>(fmt->nChannels);
    outBits = static_cast<int>(fmt->wBitsPerSample);
    outIsFloat = false;

    if (fmt->wFormatTag == WAVE_FORMAT_IEEE_FLOAT) {
        outIsFloat = (outBits == 32);
        return outIsFloat;
    }
    if (fmt->wFormatTag == WAVE_FORMAT_PCM) {
        return outBits == 16 || outBits == 24 || outBits == 32;
    }
    if (fmt->wFormatTag == WAVE_FORMAT_EXTENSIBLE && fmt->cbSize >= 22) {
        const auto* ext = reinterpret_cast<const WAVEFORMATEXTENSIBLE*>(fmt);
        if (IsEqualGUID(ext->SubFormat, kSubTypeIeeeFloat)) {
            outIsFloat = (outBits == 32);
            return outIsFloat;
        }
        if (IsEqualGUID(ext->SubFormat, kSubTypePcm)) {
            return outBits == 16 || outBits == 24 || outBits == 32;
        }
    }
    return false;
}

static inline float readSampleNormalized(const uint8_t* ptr, bool isFloat, int bits) noexcept {
    if (isFloat && bits == 32) {
        float v = 0.0f;
        std::memcpy(&v, ptr, sizeof(float));
        if (!std::isfinite(v)) return 0.0f;
        return (std::max)(-1.0f, (std::min)(1.0f, v));
    }
    if (bits == 16) {
        int16_t s = 0;
        std::memcpy(&s, ptr, sizeof(int16_t));
        return static_cast<float>(s) / 32768.0f;
    }
    if (bits == 24) {
        int32_t v = static_cast<int32_t>(ptr[0])
                  | (static_cast<int32_t>(ptr[1]) << 8)
                  | (static_cast<int32_t>(ptr[2]) << 16);
        if (v & 0x800000) v |= ~0xFFFFFF;
        return static_cast<float>(v) / 8388608.0f;
    }
    if (bits == 32) {
        int32_t s = 0;
        std::memcpy(&s, ptr, sizeof(int32_t));
        return static_cast<float>(static_cast<double>(s) / 2147483648.0);
    }
    return 0.0f;
}

template <typename T>
static void safeRelease(T*& p) noexcept {
    if (p != nullptr) {
        p->Release();
        p = nullptr;
    }
}

} // namespace
#endif

SystemAudioCapture::SystemAudioCapture()
    : juce::Thread("LanBridgeSysAudio") {}

SystemAudioCapture::~SystemAudioCapture() {
    stop();
}

bool SystemAudioCapture::isSupported() noexcept {
#if defined(_WIN32)
    return true;
#else
    return false;
#endif
}

void SystemAudioCapture::setError(const juce::String& err) {
    const juce::ScopedLock sl(errLock_);
    lastError_ = err;
}

juce::String SystemAudioCapture::getLastError() const {
    const juce::ScopedLock sl(errLock_);
    return lastError_;
}

bool SystemAudioCapture::probeFormat(uint32_t& outSampleRate, int& outChannels) {
#if defined(_WIN32)
    const HRESULT comHr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    const bool didInit = SUCCEEDED(comHr);

    IMMDeviceEnumerator* enumerator = nullptr;
    IMMDevice* device = nullptr;
    IAudioClient* client = nullptr;
    WAVEFORMATEX* mixFmt = nullptr;
    bool ok = false;

    HRESULT hr = CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL,
                                  __uuidof(IMMDeviceEnumerator), reinterpret_cast<void**>(&enumerator));
    if (SUCCEEDED(hr) && enumerator != nullptr) {
        hr = enumerator->GetDefaultAudioEndpoint(eRender, eConsole, &device);
    }
    if (SUCCEEDED(hr) && device != nullptr) {
        hr = device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, reinterpret_cast<void**>(&client));
    }
    if (SUCCEEDED(hr) && client != nullptr) {
        hr = client->GetMixFormat(&mixFmt);
    }
    if (SUCCEEDED(hr) && mixFmt != nullptr && mixFmt->nSamplesPerSec >= 8000 && mixFmt->nChannels >= 1) {
        outSampleRate = static_cast<uint32_t>(mixFmt->nSamplesPerSec);
        outChannels = (mixFmt->nChannels == 1) ? 1 : 2;
        activeSampleRate_.store(outSampleRate, std::memory_order_relaxed);
        activeChannels_.store(outChannels, std::memory_order_relaxed);
        ok = true;
    } else {
        setError(juce::String::fromUTF8("Не вдалося відкрити аудіовихід Windows (WASAPI)."));
    }

    if (mixFmt != nullptr) CoTaskMemFree(mixFmt);
    safeRelease(client);
    safeRelease(device);
    safeRelease(enumerator);
    if (didInit) CoUninitialize();
    return ok;
#else
    juce::ignoreUnused(outSampleRate, outChannels);
    setError(juce::String::fromUTF8("Захоплення звуку ПК доступне на Windows (WASAPI Loopback)."));
    return false;
#endif
}

bool SystemAudioCapture::start(AudioCallback callback, uint32_t expectedSampleRate, int expectedChannels) {
    stop();
    setError({});

#if !defined(_WIN32)
    juce::ignoreUnused(callback, expectedSampleRate, expectedChannels);
    setError(juce::String::fromUTF8("Захоплення звуку ПК доступне на Windows (WASAPI Loopback)."));
    return false;
#else
    callback_ = std::move(callback);
    expectedSampleRate_ = expectedSampleRate;
    expectedChannels_ = (expectedChannels == 1) ? 1 : 2;
    running_.store(true, std::memory_order_release);
    startThread(juce::Thread::Priority::high);
    return true;
#endif
}

void SystemAudioCapture::stop() {
    running_.store(false, std::memory_order_release);
    signalThreadShouldExit();
    stopThread(1200);
    callback_ = nullptr;
}

void SystemAudioCapture::run() {
#if defined(_WIN32)
    const HRESULT comHr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    const bool didInit = SUCCEEDED(comHr);

    std::vector<float> outBuf(4096 * 2, 0.0f);

    while (!threadShouldExit() && running_.load(std::memory_order_acquire)) {
        IMMDeviceEnumerator* enumerator = nullptr;
        IMMDevice* device = nullptr;
        IAudioClient* client = nullptr;
        IAudioCaptureClient* capture = nullptr;
        WAVEFORMATEX* mixFmt = nullptr;

        HRESULT hr = CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL,
                                      __uuidof(IMMDeviceEnumerator), reinterpret_cast<void**>(&enumerator));
        if (SUCCEEDED(hr) && enumerator != nullptr)
            hr = enumerator->GetDefaultAudioEndpoint(eRender, eConsole, &device);
        if (SUCCEEDED(hr) && device != nullptr)
            hr = device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, reinterpret_cast<void**>(&client));
        if (SUCCEEDED(hr) && client != nullptr)
            hr = client->GetMixFormat(&mixFmt);

        bool isFloat = false;
        int bits = 0;
        int srcCh = 0;
        const bool fmtOk = SUCCEEDED(hr) && inspectWaveFormat(mixFmt, isFloat, bits, srcCh);
        if (!fmtOk) {
            setError(juce::String::fromUTF8("Непідтримуваний формат виходу Windows."));
            if (mixFmt != nullptr) CoTaskMemFree(mixFmt);
            safeRelease(client);
            safeRelease(device);
            safeRelease(enumerator);
            wait(400);
            continue;
        }

        const uint32_t devRate = static_cast<uint32_t>(mixFmt->nSamplesPerSec);
        const int outCh = expectedChannels_;
        activeSampleRate_.store(devRate, std::memory_order_relaxed);
        activeChannels_.store(outCh, std::memory_order_relaxed);

        // Request 40 ms shared loopback buffer (low latency, glitch-free)
        const REFERENCE_TIME hnsBufferDuration = 400000;
        hr = client->Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK,
                                hnsBufferDuration, 0, mixFmt, nullptr);
        if (SUCCEEDED(hr))
            hr = client->GetService(__uuidof(IAudioCaptureClient), reinterpret_cast<void**>(&capture));
        if (SUCCEEDED(hr))
            hr = client->Start();

        if (FAILED(hr) || capture == nullptr) {
            setError(juce::String::fromUTF8("Не вдалося запустити WASAPI Loopback."));
            if (mixFmt != nullptr) CoTaskMemFree(mixFmt);
            safeRelease(capture);
            safeRelease(client);
            safeRelease(device);
            safeRelease(enumerator);
            wait(400);
            continue;
        }

        setError({});
        const int bytesPerSample = bits / 8;
        const int frameStride = srcCh * bytesPerSample;

        while (!threadShouldExit() && running_.load(std::memory_order_acquire)) {
            UINT32 packetFrames = 0;
            hr = capture->GetNextPacketSize(&packetFrames);
            if (hr == AUDCLNT_E_DEVICE_INVALIDATED || FAILED(hr))
                break; // Default speaker changed — reopen cleanly

            if (packetFrames == 0) {
                wait(2);
                continue;
            }

            while (packetFrames > 0 && !threadShouldExit() && running_.load(std::memory_order_acquire)) {
                BYTE* data = nullptr;
                UINT32 framesAvailable = 0;
                DWORD flags = 0;

                hr = capture->GetBuffer(&data, &framesAvailable, &flags, nullptr, nullptr);
                if (FAILED(hr)) break;

                const bool silent = (flags & AUDCLNT_BUFFERFLAGS_SILENT) != 0 || data == nullptr;
                UINT32 offset = 0;
                while (offset < framesAvailable) {
                    const UINT32 chunk = (std::min)(framesAvailable - offset, static_cast<UINT32>(1024));
                    const size_t needed = static_cast<size_t>(chunk) * static_cast<size_t>(outCh);
                    if (outBuf.size() < needed) outBuf.resize(needed, 0.0f);

                    if (silent) {
                        std::memset(outBuf.data(), 0, needed * sizeof(float));
                    } else {
                        const uint8_t* frameBase = data + static_cast<size_t>(offset) * static_cast<size_t>(frameStride);
                        for (UINT32 f = 0; f < chunk; ++f) {
                            const uint8_t* fp = frameBase + static_cast<size_t>(f) * static_cast<size_t>(frameStride);
                            if (outCh == 1) {
                                float mono = 0.0f;
                                for (int c = 0; c < srcCh; ++c)
                                    mono += readSampleNormalized(fp + c * bytesPerSample, isFloat, bits);
                                outBuf[f] = mono / static_cast<float>((std::max)(1, srcCh));
                            } else {
                                float l = readSampleNormalized(fp, isFloat, bits);
                                float r = (srcCh >= 2) ? readSampleNormalized(fp + bytesPerSample, isFloat, bits) : l;
                                // Fold surround/center channels gently if output is 5.1/7.1
                                if (srcCh > 2) {
                                    const float cSample = readSampleNormalized(fp + 2 * bytesPerSample, isFloat, bits) * 0.5f;
                                    l += cSample;
                                    r += cSample;
                                    for (int c = 4; c < srcCh; c += 2) {
                                        l += readSampleNormalized(fp + c * bytesPerSample, isFloat, bits) * 0.35f;
                                        if (c + 1 < srcCh)
                                            r += readSampleNormalized(fp + (c + 1) * bytesPerSample, isFloat, bits) * 0.35f;
                                    }
                                    l = (std::max)(-1.0f, (std::min)(1.0f, l));
                                    r = (std::max)(-1.0f, (std::min)(1.0f, r));
                                }
                                outBuf[f * 2 + 0] = l;
                                outBuf[f * 2 + 1] = r;
                            }
                        }
                    }

                    if (callback_) {
                        callback_(outBuf.data(), static_cast<int>(chunk), outCh);
                    }
                    offset += chunk;
                }

                capture->ReleaseBuffer(framesAvailable);
                hr = capture->GetNextPacketSize(&packetFrames);
                if (FAILED(hr)) break;
            }
        }

        client->Stop();
        if (mixFmt != nullptr) CoTaskMemFree(mixFmt);
        safeRelease(capture);
        safeRelease(client);
        safeRelease(device);
        safeRelease(enumerator);

        if (!threadShouldExit() && running_.load(std::memory_order_acquire))
            wait(250);
    }

    if (didInit) CoUninitialize();
#endif
}

} // namespace lanbridge
