#pragma once
#include <juce_audio_processors/juce_audio_processors.h>
#include "Net/UdpAudioTransport.h"
#include <atomic>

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

    juce::AudioProcessorValueTreeState apvts;
    lanbridge::UdpAudioTransport transport;

    std::atomic<float> meterPeakL { 0.0f };
    std::atomic<float> meterPeakR { 0.0f };
    std::atomic<float> meterCorrelation { 1.0f };

private:
    juce::AudioProcessorValueTreeState::ParameterLayout createParams();
    std::vector<float> interleavedScratch_;
    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(LanBridgeAudioProcessor)
};
