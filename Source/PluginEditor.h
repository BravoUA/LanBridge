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
    void applyNetworkFromUi();
    void setMode(bool isTx);
    void refreshDiscoveredStreams();
    void styleDarkEditor(juce::TextEditor& ed, const juce::String& placeholder);
    void styleDarkCombo(juce::ComboBox& box);
    void styleToggle(juce::ToggleButton& btn);

    LanBridgeAudioProcessor& processor_;

    // Header actions
    juce::TextButton txButton_ { "TX Sender" };
    juce::TextButton rxButton_ { "RX Receiver" };
    juce::TextButton startStopButton_ { "STOP" };

    // Network routing controls
    juce::TextEditor hostEditor_;
    juce::TextEditor portEditor_;
    juce::TextEditor nameEditor_;
    juce::TextEditor pskEditor_;
    juce::TextButton applyButton_ { "Apply" };
    juce::ComboBox discoveredBox_;

    // Audio & codec controls
    juce::ComboBox codecBox_;
    juce::ComboBox bufferBox_;
    juce::ComboBox jitterBox_;
    juce::Slider bitrateSlider_;
    juce::Slider gainSlider_;
    juce::ToggleButton muteButton_ { "Mute" };
    juce::ToggleButton fecButton_ { "FEC / PLC" };
    juce::ToggleButton asrcButton_ { "ASRC Drift" };
    juce::ToggleButton dscpButton_ { "DSCP QoS" };
    juce::ToggleButton discoveryButton_ { "LAN Discovery" };

    // APVTS attachments (declared AFTER controls so they destruct first)
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> codecAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> bufferAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> jitterAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> bitrateAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> gainAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> muteAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> fecAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> asrcAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> dscpAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> discoveryAttach_;

    // Meter & telemetry state
    float displayPeakL_ = 0.0f;
    float displayPeakR_ = 0.0f;
    float holdPeakL_ = 0.0f;
    float holdPeakR_ = 0.0f;
    int holdDecayL_ = 0;
    int holdDecayR_ = 0;
    float displayCorr_ = 1.0f;

    juce::String localIpText_;
    juce::String feedbackText_;
    int feedbackTimer_ = 0;
    int discoveryTick_ = 0;
    uint64_t prevBytes_ = 0;
    int64_t prevRateMs_ = 0;
    float liveKbps_ = 0.0f;
    std::vector<lanbridge::DiscoveredStream> lastStreams_;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(LanBridgeAudioProcessorEditor)
};
