#include "PluginEditor.h"

LanBridgeAudioProcessorEditor::LanBridgeAudioProcessorEditor(LanBridgeAudioProcessor& p)
    : AudioProcessorEditor(&p), processor_(p) {
    setSize(580, 300);

    codecBox_.addItemList({ "PCM 24-bit", "PCM 16-bit", "FLAC", "Opus" }, 1);
    codecBox_.setSelectedId(1);
    addAndMakeVisible(codecBox_);

    gainSlider_.setSliderStyle(juce::Slider::LinearHorizontal);
    gainSlider_.setRange(-24.0, 12.0, 0.1);
    gainSlider_.setValue(0.0);
    gainSlider_.setTextValueSuffix(" dB");
    addAndMakeVisible(gainSlider_);

    addAndMakeVisible(muteButton_);
    startTimerHz(30);
}

void LanBridgeAudioProcessorEditor::timerCallback() {
    displayPeakL_ = juce::jmax(displayPeakL_ * 0.85f, processor_.meterPeakL.load());
    displayPeakR_ = juce::jmax(displayPeakR_ * 0.85f, processor_.meterPeakR.load());
    displayCorr_ = displayCorr_ * 0.8f + processor_.meterCorrelation.load() * 0.2f;
    repaint();
}

void LanBridgeAudioProcessorEditor::paint(juce::Graphics& g) {
    g.fillAll(juce::Colour(0xff0f1115));

    g.setColour(juce::Colour(0xffe6e9ef));
    g.setFont(juce::FontOptions(20.0f, juce::Font::bold));
    g.drawText("LanBridge", 24, 20, 240, 28, juce::Justification::left);

    g.setColour(juce::Colour(0xff9aa3b2));
    g.setFont(juce::FontOptions(12.0f));
    g.drawText("239.255.10.10:49160  ·  PCM24  ·  48000 Hz",
               24, 50, 400, 18, juce::Justification::left);

    auto drawMeter = [&](int y, float peak, const juce::String& label) {
        g.setColour(juce::Colour(0xff9aa3b2));
        g.drawText(label, 24, y, 20, 16, juce::Justification::left);
        g.setColour(juce::Colour(0xff1c2029));
        g.fillRoundedRectangle(48.0f, static_cast<float>(y + 3), 508.0f, 10.0f, 3.0f);
        const float w = juce::jlimit(0.0f, 1.0f, peak) * 508.0f;
        g.setColour(peak > 0.98f ? juce::Colour(0xffef4444) : juce::Colour(0xffe5a93b));
        g.fillRoundedRectangle(48.0f, static_cast<float>(y + 3), w, 10.0f, 3.0f);
    };
    drawMeter(104, displayPeakL_, "L");
    drawMeter(128, displayPeakR_, "R");

    // Phase correlation bar (-1 .. +1)
    g.setColour(juce::Colour(0xff1c2029));
    g.fillRoundedRectangle(48.0f, 158.0f, 508.0f, 6.0f, 2.0f);
    const float cx = 48.0f + ((displayCorr_ + 1.0f) * 0.5f) * 508.0f;
    g.setColour(displayCorr_ < 0.0f ? juce::Colour(0xffef4444) : juce::Colour(0xff22c55e));
    g.fillEllipse(cx - 4.0f, 157.0f, 8.0f, 8.0f);

    g.setColour(juce::Colour(0xff6c7587));
    g.drawText("Pkts: " + juce::String(processor_.transport.getPacketsTransferred())
             + "  ·  Lost: " + juce::String(processor_.transport.getDroppedPackets())
             + "  ·  Corr: " + juce::String(displayCorr_, 2),
               24, 254, 480, 20, juce::Justification::left);
}

void LanBridgeAudioProcessorEditor::resized() {
    codecBox_.setBounds(24, 198, 160, 30);
    gainSlider_.setBounds(200, 198, 250, 30);
    muteButton_.setBounds(468, 198, 88, 30);
}
