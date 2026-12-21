#include "PluginEditor.h"
#include <cmath>

namespace {
const juce::Colour kBgCanvas   { 0xff0f1115 };
const juce::Colour kBgPanel    { 0xff171a21 };
const juce::Colour kBgRecess   { 0xff0d0f13 };
const juce::Colour kBorder     { 0xff262b36 };
const juce::Colour kTextMain   { 0xffe6e9ef };
const juce::Colour kTextMuted  { 0xff9aa3b2 };
const juce::Colour kTextDim    { 0xff6c7587 };
const juce::Colour kAccent     { 0xffe5a93b };
const juce::Colour kGreen      { 0xff22c55e };
const juce::Colour kRed        { 0xffef4444 };
}

LanBridgeAudioProcessorEditor::LanBridgeAudioProcessorEditor(LanBridgeAudioProcessor& p)
    : AudioProcessorEditor(&p), processor_(p) {
    setSize(720, 520);

    localIpText_ = LanBridgeAudioProcessor::getLocalIpSummary();
    prevRateMs_ = juce::Time::currentTimeMillis();

    // Header buttons
    addAndMakeVisible(txButton_);
    addAndMakeVisible(rxButton_);
    addAndMakeVisible(startStopButton_);

    txButton_.onClick = [this] { setMode(true); };
    rxButton_.onClick = [this] { setMode(false); };
    startStopButton_.onClick = [this] {
        if (processor_.isStreamRunning()) {
            processor_.stopStream();
            feedbackText_ = "Stream stopped";
        } else {
            applyNetworkFromUi();
            processor_.startStream();
            feedbackText_ = "Stream started";
        }
        feedbackTimer_ = 75;
    };

    // Network editors
    styleDarkEditor(hostEditor_, "239.255.10.10 or PC IP");
    hostEditor_.setText(processor_.getTargetHost(), false);
    addAndMakeVisible(hostEditor_);

    styleDarkEditor(portEditor_, "49160");
    portEditor_.setInputRestrictions(5, "0123456789");
    portEditor_.setText(juce::String(processor_.getTargetPort()), false);
    addAndMakeVisible(portEditor_);

    styleDarkEditor(nameEditor_, "Name (* = any RX)");
    nameEditor_.setText(processor_.getStreamName(), false);
    addAndMakeVisible(nameEditor_);

    styleDarkEditor(pskEditor_, "Optional PSK (any length)");
    pskEditor_.setPasswordCharacter(0x2022);
    pskEditor_.setText(processor_.getPskKey(), false);
    addAndMakeVisible(pskEditor_);

    applyButton_.setColour(juce::TextButton::buttonColourId, kAccent);
    applyButton_.setColour(juce::TextButton::textColourOffId, kBgCanvas);
    applyButton_.onClick = [this] { applyNetworkFromUi(); };
    addAndMakeVisible(applyButton_);

    styleDarkCombo(discoveredBox_);
    discoveredBox_.setTextWhenNothingSelected("No LAN streams detected yet...");
    discoveredBox_.onChange = [this] {
        const int idx = discoveredBox_.getSelectedItemIndex();
        if (idx >= 0 && idx < static_cast<int>(lastStreams_.size())) {
            const auto& s = lastStreams_[static_cast<size_t>(idx)];
            hostEditor_.setText(s.hostIp, juce::dontSendNotification);
            hostEditor_.setCaretPosition(0);
            portEditor_.setText(juce::String(s.port), juce::dontSendNotification);
            nameEditor_.setText(s.name, juce::dontSendNotification);
            hostEditor_.repaint();
            portEditor_.repaint();
            nameEditor_.repaint();

            if (auto* param = processor_.apvts.getParameter("mode")) {
                param->beginChangeGesture();
                param->setValueNotifyingHost(1.0f); // Switch to RX Receiver without double-restarting transport
                param->endChangeGesture();
            }
            applyNetworkFromUi();
        }
    };
    addAndMakeVisible(discoveredBox_);

    // Audio & Codec controls
    styleDarkCombo(codecBox_);
    codecBox_.addItemList({ "PCM 24-bit", "PCM 16-bit", "FLAC (Lossless)", "Opus Low-Delay" }, 1);
    codecBox_.onChange = [this] {
        if (processor_.isStreamRunning()) processor_.startStream();
    };
    addAndMakeVisible(codecBox_);

    styleDarkCombo(bufferBox_);
    bufferBox_.addItemList({ "32 smp", "64 smp", "128 smp", "256 smp", "512 smp" }, 1);
    bufferBox_.onChange = [this] {
        if (processor_.isStreamRunning()) processor_.startStream();
    };
    addAndMakeVisible(bufferBox_);

    styleDarkCombo(jitterBox_);
    jitterBox_.addItemList({ "0 pkts", "1 pkt", "2 pkts", "3 pkts", "4 pkts", "6 pkts" }, 1);
    jitterBox_.onChange = [this] {
        if (processor_.isStreamRunning()) processor_.startStream();
    };
    addAndMakeVisible(jitterBox_);

    bitrateSlider_.setSliderStyle(juce::Slider::LinearHorizontal);
    bitrateSlider_.setTextBoxStyle(juce::Slider::TextBoxRight, false, 72, 22);
    bitrateSlider_.setTextValueSuffix(" kbps");
    bitrateSlider_.setColour(juce::Slider::trackColourId, kAccent);
    bitrateSlider_.setColour(juce::Slider::thumbColourId, kAccent);
    bitrateSlider_.setColour(juce::Slider::backgroundColourId, kBorder);
    bitrateSlider_.setColour(juce::Slider::textBoxTextColourId, kTextMain);
    bitrateSlider_.setColour(juce::Slider::textBoxOutlineColourId, kBorder);
    bitrateSlider_.onDragEnd = [this] {
        if (processor_.isStreamRunning()) processor_.startStream();
    };
    addAndMakeVisible(bitrateSlider_);

    gainSlider_.setSliderStyle(juce::Slider::LinearHorizontal);
    gainSlider_.setTextBoxStyle(juce::Slider::TextBoxRight, false, 72, 22);
    gainSlider_.setTextValueSuffix(" dB");
    gainSlider_.setColour(juce::Slider::trackColourId, kAccent);
    gainSlider_.setColour(juce::Slider::thumbColourId, kAccent);
    gainSlider_.setColour(juce::Slider::backgroundColourId, kBorder);
    gainSlider_.setColour(juce::Slider::textBoxTextColourId, kTextMain);
    gainSlider_.setColour(juce::Slider::textBoxOutlineColourId, kBorder);
    addAndMakeVisible(gainSlider_);

    styleToggle(muteButton_);
    styleToggle(fecButton_);
    styleToggle(asrcButton_);
    styleToggle(dscpButton_);
    styleToggle(discoveryButton_);

    fecButton_.onClick = [this] { if (processor_.isStreamRunning()) processor_.startStream(); };
    asrcButton_.onClick = [this] { if (processor_.isStreamRunning()) processor_.startStream(); };
    dscpButton_.onClick = [this] { if (processor_.isStreamRunning()) processor_.startStream(); };
    discoveryButton_.onClick = [this] { if (processor_.isStreamRunning()) processor_.startStream(); };

    addAndMakeVisible(muteButton_);
    addAndMakeVisible(fecButton_);
    addAndMakeVisible(asrcButton_);
    addAndMakeVisible(dscpButton_);
    addAndMakeVisible(discoveryButton_);

    // Wire APVTS attachments so EVERY control drives real DSP parameters
    codecAttach_     = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(processor_.apvts, "codec", codecBox_);
    bufferAttach_    = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(processor_.apvts, "buffer", bufferBox_);
    jitterAttach_    = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(processor_.apvts, "jitter", jitterBox_);
    bitrateAttach_   = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(processor_.apvts, "bitrate", bitrateSlider_);
    gainAttach_      = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(processor_.apvts, "gain", gainSlider_);
    muteAttach_      = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "mute", muteButton_);
    fecAttach_       = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "fec", fecButton_);
    asrcAttach_      = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "asrc", asrcButton_);
    dscpAttach_      = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "dscp", dscpButton_);
    discoveryAttach_ = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "discovery", discoveryButton_);

    startTimerHz(30);
}

