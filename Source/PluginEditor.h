#pragma once
#include <juce_audio_processors/juce_audio_processors.h>
#include "PluginProcessor.h"

class LanBridgeAudioProcessorEditor : public juce::AudioProcessorEditor,
                                          private juce::Timer {
public:
    explicit LanBridgeAudioProcessorEditor(LanBridgeAudioProcessor&);
    ~LanBridgeAudioProcessorEditor() override = default;

    void paint(juce::Graphics&) override;
    void resized() override;

private:
    void timerCallback() override;

    LanBridgeAudioProcessor& processor_;
    juce::ComboBox codecBox_;
    juce::Slider gainSlider_;
    juce::ToggleButton muteButton_ { "Mute" };
    float displayPeakL_ = 0.0f;
    float displayPeakR_ = 0.0f;
    float displayCorr_ = 1.0f;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(LanBridgeAudioProcessorEditor)
};
