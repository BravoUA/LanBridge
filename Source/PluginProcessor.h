#pragma once
#include <juce_audio_processors/juce_audio_processors.h>
#include "Net/UdpAudioTransport.h"
#include "Audio/SystemAudioCapture.h"
#include "Audio/MultiChannelCapture.h"
#include <array>
#include <atomic>
#include <mutex>
#include <vector>

struct LanBridgeMetrics {
    float bufferMs = 0.0f;
    float codecMs = 0.0f;
    float networkMs = 0.0f;
    float jitterMs = 0.0f;
    float totalMs = 0.0f;
    float wireKbps = 0.0f;
    float packetsPerSec = 0.0f;
    int bytesPerPacket = 0;
    int chunksPerFrame = 1;
    bool isChunkedV4 = false;
    bool mtuSafe = true;
    int activeChannels = 2;
    int requestedChannels = 2;
    bool opusRateWarning = false;
    bool asrcOff = false;
};

class LanBridgeAudioProcessor : public juce::AudioProcessor {
public:
    LanBridgeAudioProcessor();
    ~LanBridgeAudioProcessor() override;

    void prepareToPlay(double sampleRate, int samplesPerBlock) override;
    void releaseResources() override;
    bool isBusesLayoutSupported(const BusesLayout& layouts) const override;
    void processBlock(juce::AudioBuffer<float>&, juce::MidiBuffer&) override;

    juce::AudioProcessorEditor* createEditor() override;
    bool hasEditor() const override { return true; }

    const juce::String getName() const override { return "LanBridge"; }
    bool acceptsMidi() const override { return false; }
    bool producesMidi() const override { return false; }
    double getTailLengthSeconds() const override { return 0.0; }

    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram(int) override {}
    const juce::String getProgramName(int) override { return {}; }
    void changeProgramName(int, const juce::String&) override {}

    void getStateInformation(juce::MemoryBlock& destData) override;
    void setStateInformation(const void* data, int sizeInBytes) override;

    // Live UI actions (thread-safe)
    void applyNetworkSettings(const juce::String& host, int port,
                              const juce::String& streamName, const juce::String& psk);
    void applyPreset(int presetIndex, bool restartIfRunning = true);
    void startStream();
    void stopStream();
    bool isStreamRunning() const noexcept { return transport.isRunning(); }
    bool isStandaloneApp() const noexcept { return wrapperType == wrapperType_Standalone; }
    bool isSystemAudioSupported() const noexcept { return lanbridge::SystemAudioCapture::isSupported(); }
    bool isSystemAudioActive() const noexcept { return systemCaptureStreaming_.load(std::memory_order_relaxed); }
    juce::String getSystemAudioError() const { return systemCapture_.getLastError(); }
    bool isMultiCaptureActive() const noexcept { return multiCaptureStreaming_.load(std::memory_order_relaxed); }
    juce::String getMultiCaptureDeviceName() const { return multiCapture_.getDeviceName(); }
    juce::String getMultiCaptureError() const { return multiCapture_.getLastError(); }
    juce::AudioDeviceManager& getMultiCaptureManager() noexcept { multiCapture_.ensureInitialised(); return multiCapture_.getDeviceManager(); }
    static bool hasAsioCompiled() noexcept { return lanbridge::MultiChannelCapture::hasAsioCompiled(); }

    juce::String getTargetHost() const;
    int getTargetPort() const;
    juce::String getStreamName() const;
    juce::String getPskKey() const;
    double getCurrentSampleRate() const noexcept;
    int getHostChannels() const noexcept;
    int getSelectedBufferSamples() const;
    int getSelectedJitterPackets() const;
    int getSelectedChannels() const;
    int getSelectedTransportMode() const;
    float getEstimatedLatencyMs() const;
    LanBridgeMetrics getStreamMetrics() const;
    static juce::String getLocalIpSummary();

    juce::AudioProcessorValueTreeState apvts;
    lanbridge::UdpAudioTransport transport;

    std::atomic<float> meterPeakL { 0.0f };
    std::atomic<float> meterPeakR { 0.0f };
    std::atomic<float> meterCorrelation { 1.0f };

private:
    juce::AudioProcessorValueTreeState::ParameterLayout createParams();
    lanbridge::TransportConfig buildTransportConfig() const;
    float nextTestSample(int channel, int mode, double sampleRate) noexcept;

    mutable std::mutex settingsMutex_;
    juce::String targetHost_ { "239.255.10.10" };
    int targetPort_ = 49160;
    juce::String streamName_ { "Reaper Master" };
    juce::String pskKey_ { "" };

    std::atomic<double> currentSampleRate_ { 48000.0 };
    std::atomic<int> currentChannels_ { 2 };
    std::atomic<bool> wantRunning_ { true };
    std::atomic<bool> systemCaptureStreaming_ { false };
    std::atomic<bool> multiCaptureStreaming_ { false };
    lanbridge::SystemAudioCapture systemCapture_;
    lanbridge::MultiChannelCapture multiCapture_;
    std::vector<float> sysAudioScratch_;
    std::vector<float> multiScratch_;
    std::vector<float> interleavedScratch_;
    double testPhase_ = 0.0;
    std::array<double, 4> chordPhases_ { 0.0, 0.0, 0.0, 0.0 };
    double chordLfoPhase_ = 0.0;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(LanBridgeAudioProcessor)
};