void LanBridgeAudioProcessorEditor::styleDarkEditor(juce::TextEditor& ed, const juce::String& placeholder) {
    ed.setColour(juce::TextEditor::backgroundColourId, kBgRecess);
    ed.setColour(juce::TextEditor::textColourId, kTextMain);
    ed.setColour(juce::TextEditor::outlineColourId, kBorder);
    ed.setColour(juce::TextEditor::focusedOutlineColourId, kAccent);
    ed.setTextToShowWhenEmpty(placeholder, kTextDim);
    ed.setFont(juce::FontOptions(13.0f));
}

void LanBridgeAudioProcessorEditor::styleDarkCombo(juce::ComboBox& box) {
    box.setColour(juce::ComboBox::backgroundColourId, kBgRecess);
    box.setColour(juce::ComboBox::textColourId, kTextMain);
    box.setColour(juce::ComboBox::outlineColourId, kBorder);
    box.setColour(juce::ComboBox::arrowColourId, kTextMuted);
}

void LanBridgeAudioProcessorEditor::styleToggle(juce::ToggleButton& btn) {
    btn.setColour(juce::ToggleButton::textColourId, kTextMain);
    btn.setColour(juce::ToggleButton::tickColourId, kAccent);
    btn.setColour(juce::ToggleButton::tickDisabledColourId, kTextDim);
}

