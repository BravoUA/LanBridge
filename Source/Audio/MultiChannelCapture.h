#pragma once
#include <juce_audio_devices/juce_audio_devices.h>
#include <atomic>
#include <functional>
#include <mutex>
#include <vector>

namespace lanbridge {

// Direct multi-channel audio input capture (e.g. Behringer X AIR XR18 18-in USB interface)
// for the Standalone desktop app without requiring a DAW.
// Uses CoreAudio natively on macOS, ALSA/JACK on Linux, and ASIO on Windows
// (when built with -DENABLE_ASIO=ON -DASIO_SDK_DIR=...).
class MultiChannelCapture : private juce::AudioIODeviceCallback {
public:
    using AudioCallback = std::function<void(const float* interleaved, int numFrames, int numChannels)>;

    MultiChannelCapture();
    ~MultiChannelCapture() override;

    juce::AudioDeviceManager& getDeviceManager() noexcept { return deviceManager_; }

    // Ensures the device manager is initialized once (does not touch any active audio host device).
    void ensureInitialised();

    // Starts streaming up to desiredChannels active input channels from the selected device.
    // Returns false and sets getLastError() if no input device / channels are available.
    bool start(AudioCallback callback, int desiredChannels, uint32_t& outSampleRate, int& outActiveChannels);
    void stop();

    bool isRunning() const noexcept { return running_.load(std::memory_order_relaxed); }
    uint32_t getSampleRate() const noexcept { return sampleRate_.load(std::memory_order_relaxed); }
    int getChannels() const noexcept { return activeChannels_.load(std::memory_order_relaxed); }
    juce::String getDeviceName() const;
    juce::String getLastError() const;

    static bool hasAsioCompiled() noexcept {
#if defined(JUCE_ASIO) && JUCE_ASIO
        return true;
#else
        return false;
#endif
    }

private:
    void audioDeviceIOCallbackWithContext(const float* const* inputChannelData,
                                          int numInputChannels,
                                          float* const* outputChannelData,
                                          int numOutputChannels,
                                          int numSamples,
                                          const juce::AudioIODeviceCallbackContext& context) override;
    void audioDeviceAboutToStart(juce::AudioIODevice* device) override;
    void audioDeviceStopped() override;

    juce::AudioDeviceManager deviceManager_;
    bool initialised_ = false;
    AudioCallback callback_;
    int desiredChannels_ = 18;
    std::vector<float> scratch_;

    std::atomic<bool> running_ { false };
    std::atomic<uint32_t> sampleRate_ { 48000 };
    std::atomic<int> activeChannels_ { 0 };
    mutable std::mutex errorMutex_;
    juce::String lastError_;
};

} // namespace lanbridge
