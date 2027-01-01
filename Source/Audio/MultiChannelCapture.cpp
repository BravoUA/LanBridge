#include "MultiChannelCapture.h"
#include "../Net/LanProtocol.h"
#include <algorithm>
#include <cstring>

namespace lanbridge {

MultiChannelCapture::MultiChannelCapture() = default;

MultiChannelCapture::~MultiChannelCapture() {
    stop();
}

void MultiChannelCapture::ensureInitialised() {
    if (initialised_) return;
    // Open up to 32 input channels and 0 output channels so we never fight the
    // Standalone window's output device or create feedback loops.
    const auto err = deviceManager_.initialiseWithDefaultDevices(static_cast<int>(kMaxChannels), 0);
    if (err.isNotEmpty()) {
        std::lock_guard<std::mutex> lock(errorMutex_);
        lastError_ = err;
    }
    initialised_ = true;
}

juce::String MultiChannelCapture::getDeviceName() const {
    if (auto* dev = deviceManager_.getCurrentAudioDevice())
        return dev->getName();
    return {};
}

juce::String MultiChannelCapture::getLastError() const {
    std::lock_guard<std::mutex> lock(errorMutex_);
    return lastError_;
}

bool MultiChannelCapture::start(AudioCallback callback, int desiredChannels,
                                uint32_t& outSampleRate, int& outActiveChannels) {
    stop();
    ensureInitialised();

    auto* dev = deviceManager_.getCurrentAudioDevice();
    if (dev == nullptr) {
        std::lock_guard<std::mutex> lock(errorMutex_);
        lastError_ = juce::String::fromUTF8("Аудіопристрій входу не обрано. Натисніть «Входи XR18...».");
        return false;
    }

    const int devInputs = dev->getInputChannelNames().size();
    if (devInputs <= 0) {
        std::lock_guard<std::mutex> lock(errorMutex_);
        lastError_ = juce::String::fromUTF8("Обраний пристрій не має вхідних каналів: ") + dev->getName();
        return false;
    }

    // Enable the first min(desiredChannels, devInputs) channels on the device if fewer are active
    const int targetCh = (std::max)(1, (std::min)(static_cast<int>(kMaxChannels), (std::min)(desiredChannels, devInputs)));
    auto setup = deviceManager_.getAudioDeviceSetup();
    int currentActiveCount = setup.inputChannels.countNumberOfSetBits();
    if (currentActiveCount < targetCh) {
        setup.useDefaultInputChannels = false;
        setup.inputChannels.clear();
        setup.inputChannels.setRange(0, targetCh, true);
        const auto err = deviceManager_.setAudioDeviceSetup(setup, true);
        if (err.isNotEmpty()) {
            std::lock_guard<std::mutex> lock(errorMutex_);
            lastError_ = err;
        }
        dev = deviceManager_.getCurrentAudioDevice();
        if (dev == nullptr) return false;
    }

    const double sr = dev->getCurrentSampleRate();
    outSampleRate = static_cast<uint32_t>((std::max)(8000.0, sr));
    outActiveChannels = (std::max)(1, (std::min)(targetCh, dev->getActiveInputChannels().countNumberOfSetBits()));

    desiredChannels_ = outActiveChannels;
    sampleRate_.store(outSampleRate, std::memory_order_relaxed);
    activeChannels_.store(outActiveChannels, std::memory_order_relaxed);
    scratch_.assign(static_cast<size_t>((std::max)(2048, dev->getCurrentBufferSizeSamples()) * outActiveChannels), 0.0f);

    {
        std::lock_guard<std::mutex> lock(errorMutex_);
        lastError_.clear();
    }

    callback_ = std::move(callback);
    running_.store(true, std::memory_order_release);
    deviceManager_.addAudioCallback(this);
    return true;
}

void MultiChannelCapture::stop() {
    running_.store(false, std::memory_order_release);
    if (initialised_)
        deviceManager_.removeAudioCallback(this);
    callback_ = nullptr;
    activeChannels_.store(0, std::memory_order_relaxed);
}

void MultiChannelCapture::audioDeviceAboutToStart(juce::AudioIODevice* device) {
    if (device == nullptr) return;
    const int buf = (std::max)(2048, device->getCurrentBufferSizeSamples());
    const int ch = (std::max)(1, desiredChannels_);
    if (scratch_.size() < static_cast<size_t>(buf * ch))
        scratch_.assign(static_cast<size_t>(buf * ch), 0.0f);
    sampleRate_.store(static_cast<uint32_t>((std::max)(8000.0, device->getCurrentSampleRate())), std::memory_order_relaxed);
}

void MultiChannelCapture::audioDeviceStopped() {}

void MultiChannelCapture::audioDeviceIOCallbackWithContext(
    const float* const* inputChannelData,
    int numInputChannels,
    float* const* outputChannelData,
    int numOutputChannels,
    int numSamples,
    const juce::AudioIODeviceCallbackContext&) {
    // Always silence any unused output buffers
    for (int ch = 0; ch < numOutputChannels; ++ch) {
        if (outputChannelData[ch] != nullptr)
            std::memset(outputChannelData[ch], 0, static_cast<size_t>(numSamples) * sizeof(float));
    }

    if (!running_.load(std::memory_order_acquire) || !callback_ || numSamples <= 0 || numInputChannels <= 0)
        return;

    const int chCount = (std::max)(1, (std::min)(desiredChannels_, static_cast<int>(kMaxChannels)));
    const size_t needed = static_cast<size_t>(numSamples * chCount);
    if (scratch_.size() < needed)
        return;

    for (int s = 0; s < numSamples; ++s) {
        for (int c = 0; c < chCount; ++c) {
            const float sample = (c < numInputChannels && inputChannelData[c] != nullptr)
                ? inputChannelData[c][s]
                : 0.0f;
            scratch_[static_cast<size_t>(s * chCount + c)] = sample;
        }
    }

    callback_(scratch_.data(), numSamples, chCount);
}

} // namespace lanbridge