void LanBridgeAudioProcessorEditor::setMode(bool isTx) {
    if (auto* param = processor_.apvts.getParameter("mode")) {
        param->beginChangeGesture();
        param->setValueNotifyingHost(isTx ? 0.0f : 1.0f);
        param->endChangeGesture();
    }
    processor_.applyNetworkSettings(
        hostEditor_.getText(),
        portEditor_.getText().getIntValue(),
        nameEditor_.getText(),
        pskEditor_.getText()
    );
    feedbackText_ = isTx ? "Switched to TX Sender" : "Switched to RX Receiver";
    feedbackTimer_ = 75;
    repaint();
}

void LanBridgeAudioProcessorEditor::applyNetworkFromUi() {
    const int port = juce::jlimit(1024, 65535, portEditor_.getText().getIntValue() > 0
                                               ? portEditor_.getText().getIntValue()
                                               : 49160);
    portEditor_.setText(juce::String(port), false);

    processor_.applyNetworkSettings(
        hostEditor_.getText(),
        port,
        nameEditor_.getText(),
        pskEditor_.getText()
    );
    const uint32_t sid = processor_.transport.getActiveStreamId();
    const juce::String idTag = sid == 0
        ? "ANY *"
        : "#" + juce::String::toHexString(static_cast<juce::int64>(sid)).paddedLeft('0', 8).toUpperCase();
    const juce::String encTag = processor_.transport.isEncryptionEnabled() ? " ENC" : " OPEN";
    feedbackText_ = "Applied: " + processor_.transport.getActiveHost() + ":"
        + juce::String(processor_.transport.getActivePort()) + " [" + idTag + encTag + "]";
    feedbackTimer_ = 90;
    repaint();
}

void LanBridgeAudioProcessorEditor::refreshDiscoveredStreams() {
    auto streams = processor_.transport.getDiscoveredStreams();
    const int prevIdx = discoveredBox_.getSelectedItemIndex();
    juce::String prevKey;
    if (prevIdx >= 0 && prevIdx < static_cast<int>(lastStreams_.size())) {
        const auto& prev = lastStreams_[static_cast<size_t>(prevIdx)];
        prevKey = prev.senderIp + "|" + prev.hostIp + "|" + juce::String(prev.port) + "|" + prev.name;
    }

    lastStreams_ = streams;
    discoveredBox_.clear(juce::dontSendNotification);
    int matchedId = 0;
    for (int i = 0; i < static_cast<int>(streams.size()); ++i) {
        const auto& s = streams[static_cast<size_t>(i)];
        const juce::String label = (s.senderIp.isNotEmpty() && s.senderIp != s.hostIp)
            ? (s.name + " (" + s.senderIp + " -> " + s.hostIp + ":" + juce::String(s.port) + ")")
            : (s.name + " (" + s.hostIp + ":" + juce::String(s.port) + ")");
        discoveredBox_.addItem(label, i + 1);
        const juce::String key = s.senderIp + "|" + s.hostIp + "|" + juce::String(s.port) + "|" + s.name;
        if (prevKey.isNotEmpty() && key == prevKey)
            matchedId = i + 1;
    }
    if (matchedId > 0)
        discoveredBox_.setSelectedId(matchedId, juce::dontSendNotification);
}

