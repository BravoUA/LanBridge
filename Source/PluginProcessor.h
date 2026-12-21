#pragma once
#include <juce_audio_processors/juce_audio_processors.h>
#include "Net/UdpAudioTransport.h"
#include <atomic>
#include <mutex>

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
    void startStream();
    void stopStream();
    bool isStreamRunning() const noexcept { return transport.isRunning(); }

    juce::String getTargetHost() const;
    int getTargetPort() const;
    juce::String getStreamName() const;
    juce::String getPskKey() const;
    double getCurrentSampleRate() const noexcept { return currentSampleRate_.load(std::memory_order_relaxed); }
    int getSelectedBufferSamples() const;
    int getSelectedJitterPackets() const;
    float getEstimatedLatencyMs() const;
    static juce::String getLocalIpSummary();

    juce::AudioProcessorValueTreeState apvts;
    lanbridge::UdpAudioTransport transport;

    std::atomic<float> meterPeakL { 0.0f };
    std::atomic<float> meterPeakR { 0.0f };
    std::atomic<float> meterCorrelation { 1.0f };

private:
    juce::AudioProcessorValueTreeState::ParameterLayout createParams();
    lanbridge::TransportConfig buildTransportConfig() const;

    mutable std::mutex settingsMutex_;
    juce::String targetHost_ { "239.255.10.10" };
    int targetPort_ = 49160;
    juce::String streamName_ { "Reaper Master" };
    juce::String pskKey_ { "" };

    std::atomic<double> currentSampleRate_ { 48000.0 };
    std::atomic<int> currentChannels_ { 2 };
    std::atomic<bool> wantRunning_ { true };
    std::vector<float> interleavedScratch_;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(LanBridgeAudioProcessor)
};
