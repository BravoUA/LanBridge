#pragma once
#include <juce_core/juce_core.h>
#include <atomic>
#include <cstdint>
#include <functional>

namespace lanbridge {

// Cross-platform system playback capture (WASAPI Loopback on Windows).
// Captures whatever audio is playing on the PC (browsers, players, games)
// without needing a virtual audio cable. Only active in Standalone TX mode.
class SystemAudioCapture : private juce::Thread {
public:
    using AudioCallback = std::function<void(const float* interleaved, int numFrames, int numChannels)>;

    SystemAudioCapture();
    ~SystemAudioCapture() override;

    static bool isSupported() noexcept;

    // Probes the current default render endpoint format (outputs 1 or 2 channels).
    // Returns true if a valid playback device was found.
    bool probeFormat(uint32_t& outSampleRate, int& outChannels);

    // Starts background loopback capture; callback is invoked on the capture thread.
    bool start(AudioCallback callback, uint32_t expectedSampleRate, int expectedChannels);
    void stop();

    bool isRunning() const noexcept { return running_.load(std::memory_order_relaxed); }
    uint32_t getSampleRate() const noexcept { return activeSampleRate_.load(std::memory_order_relaxed); }
    int getChannels() const noexcept { return activeChannels_.load(std::memory_order_relaxed); }
    juce::String getLastError() const;

private:
    void run() override;
    void setError(const juce::String& err);

    AudioCallback callback_;
    std::atomic<bool> running_ { false };
    std::atomic<uint32_t> activeSampleRate_ { 48000 };
    std::atomic<int> activeChannels_ { 2 };
    uint32_t expectedSampleRate_ = 48000;
    int expectedChannels_ = 2;

    mutable juce::CriticalSection errLock_;
    juce::String lastError_;
};

} // namespace lanbridge