void LanBridgeAudioProcessorEditor::timerCallback() {
    const float rawL = processor_.meterPeakL.load(std::memory_order_relaxed);
    const float rawR = processor_.meterPeakR.load(std::memory_order_relaxed);
    displayPeakL_ = juce::jmax(displayPeakL_ * 0.84f, rawL);
    displayPeakR_ = juce::jmax(displayPeakR_ * 0.84f, rawR);
    displayCorr_ = displayCorr_ * 0.82f + processor_.meterCorrelation.load(std::memory_order_relaxed) * 0.18f;

    if (rawL >= holdPeakL_) { holdPeakL_ = rawL; holdDecayL_ = 30; }
    else if (holdDecayL_ > 0) --holdDecayL_;
    else holdPeakL_ *= 0.92f;

    if (rawR >= holdPeakR_) { holdPeakR_ = rawR; holdDecayR_ = 30; }
    else if (holdDecayR_ > 0) --holdDecayR_;
    else holdPeakR_ *= 0.92f;

    // Button visual state sync
    const bool isTx = processor_.apvts.getRawParameterValue("mode")->load() < 0.5f;
    txButton_.setColour(juce::TextButton::buttonColourId, isTx ? kAccent : kBgRecess);
    txButton_.setColour(juce::TextButton::textColourOffId, isTx ? kBgCanvas : kTextMuted);
    rxButton_.setColour(juce::TextButton::buttonColourId, !isTx ? kAccent : kBgRecess);
    rxButton_.setColour(juce::TextButton::textColourOffId, !isTx ? kBgCanvas : kTextMuted);

    const bool running = processor_.isStreamRunning();
    startStopButton_.setButtonText(running ? "STOP" : "START");
    startStopButton_.setColour(juce::TextButton::buttonColourId, running ? juce::Colour(0xff3a1d20) : juce::Colour(0xff183524));
    startStopButton_.setColour(juce::TextButton::textColourOffId, running ? juce::Colour(0xfffca5a5) : kGreen);

    // Live bitrate calculation every ~500 ms
    const int64_t now = juce::Time::currentTimeMillis();
    const uint64_t curBytes = processor_.transport.getBytesTransferred();
    if (now - prevRateMs_ >= 500) {
        const double dtSec = static_cast<double>(now - prevRateMs_) / 1000.0;
        const double deltaBytes = curBytes >= prevBytes_ ? static_cast<double>(curBytes - prevBytes_) : 0.0;
        liveKbps_ = static_cast<float>((deltaBytes * 8.0 / 1000.0) / (std::max)(0.1, dtSec));
        prevBytes_ = curBytes;
        prevRateMs_ = now;
    }

    if (++discoveryTick_ >= 60) {
        discoveryTick_ = 0;
        refreshDiscoveredStreams();
    }

    if (feedbackTimer_ > 0) --feedbackTimer_;

    repaint();
}

void LanBridgeAudioProcessorEditor::paint(juce::Graphics& g) {
    g.fillAll(kBgCanvas);

    // Top Header Bar
    g.setColour(kBgPanel);
    g.fillRect(0, 0, getWidth(), 56);
    g.setColour(kBorder);
    g.drawHorizontalLine(56, 0.0f, static_cast<float>(getWidth()));

    g.setColour(kTextMain);
    g.setFont(juce::FontOptions(20.0f, juce::Font::bold));
    g.drawText("LanBridge", 20, 10, 140, 24, juce::Justification::left);

    const bool running = processor_.isStreamRunning();
    const bool isTx = processor_.apvts.getRawParameterValue("mode")->load() < 0.5f;
    const uint32_t activeId = processor_.transport.getActiveStreamId();
    const juce::String idBadge = activeId == 0
        ? "ANY *"
        : processor_.getStreamName() + " #"
            + juce::String::toHexString(static_cast<juce::int64>(activeId)).paddedLeft('0', 8).toUpperCase();
    g.setColour(running ? (isTx ? kAccent : kGreen) : kRed);
    g.setFont(juce::FontOptions(11.0f, juce::Font::bold));
    const juce::String encBadge = processor_.transport.isEncryptionEnabled() ? " ENC" : " OPEN";
    const juce::String statusText = running
        ? (isTx ? "TX [" : "RX [") + idBadge + encBadge + (isTx ? "] -> " : "] <- ")
            + processor_.transport.getActiveHost() + ":" + juce::String(processor_.transport.getActivePort())
        : "STOPPED";
    g.drawText(statusText, 20, 33, 392, 16, juce::Justification::left);

    // Card 1: Network & Routing
    g.setColour(kBgPanel);
    g.fillRoundedRectangle(20.0f, 70.0f, 680.0f, 152.0f, 10.0f);
    g.setColour(kBorder);
    g.drawRoundedRectangle(20.0f, 70.0f, 680.0f, 152.0f, 10.0f, 1.0f);

    g.setColour(kTextMain);
    g.setFont(juce::FontOptions(13.0f, juce::Font::bold));
    g.drawText("Network Routing", 36, 80, 180, 20, juce::Justification::left);

    g.setColour(kTextMuted);
    g.setFont(juce::FontOptions(11.0f));
    g.drawText("This PC LAN IP: " + localIpText_, 320, 80, 364, 20, juce::Justification::right);

    g.setColour(kTextDim);
    g.drawText("Destination / Multicast IP", 36, 104, 186, 14, juce::Justification::left);
    g.drawText("UDP Port", 230, 104, 76, 14, juce::Justification::left);
    g.drawText("Stream Name / Filter (*=any)", 314, 104, 168, 14, juce::Justification::left);
    g.drawText("PSK Key (optional)", 490, 104, 124, 14, juce::Justification::left);
    g.drawText("Auto-Discovered LAN Streams", 36, 158, 260, 14, juce::Justification::left);

    if (feedbackTimer_ > 0 && feedbackText_.isNotEmpty()) {
        g.setColour(kGreen);
        g.setFont(juce::FontOptions(11.0f, juce::Font::bold));
        g.drawText(feedbackText_, 360, 158, 324, 16, juce::Justification::right);
    }

    // Card 2: Audio & Codec
    g.setColour(kBgPanel);
    g.fillRoundedRectangle(20.0f, 236.0f, 680.0f, 138.0f, 10.0f);
    g.setColour(kBorder);
    g.drawRoundedRectangle(20.0f, 236.0f, 680.0f, 138.0f, 10.0f, 1.0f);

    g.setColour(kTextMain);
    g.setFont(juce::FontOptions(13.0f, juce::Font::bold));
    g.drawText("Codec & Audio Engine", 36, 246, 220, 20, juce::Justification::left);

    g.setColour(kTextDim);
    g.setFont(juce::FontOptions(11.0f));
    g.drawText("Codec", 36, 270, 140, 14, juce::Justification::left);
    g.drawText("Buffer / Packet", 204, 270, 110, 14, juce::Justification::left);
    g.drawText("Jitter Buffer", 322, 270, 100, 14, juce::Justification::left);
    g.drawText("Opus Bitrate", 434, 270, 100, 14, juce::Justification::left);
    g.drawText("Trim Gain", 36, 320, 80, 14, juce::Justification::left);

    // Card 3: Live Meters & Telemetry
    g.setColour(kBgPanel);
    g.fillRoundedRectangle(20.0f, 388.0f, 680.0f, 116.0f, 10.0f);
    g.setColour(kBorder);
    g.drawRoundedRectangle(20.0f, 388.0f, 680.0f, 116.0f, 10.0f, 1.0f);

    auto drawMeter = [&](int y, float peak, float hold, const juce::String& label) {
        const float x = 58.0f;
        const float mw = 560.0f;
        g.setColour(kTextMuted);
        g.setFont(juce::FontOptions(11.0f, juce::Font::bold));
        g.drawText(label, 36, y - 2, 18, 16, juce::Justification::left);

        g.setColour(kBgRecess);
        g.fillRoundedRectangle(x, static_cast<float>(y), mw, 11.0f, 3.0f);

        const float db = peak > 0.0001f ? juce::jlimit(-60.0f, 6.0f, 20.0f * std::log10(peak)) : -60.0f;
        const float norm = juce::jlimit(0.0f, 1.0f, (db + 60.0f) / 60.0f);
        const int segs = 48;
        const float segW = mw / static_cast<float>(segs);
        const int activeSegs = static_cast<int>(std::round(norm * static_cast<float>(segs)));

        for (int i = 0; i < activeSegs; ++i) {
            const float ratio = static_cast<float>(i) / static_cast<float>(segs);
            g.setColour(ratio > 0.92f ? kRed : (ratio > 0.78f ? kAccent : kGreen));
            g.fillRect(x + i * segW + 1.0f, static_cast<float>(y) + 1.0f, segW - 2.0f, 9.0f);
        }

        if (hold > 0.001f) {
            const float hDb = juce::jlimit(-60.0f, 6.0f, 20.0f * std::log10(hold));
            const float hNorm = juce::jlimit(0.0f, 1.0f, (hDb + 60.0f) / 60.0f);
            g.setColour(hDb > -1.0f ? kRed : kTextMain);
            g.fillRect(x + hNorm * mw - 1.0f, static_cast<float>(y), 2.0f, 11.0f);
        }

        g.setColour(peak >= 0.99f ? kRed : kTextMain);
        g.setFont(juce::FontOptions(11.0f));
        g.drawText(db <= -59.0f ? "-inf dB" : juce::String(db, 1) + " dB",
                   624, y - 2, 62, 16, juce::Justification::right);
    };

    drawMeter(404, displayPeakL_, holdPeakL_, "L");
    drawMeter(424, displayPeakR_, holdPeakR_, "R");

    // Phase Correlation bar
    g.setColour(kTextMuted);
    g.setFont(juce::FontOptions(10.5f));
    g.drawText("Phase", 36, 444, 38, 12, juce::Justification::left);
    g.setColour(kBgRecess);
    g.fillRoundedRectangle(76.0f, 447.0f, 542.0f, 6.0f, 2.0f);
    g.setColour(kBorder);
    g.fillRect(76.0f + 271.0f, 445.0f, 1.0f, 10.0f);
    const float cx = 76.0f + ((juce::jlimit(-1.0f, 1.0f, displayCorr_) + 1.0f) * 0.5f) * 542.0f;
    g.setColour(displayCorr_ < 0.0f ? kRed : kGreen);
    g.fillRect(cx - 3.0f, 445.0f, 6.0f, 10.0f);
    g.setColour(kTextMain);
    g.drawText(juce::String(displayCorr_, 2), 624, 443, 62, 14, juce::Justification::right);

    // Bottom live telemetry strip
    const int fifoPct = static_cast<int>(
        (static_cast<float>(processor_.transport.getFifoReadySamples())
         / static_cast<float>(processor_.transport.getFifoCapacitySamples())) * 100.0f);
    const juce::String telemetry =
        "Pkts: " + juce::String(processor_.transport.getPacketsTransferred())
        + " | " + juce::String(liveKbps_, 0) + " kbps"
        + " | Lost: " + juce::String(processor_.transport.getDroppedPackets())
        + " | Ign: " + juce::String(processor_.transport.getIgnoredPackets())
        + " | KeyErr: " + juce::String(processor_.transport.getAuthFailedPackets())
        + " | FIFO: " + juce::String(fifoPct) + "%"
        + " | " + juce::String(processor_.getEstimatedLatencyMs(), 1) + " ms"
        + " | " + juce::String(processor_.getCurrentSampleRate() / 1000.0, 1) + " kHz";

    g.setColour(kTextMuted);
    g.setFont(juce::FontOptions(11.0f));
    g.drawText(telemetry, 36, 474, 650, 18, juce::Justification::left);
}

void LanBridgeAudioProcessorEditor::resized() {
    // Header buttons
    txButton_.setBounds(418, 13, 94, 30);
    rxButton_.setBounds(518, 13, 94, 30);
    startStopButton_.setBounds(620, 13, 80, 30);

    // Network row
    hostEditor_.setBounds(36, 121, 186, 28);
    portEditor_.setBounds(230, 121, 76, 28);
    nameEditor_.setBounds(314, 121, 168, 28);
    pskEditor_.setBounds(490, 121, 124, 28);
    applyButton_.setBounds(622, 121, 62, 28);
    discoveredBox_.setBounds(36, 176, 648, 28);

    // Codec row
    codecBox_.setBounds(36, 287, 160, 26);
    bufferBox_.setBounds(204, 287, 110, 26);
    jitterBox_.setBounds(322, 287, 102, 26);
    bitrateSlider_.setBounds(434, 287, 250, 26);

    // Gain + toggles row
    gainSlider_.setBounds(36, 336, 212, 24);
    muteButton_.setBounds(256, 336, 62, 24);
    fecButton_.setBounds(322, 336, 84, 24);
    asrcButton_.setBounds(410, 336, 90, 24);
    dscpButton_.setBounds(504, 336, 86, 24);
    discoveryButton_.setBounds(594, 336, 98, 24);
}
