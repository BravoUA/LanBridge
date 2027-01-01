#include "PluginEditor.h"
#include "Assets/LanBridgeLogo.h"
#include <juce_audio_utils/juce_audio_utils.h>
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
const juce::Colour kBlue       { 0xff60a5fa };
const juce::Colour kSlate      { 0xff94a3b8 };
const juce::Colour kGreen      { 0xff22c55e };
const juce::Colour kRed        { 0xffef4444 };
}

juce::String LanBridgeAudioProcessorEditor::tr(const char* utf8Text) {
    return juce::String::fromUTF8(utf8Text);
}

LanBridgeAudioProcessorEditor::LanBridgeAudioProcessorEditor(LanBridgeAudioProcessor& p)
    : AudioProcessorEditor(&p), processor_(p) {
    setSize(860, 700);

    localIpText_ = LanBridgeAudioProcessor::getLocalIpSummary();
    prevRateMs_ = juce::Time::currentTimeMillis();
    logoImage_ = juce::ImageCache::getFromMemory(
        lanbridge::assets::kLogoPng,
        static_cast<int>(lanbridge::assets::kLogoPngSize)
    );

    // Header buttons
    txButton_.setButtonText(tr("TX Передавач"));
    rxButton_.setButtonText(tr("RX Приймач"));
    startStopButton_.setButtonText(tr("СТОП"));
    addAndMakeVisible(txButton_);
    addAndMakeVisible(rxButton_);
    addAndMakeVisible(startStopButton_);

    txButton_.onClick = [this] { setMode(true); };
    rxButton_.onClick = [this] { setMode(false); };
    startStopButton_.onClick = [this] {
        if (processor_.isStreamRunning()) {
            processor_.stopStream();
            feedbackText_ = tr("Потік зупинено");
        } else {
            applyNetworkFromUi();
            processor_.startStream();
            feedbackText_ = tr("Потік запущено");
        }
        feedbackTimer_ = 75;
    };

    // Scenario preset buttons
    const char* presetLabels[4] = {
        "Кабель 1 Gbps (PCM24)",
        "Wi-Fi Економ (ADPCM)",
        "Wi-Fi 48к (Opus 128)",
        "XR18 18 кан. (MixToPC)"
    };
    for (size_t i = 0; i < presetButtons_.size(); ++i) {
        presetButtons_[i].setButtonText(tr(presetLabels[i]));
        presetButtons_[i].onClick = [this, i] { handlePresetClick(static_cast<int>(i)); };
        addAndMakeVisible(presetButtons_[i]);
    }

    // Transport selector buttons
    const char* transportLabels[3] = { "Multicast", "Unicast", "RTP / AES67" };
    for (size_t i = 0; i < transportButtons_.size(); ++i) {
        transportButtons_[i].setButtonText(tr(transportLabels[i]));
        transportButtons_[i].onClick = [this, i] { setTransportMode(static_cast<int>(i)); };
        addAndMakeVisible(transportButtons_[i]);
    }

    // Network editors
    styleDarkEditor(hostEditor_, tr("239.255.10.10 або IP ПК"));
    hostEditor_.setText(processor_.getTargetHost(), juce::dontSendNotification);
    addAndMakeVisible(hostEditor_);

    styleDarkEditor(portEditor_, "49160");
    portEditor_.setInputRestrictions(5, "0123456789");
    portEditor_.setText(juce::String(processor_.getTargetPort()), juce::dontSendNotification);
    addAndMakeVisible(portEditor_);

    styleDarkEditor(nameEditor_, tr("Імʼя (* = будь-який RX)"));
    nameEditor_.setText(processor_.getStreamName(), juce::dontSendNotification);
    addAndMakeVisible(nameEditor_);

    styleDarkEditor(pskEditor_, tr("Ключ PSK (необовʼязково)"));
    pskEditor_.setPasswordCharacter(0x2022);
    pskEditor_.setText(processor_.getPskKey(), juce::dontSendNotification);
    addAndMakeVisible(pskEditor_);

    applyButton_.setButtonText(tr("Застосувати"));
    applyButton_.setColour(juce::TextButton::buttonColourId, kAccent);
    applyButton_.setColour(juce::TextButton::textColourOffId, kBgCanvas);
    applyButton_.onClick = [this] { applyNetworkFromUi(); };
    addAndMakeVisible(applyButton_);

    styleDarkCombo(discoveredBox_);
    discoveredBox_.setTextWhenNothingSelected(tr("Поки що не знайдено жодного потоку в LAN..."));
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

            const bool isMulti = s.hostIp.startsWith("224.") || s.hostIp.startsWith("239.");
            if (auto* tParam = dynamic_cast<juce::RangedAudioParameter*>(processor_.apvts.getParameter("transport"))) {
                tParam->beginChangeGesture();
                tParam->setValueNotifyingHost(tParam->convertTo0to1(isMulti ? 0.0f : 1.0f));
                tParam->endChangeGesture();
            }
            if (auto* param = processor_.apvts.getParameter("mode")) {
                param->beginChangeGesture();
                param->setValueNotifyingHost(1.0f); // RX without double restart
                param->endChangeGesture();
            }
            applyNetworkFromUi();
        }
    };
    addAndMakeVisible(discoveredBox_);

    // Audio & Codec controls
    styleDarkCombo(codecBox_);
    codecBox_.addItemList({
        tr("PCM 24-біт"),
        tr("PCM 16-біт"),
        tr("FLAC (-> PCM24)"),
        tr("Opus Low-Delay"),
        tr("ADPCM 4:1 (Wi-Fi)"),
        tr("µ-law 8-біт (швидк.)")
    }, 1);
    codecBox_.onChange = [this] {
        if (uiReady_ && processor_.isStreamRunning()) processor_.startStream();
    };
    addAndMakeVisible(codecBox_);

    styleDarkCombo(bufferBox_);
    bufferBox_.addItemList({
        tr("32 семпл."),
        tr("64 семпл."),
        tr("128 семпл."),
        tr("256 семпл."),
        tr("512 семпл."),
        tr("1024 семпл.")
    }, 1);
    bufferBox_.onChange = [this] {
        if (uiReady_ && processor_.isStreamRunning()) processor_.startStream();
    };
    addAndMakeVisible(bufferBox_);

    styleDarkCombo(jitterBox_);
    jitterBox_.addItemList({
        tr("0 пак."),
        tr("1 пак."),
        tr("2 пак."),
        tr("3 пак."),
        tr("4 пак."),
        tr("6 пак."),
        tr("8 пак."),
        tr("12 пак.")
    }, 1);
    jitterBox_.onChange = [this] {
        if (uiReady_ && processor_.isStreamRunning()) processor_.startStream();
    };
    addAndMakeVisible(jitterBox_);

    styleDarkCombo(channelsBox_);
    channelsBox_.addItemList({
        tr("1 кан."),
        tr("2 кан."),
        tr("4 кан."),
        tr("8 кан."),
        tr("18 кан. (XR18)"),
        tr("24 кан."),
        tr("32 кан.")
    }, 1);
    channelsBox_.onChange = [this] {
        if (uiReady_ && processor_.isStreamRunning()) processor_.startStream();
    };
    addAndMakeVisible(channelsBox_);

    styleDarkCombo(testSignalBox_);
    testSignalBox_.addItemList({
        tr("Вимкнено (робочий звук)"),
        tr("Тон 1 кГц (-12 dB)"),
        tr("Студійний акорд Cmaj7")
    }, 1);
    addAndMakeVisible(testSignalBox_);

    styleSlider(bitrateSlider_, tr(" кбіт/с"), 82);
    bitrateSlider_.onDragEnd = [this] {
        if (uiReady_ && processor_.isStreamRunning()) processor_.startStream();
    };
    addAndMakeVisible(bitrateSlider_);

    styleSlider(flacLevelSlider_, tr(" рів."), 68);
    flacLevelSlider_.onDragEnd = [this] {
        if (uiReady_ && processor_.isStreamRunning()) processor_.startStream();
    };
    addAndMakeVisible(flacLevelSlider_);

    styleSlider(gainSlider_, " dB", 72);
    addAndMakeVisible(gainSlider_);

    muteButton_.setButtonText(tr("Тиша"));
    fecButton_.setButtonText(tr("FEC / PLC"));
    asrcButton_.setButtonText(tr("ASRC"));
    dscpButton_.setButtonText(tr("DSCP QoS"));
    discoveryButton_.setButtonText(tr("Автопошук LAN"));

    styleToggle(muteButton_);
    styleToggle(fecButton_);
    styleToggle(asrcButton_);
    styleToggle(dscpButton_);
    styleToggle(discoveryButton_);

    fecButton_.onClick = [this] { if (uiReady_ && processor_.isStreamRunning()) processor_.startStream(); };
    asrcButton_.onClick = [this] { if (uiReady_ && processor_.isStreamRunning()) processor_.startStream(); };
    dscpButton_.onClick = [this] { if (uiReady_ && processor_.isStreamRunning()) processor_.startStream(); };
    discoveryButton_.onClick = [this] { if (uiReady_ && processor_.isStreamRunning()) processor_.startStream(); };

    systemAudioButton_.setButtonText(tr("Звук ПК"));
    styleToggle(systemAudioButton_);
    const bool canCapturePc = processor_.isStandaloneApp() && processor_.isSystemAudioSupported();
    systemAudioButton_.setEnabled(canCapturePc);
    systemAudioButton_.setTooltip(
        canCapturePc
            ? tr("Захоплювати весь звук ПК (браузер, плеєр, ігри) без віртуального кабелю — у режимі TX")
            : (processor_.isStandaloneApp()
                ? tr("На цій ОС системне захоплення недоступне (використовуйте Windows або BlackHole)")
                : tr("Доступно в окремій десктопній програмі LanBridge Standalone"))
    );
    systemAudioButton_.onClick = [this] {
        if (uiReady_ && processor_.isStreamRunning()) processor_.startStream();
    };

    multiCaptureButton_.setButtonText(tr("XR18 / 18 кан."));
    styleToggle(multiCaptureButton_);
    const bool canMultiCapture = processor_.isStandaloneApp();
    multiCaptureButton_.setEnabled(canMultiCapture);
    multiCaptureButton_.setTooltip(
        canMultiCapture
            ? tr("Захоплювати 18/32 каналів напряму з Behringer X AIR XR18 (без Reaper) — потік MixToPC")
            : tr("Доступно в окремій десктопній програмі LanBridge Standalone")
    );
    multiCaptureButton_.onClick = [this] {
        if (uiReady_ && processor_.isStreamRunning()) processor_.startStream();
    };

    xr18SetupButton_.setButtonText(tr("Входи..."));
    xr18SetupButton_.setColour(juce::TextButton::buttonColourId, kBgRecess);
    xr18SetupButton_.setColour(juce::TextButton::textColourOffId, kTextMain);
    xr18SetupButton_.setEnabled(canMultiCapture);
    xr18SetupButton_.onClick = [this] {
        auto* sel = new juce::AudioDeviceSelectorComponent(
            processor_.getMultiCaptureManager(),
            1, 32, 0, 0, false, false, true, false);
        sel->setSize(520, 420);
        juce::DialogWindow::LaunchOptions opts;
        opts.content.setOwned(sel);
        opts.dialogTitle = tr("Входи аудіо (Behringer X AIR XR18 / 18 кан.)");
        opts.dialogBackgroundColour = kBgPanel;
        opts.escapeKeyTriggersCloseButton = true;
        opts.useNativeTitleBar = true;
        opts.resizable = false;
        opts.launchAsync();
    };

    addAndMakeVisible(muteButton_);
    addAndMakeVisible(fecButton_);
    addAndMakeVisible(asrcButton_);
    addAndMakeVisible(dscpButton_);
    addAndMakeVisible(discoveryButton_);
    addAndMakeVisible(systemAudioButton_);
    addAndMakeVisible(multiCaptureButton_);
    addAndMakeVisible(xr18SetupButton_);

    // Wire APVTS attachments so EVERY control drives real DSP parameters
    codecAttach_        = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(processor_.apvts, "codec", codecBox_);
    bufferAttach_       = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(processor_.apvts, "buffer", bufferBox_);
    jitterAttach_       = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(processor_.apvts, "jitter", jitterBox_);
    channelsAttach_     = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(processor_.apvts, "channels", channelsBox_);
    testSignalAttach_   = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(processor_.apvts, "testSignal", testSignalBox_);
    bitrateAttach_      = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(processor_.apvts, "bitrate", bitrateSlider_);
    flacLevelAttach_    = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(processor_.apvts, "flacLevel", flacLevelSlider_);
    gainAttach_         = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(processor_.apvts, "gain", gainSlider_);
    muteAttach_         = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "mute", muteButton_);
    fecAttach_          = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "fec", fecButton_);
    asrcAttach_         = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "asrc", asrcButton_);
    dscpAttach_         = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "dscp", dscpButton_);
    discoveryAttach_    = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "discovery", discoveryButton_);
    systemAudioAttach_  = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "systemAudio", systemAudioButton_);
    multiCaptureAttach_ = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "multiCapture", multiCaptureButton_);

    uiReady_ = true;
    startTimerHz(30);
}

void LanBridgeAudioProcessorEditor::styleDarkEditor(juce::TextEditor& ed, const juce::String& placeholder) {
    ed.setColour(juce::TextEditor::backgroundColourId, kBgRecess);
    ed.setColour(juce::TextEditor::textColourId, kTextMain);
    ed.setColour(juce::TextEditor::outlineColourId, kBorder);
    ed.setColour(juce::TextEditor::focusedOutlineColourId, kAccent);
    ed.setTextToShowWhenEmpty(placeholder, kTextDim);
    ed.setFont(juce::FontOptions(12.5f));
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

void LanBridgeAudioProcessorEditor::styleSlider(juce::Slider& slider, const juce::String& suffix, int textBoxWidth) {
    slider.setSliderStyle(juce::Slider::LinearHorizontal);
    slider.setTextBoxStyle(juce::Slider::TextBoxRight, false, textBoxWidth, 22);
    slider.setTextValueSuffix(suffix);
    slider.setColour(juce::Slider::trackColourId, kAccent);
    slider.setColour(juce::Slider::thumbColourId, kAccent);
    slider.setColour(juce::Slider::backgroundColourId, kBorder);
    slider.setColour(juce::Slider::textBoxTextColourId, kTextMain);
    slider.setColour(juce::Slider::textBoxOutlineColourId, kBorder);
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
    feedbackText_ = tr(isTx ? "Режим: TX Передавач" : "Режим: RX Приймач");
    feedbackTimer_ = 75;
    repaint();
}

void LanBridgeAudioProcessorEditor::setTransportMode(int transportIdx) {
    if (auto* param = dynamic_cast<juce::RangedAudioParameter*>(processor_.apvts.getParameter("transport"))) {
        param->beginChangeGesture();
        param->setValueNotifyingHost(param->convertTo0to1(static_cast<float>(transportIdx)));
        param->endChangeGesture();
    }
    const juce::String curHost = hostEditor_.getText().trim();
    const bool isCurMulti = curHost.startsWith("239.") || curHost.startsWith("224.");
    if (transportIdx == 1 && isCurMulti) {
        juce::String suggested = "192.168.1.50";
        const auto firstIp = localIpText_.upToFirstOccurrenceOf(",", false, false).trim();
        const auto parts = juce::StringArray::fromTokens(firstIp, ".", "");
        if (parts.size() == 4)
            suggested = parts[0] + "." + parts[1] + "." + parts[2] + ".50";
        if (!lastStreams_.empty() && lastStreams_[0].senderIp.isNotEmpty())
            suggested = lastStreams_[0].senderIp;
        hostEditor_.setText(suggested, juce::dontSendNotification);
        hostEditor_.repaint();
    } else if (transportIdx != 1 && !isCurMulti) {
        hostEditor_.setText("239.255.10.10", juce::dontSendNotification);
        hostEditor_.repaint();
    }
    applyNetworkFromUi();
}

void LanBridgeAudioProcessorEditor::handlePresetClick(int presetIndex) {
    const juce::String curHost = hostEditor_.getText().trim();
    const bool isCurMulti = curHost.startsWith("239.") || curHost.startsWith("224.");
    const bool wantsUnicast = (presetIndex == 1 || presetIndex == 2);
    if (wantsUnicast && isCurMulti) {
        juce::String suggested = "192.168.1.50";
        const auto firstIp = localIpText_.upToFirstOccurrenceOf(",", false, false).trim();
        const auto parts = juce::StringArray::fromTokens(firstIp, ".", "");
        if (parts.size() == 4)
            suggested = parts[0] + "." + parts[1] + "." + parts[2] + ".50";
        if (!lastStreams_.empty() && lastStreams_[0].senderIp.isNotEmpty())
            suggested = lastStreams_[0].senderIp;
        hostEditor_.setText(suggested, juce::dontSendNotification);
        hostEditor_.repaint();
    } else if (!wantsUnicast && !isCurMulti) {
        hostEditor_.setText("239.255.10.10", juce::dontSendNotification);
        hostEditor_.repaint();
    }

    if (presetIndex == 3) {
        nameEditor_.setText("MixToPC", juce::dontSendNotification);
        nameEditor_.repaint();
    } else if (presetIndex == 0 && nameEditor_.getText().trim().equalsIgnoreCase("MixToPC")) {
        nameEditor_.setText("PCToOBS", juce::dontSendNotification);
        nameEditor_.repaint();
    }

    // Suppress attachment-driven onChange restarts so transport restarts only once
    uiReady_ = false;
    processor_.applyPreset(presetIndex, false);
    uiReady_ = true;

    processor_.applyNetworkSettings(
        hostEditor_.getText(),
        portEditor_.getText().getIntValue() > 0 ? portEditor_.getText().getIntValue() : 49160,
        nameEditor_.getText(),
        pskEditor_.getText()
    );

    const char* names[4] = {
        "Пресет: Кабель 1 Gbps (v3 OBS-сумісний)",
        "Пресет: Wi-Fi Економ (ADPCM + Unicast)",
        "Пресет: Opus 128 кбіт/с (Unicast)",
        "Пресет: XR18 18 кан. (MixToPC, v4 синхр.)"
    };
    feedbackText_ = tr(names[juce::jlimit(0, 3, presetIndex)]);
    feedbackTimer_ = 90;
    repaint();
}

void LanBridgeAudioProcessorEditor::applyNetworkFromUi() {
    localIpText_ = LanBridgeAudioProcessor::getLocalIpSummary();
    const int port = juce::jlimit(1024, 65535, portEditor_.getText().getIntValue() > 0
                                               ? portEditor_.getText().getIntValue()
                                               : 49160);
    portEditor_.setText(juce::String(port), juce::dontSendNotification);

    processor_.applyNetworkSettings(
        hostEditor_.getText(),
        port,
        nameEditor_.getText(),
        pskEditor_.getText()
    );
    const uint32_t sid = processor_.transport.getActiveStreamId();
    const juce::String idTag = sid == 0
        ? tr("БУДЬ-ЯКИЙ *")
        : "#" + juce::String::toHexString(static_cast<juce::int64>(sid)).paddedLeft('0', 8).toUpperCase();
    const juce::String encTag = processor_.transport.isEncryptionEnabled() ? tr(" ШИФР.") : tr(" ВІДКР.");
    feedbackText_ = tr("Застосовано: ") + processor_.transport.getActiveHost() + ":"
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

    // Header button state sync
    const bool isTx = processor_.apvts.getRawParameterValue("mode")->load() < 0.5f;
    txButton_.setColour(juce::TextButton::buttonColourId, isTx ? kAccent : kBgRecess);
    txButton_.setColour(juce::TextButton::textColourOffId, isTx ? kBgCanvas : kTextMuted);
    rxButton_.setColour(juce::TextButton::buttonColourId, !isTx ? kAccent : kBgRecess);
    rxButton_.setColour(juce::TextButton::textColourOffId, !isTx ? kBgCanvas : kTextMuted);

    const bool running = processor_.isStreamRunning();
    startStopButton_.setButtonText(tr(running ? "СТОП" : "СТАРТ"));
    startStopButton_.setColour(juce::TextButton::buttonColourId, running ? juce::Colour(0xff3a1d20) : juce::Colour(0xff183524));
    startStopButton_.setColour(juce::TextButton::textColourOffId, running ? juce::Colour(0xfffca5a5) : kGreen);

    // Preset highlight sync (include transport mode so Multicast doesn't masquerade as Wi-Fi Unicast preset)
    const int codecIdx = static_cast<int>(processor_.apvts.getRawParameterValue("codec")->load());
    const int bufIdx = static_cast<int>(processor_.apvts.getRawParameterValue("buffer")->load());
    const int chIdx = static_cast<int>(processor_.apvts.getRawParameterValue("channels")->load());
    const int trIdx = processor_.getSelectedTransportMode();
    const bool presetActive[4] = {
        codecIdx == 0 && bufIdx == 1 && chIdx == 1 && trIdx == 0,
        codecIdx == 4 && bufIdx == 4 && chIdx == 1 && trIdx == 1,
        codecIdx == 3 && bufIdx == 3 && chIdx == 1 && trIdx == 1,
        codecIdx == 0 && bufIdx == 2 && chIdx == 4 && trIdx == 0
    };
    for (size_t i = 0; i < presetButtons_.size(); ++i) {
        presetButtons_[i].setColour(juce::TextButton::buttonColourId, presetActive[i] ? juce::Colour(0xff2c2416) : kBgRecess);
        presetButtons_[i].setColour(juce::TextButton::textColourOffId, presetActive[i] ? kAccent : kTextMuted);
    }

    // Transport button highlight sync
    const int tMode = processor_.getSelectedTransportMode();
    for (size_t i = 0; i < transportButtons_.size(); ++i) {
        const bool active = (static_cast<int>(i) == tMode);
        transportButtons_[i].setColour(juce::TextButton::buttonColourId, active ? juce::Colour(0xff2c2416) : kBgRecess);
        transportButtons_[i].setColour(juce::TextButton::textColourOffId, active ? kAccent : kTextMuted);
    }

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

    auto drawCard = [&](float x, float y, float w, float h) {
        g.setColour(kBgPanel);
        g.fillRoundedRectangle(x, y, w, h, 10.0f);
        g.setColour(kBorder);
        g.drawRoundedRectangle(x, y, w, h, 10.0f, 1.0f);
    };

    // Top Header Bar
    g.setColour(kBgPanel);
    g.fillRect(0, 0, getWidth(), 56);
    g.setColour(kBorder);
    g.drawHorizontalLine(56, 0.0f, static_cast<float>(getWidth()));

    int titleX = 20;
    if (logoImage_.isValid()) {
        juce::Graphics::ScopedSaveState ss(g);
        juce::Path clip;
        clip.addRoundedRectangle(20.0f, 10.0f, 36.0f, 36.0f, 7.0f);
        g.reduceClipRegion(clip);
        g.drawImage(logoImage_, 20.0f, 10.0f, 36.0f, 36.0f,
                    0, 0, logoImage_.getWidth(), logoImage_.getHeight());
        g.setColour(kBorder);
        g.drawRoundedRectangle(20.0f, 10.0f, 36.0f, 36.0f, 7.0f, 1.0f);
        titleX = 64;
    }

    const auto titleFont = juce::FontOptions(20.0f, juce::Font::bold);
    const juce::String titleStr = "LanBridge";
    g.setColour(kTextMain);
    g.setFont(titleFont);
    g.drawText(titleStr, titleX, 9, 260, 24, juce::Justification::left);
    const int brandX = titleX + static_cast<int>(juce::GlyphArrangement::getStringWidth(juce::Font(titleFont), titleStr)) + 10;
    if (brandX < 420) {
        g.setColour(kTextMuted);
        g.setFont(juce::FontOptions(11.0f, juce::Font::bold));
        g.drawText("BravoUA", brandX, 14, 490 - brandX, 16, juce::Justification::left);
    }

    const bool running = processor_.isStreamRunning();
    const bool isTx = processor_.apvts.getRawParameterValue("mode")->load() < 0.5f;
    const uint32_t activeId = processor_.transport.getActiveStreamId();
    const juce::String idBadge = activeId == 0
        ? tr("БУДЬ-ЯКИЙ *")
        : processor_.getStreamName() + " #"
            + juce::String::toHexString(static_cast<juce::int64>(activeId)).paddedLeft('0', 8).toUpperCase();
    g.setColour(running ? (isTx ? kAccent : kGreen) : kRed);
    g.setFont(juce::FontOptions(11.0f, juce::Font::bold));
    const juce::String encBadge = processor_.transport.isEncryptionEnabled() ? tr(" ШИФР.") : tr(" ВІДКР.");
    const juce::String modePrefix = isTx
        ? (processor_.isMultiCaptureActive() ? tr("TX XR18 [")
            : (processor_.isSystemAudioActive() ? tr("TX ПК [") : "TX ["))
        : (processor_.transport.getActiveProtocolVersion() == 4 ? "RX v4 [" : "RX [");
    const juce::String statusText = running
        ? modePrefix + idBadge + encBadge + (isTx ? "] -> " : "] <- ")
            + processor_.transport.getActiveHost() + ":" + juce::String(processor_.transport.getActivePort())
        : tr("ЗУПИНЕНО");
    g.drawText(statusText, titleX, 33, 506 - titleX, 16, juce::Justification::left);

    // Card 1: Scenario Presets
    drawCard(20.0f, 68.0f, 820.0f, 52.0f);

    // Card 2: Network Routing
    drawCard(20.0f, 130.0f, 820.0f, 156.0f);
    g.setColour(kTextMain);
    g.setFont(juce::FontOptions(13.0f, juce::Font::bold));
    g.drawText(tr("Мережева маршрутизація"), 36, 138, 250, 20, juce::Justification::left);

    g.setColour(kTextMuted);
    g.setFont(juce::FontOptions(11.0f));
    g.drawText(tr("IP цього ПК: ") + localIpText_, 300, 138, 524, 20, juce::Justification::right);

    g.setColour(kTextDim);
    g.drawText(tr("Для Wi-Fi краще Unicast"), 648, 166, 176, 16, juce::Justification::right);
    g.drawText(tr("IP / Multicast адреса"), 36, 192, 196, 14, juce::Justification::left);
    g.drawText(tr("UDP Порт"), 240, 192, 76, 14, juce::Justification::left);
    g.drawText(tr("Імʼя / фільтр (* = будь-який)"), 324, 192, 206, 14, juce::Justification::left);
    g.drawText(tr("Ключ PSK (необовʼязково)"), 538, 192, 182, 14, juce::Justification::left);
    g.drawText(tr("Знайдені потоки у LAN"), 36, 238, 260, 14, juce::Justification::left);

    if (feedbackTimer_ > 0 && feedbackText_.isNotEmpty()) {
        g.setColour(kGreen);
        g.setFont(juce::FontOptions(11.0f, juce::Font::bold));
        g.drawText(feedbackText_, 320, 238, 504, 15, juce::Justification::right);
    }

    // Card 3: Codec, Buffer & Test Signal
    drawCard(20.0f, 296.0f, 820.0f, 148.0f);
    g.setColour(kTextMain);
    g.setFont(juce::FontOptions(13.0f, juce::Font::bold));
    g.drawText(tr("Кодек, буфер і тестовий сигнал"), 36, 304, 300, 20, juce::Justification::left);

    g.setColour(kTextDim);
    g.setFont(juce::FontOptions(11.0f));
    g.drawText(tr("Кодек"), 36, 326, 172, 14, juce::Justification::left);
    g.drawText(tr("Буфер / пакет"), 214, 326, 106, 14, juce::Justification::left);
    g.drawText(tr("Jitter-буфер"), 326, 326, 98, 14, juce::Justification::left);
    g.drawText(tr("Канали"), 430, 326, 134, 14, juce::Justification::left);
    g.drawText(tr("Тестовий сигнал"), 570, 326, 254, 14, juce::Justification::left);

    g.drawText(tr("Бітрейт Opus"), 36, 376, 104, 16, juce::Justification::left);
    g.drawText(tr("Рівень FLAC"), 440, 376, 94, 16, juce::Justification::left);
    g.drawText(tr("Trim"), 36, 412, 38, 16, juce::Justification::left);

    // Card 4: Meters, Latency Breakdown & Live Diagnostics
    drawCard(20.0f, 454.0f, 820.0f, 232.0f);

    auto drawMeter = [&](int y, float peak, float hold, const juce::String& label) {
        const float x = 58.0f;
        const float mw = 688.0f;
        g.setColour(kTextMuted);
        g.setFont(juce::FontOptions(11.0f, juce::Font::bold));
        g.drawText(label, 36, y - 2, 18, 16, juce::Justification::left);

        g.setColour(kBgRecess);
        g.fillRoundedRectangle(x, static_cast<float>(y), mw, 11.0f, 3.0f);

        const float db = peak > 0.0001f ? juce::jlimit(-60.0f, 6.0f, 20.0f * std::log10(peak)) : -60.0f;
        const float norm = juce::jlimit(0.0f, 1.0f, (db + 60.0f) / 60.0f);
        const int segs = 60;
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
                   752, y - 2, 72, 16, juce::Justification::right);
    };

    drawMeter(470, displayPeakL_, holdPeakL_, "L");
    drawMeter(490, displayPeakR_, holdPeakR_, "R");

    // Phase Correlation bar
    g.setColour(kTextMuted);
    g.setFont(juce::FontOptions(10.5f));
    g.drawText(tr("Фаза"), 36, 509, 38, 12, juce::Justification::left);
    g.setColour(kBgRecess);
    g.fillRoundedRectangle(76.0f, 512.0f, 670.0f, 6.0f, 2.0f);
    g.setColour(kBorder);
    g.fillRect(76.0f + 335.0f, 510.0f, 1.0f, 10.0f);
    const float cx = 76.0f + ((juce::jlimit(-1.0f, 1.0f, displayCorr_) + 1.0f) * 0.5f) * 670.0f;
    g.setColour(displayCorr_ < 0.0f ? kRed : kGreen);
    g.fillRect(cx - 3.0f, 510.0f, 6.0f, 10.0f);
    g.setColour(kTextMain);
    g.drawText(juce::String(displayCorr_, 2), 752, 508, 72, 14, juce::Justification::right);

    // Latency Budget Stacked Bar
    const auto m = processor_.getStreamMetrics();
    g.setColour(kTextMain);
    g.setFont(juce::FontOptions(11.5f, juce::Font::bold));
    g.drawText(tr("Структура повної затримки"), 36, 531, 300, 16, juce::Justification::left);
    g.setColour(kAccent);
    g.drawText(juce::String(m.totalMs, 2) + tr(" мс"), 680, 531, 144, 16, juce::Justification::right);

    const float barX = 36.0f;
    const float barY = 550.0f;
    const float barW = 788.0f;
    const float barH = 10.0f;
    g.setColour(kBgRecess);
    g.fillRoundedRectangle(barX, barY, barW, barH, 4.0f);

    const float denom = (std::max)(0.5f, m.totalMs);
    const float wBuf = barW * (m.bufferMs / denom);
    const float wCod = barW * (m.codecMs / denom);
    const float wNet = barW * (m.networkMs / denom);
    const float wJit = (std::max)(0.0f, barW - wBuf - wCod - wNet);

    float curX = barX;
    if (wBuf > 0.5f) { g.setColour(kAccent); g.fillRect(curX, barY, wBuf, barH); curX += wBuf; }
    if (wCod > 0.5f) { g.setColour(kBlue);   g.fillRect(curX, barY, wCod, barH); curX += wCod; }
    if (wNet > 0.5f) { g.setColour(kGreen);  g.fillRect(curX, barY, wNet, barH); curX += wNet; }
    if (wJit > 0.5f) { g.setColour(kSlate);  g.fillRect(curX, barY, wJit, barH); }

    g.setColour(kTextMuted);
    g.setFont(juce::FontOptions(10.5f));
    const juce::String legend =
        tr("Буфер: ") + juce::String(m.bufferMs, 2) + tr(" мс   ·   ")
        + tr("Кодек: ") + juce::String(m.codecMs, 2) + tr(" мс   ·   ")
        + "LAN: " + juce::String(m.networkMs, 2) + tr(" мс   ·   ")
        + "Jitter: " + juce::String(m.jitterMs, 2) + tr(" мс   ·   ")
        + tr("Оцінка смуги: ") + juce::String(m.wireKbps / 1000.0f, 2) + tr(" Мбіт/с (")
        + juce::String(static_cast<int>(std::round(m.packetsPerSec))) + tr(" пак./с)");
    g.drawText(legend, 36, 563, 788, 16, juce::Justification::left);

    // Live Diagnostics Box
    g.setColour(kBgRecess);
    g.fillRoundedRectangle(36.0f, 586.0f, 788.0f, 64.0f, 6.0f);
    g.setColour(kBorder);
    g.drawRoundedRectangle(36.0f, 586.0f, 788.0f, 64.0f, 6.0f, 1.0f);

    auto drawDiag = [&](int y, const juce::Colour& c, const juce::String& text) {
        g.setColour(c);
        g.fillEllipse(48.0f, static_cast<float>(y + 4), 7.0f, 7.0f);
        g.setFont(juce::FontOptions(11.0f));
        g.drawText(text, 62, y, 750, 16, juce::Justification::left);
    };

    if (m.isChunkedV4 && m.mtuSafe) {
        drawDiag(593, kGreen, tr("Протокол v4 (фазово-синхр.): ") + juce::String(m.chunksPerFrame)
            + tr("x UDP-чанків по <=") + juce::String(m.bytesPerPacket)
            + tr(" Б (без фрагментації, 18/32 кан.)."));
    } else if (m.mtuSafe) {
        drawDiag(593, kGreen, tr("Протокол v3 (OBS-сумісний): UDP ") + juce::String(m.bytesPerPacket)
            + tr(" Б (без фрагментації, ліміт MTU 1472 Б)."));
    } else {
        drawDiag(593, kRed, tr("ПОМИЛКА MTU: пакет ") + juce::String(m.bytesPerPacket)
            + tr(" Б перевищує 1472 Б. Зменште буфер або оберіть PCM16."));
    }

    const int codecIdxDiag = static_cast<int>(processor_.apvts.getRawParameterValue("codec")->load());
    const uint64_t droppedDiag = processor_.transport.getDroppedPackets();
    const juce::String sysErr = processor_.getSystemAudioError();
    const juce::String multiErr = processor_.getMultiCaptureError();
    const bool wantMultiUi = processor_.isStandaloneApp() && (processor_.apvts.getRawParameterValue("multiCapture")->load() > 0.5f);
    const juce::String activeHostDiag = processor_.transport.getActiveHost().trim();
    const auto localIpTokens = juce::StringArray::fromTokens(localIpText_, ", ", "");
    const bool isSelfUnicastTx = isTx && processor_.getSelectedTransportMode() == 1
        && activeHostDiag.isNotEmpty()
        && localIpTokens.contains(activeHostDiag);

    if (!processor_.transport.isBindOk()) {
        drawDiag(611, kRed, tr("ПОМИЛКА ПОРТУ ") + juce::String(processor_.transport.getActivePort())
            + tr(": зайнятий або заблокований (код ") + juce::String(processor_.transport.getLastSocketError())
            + tr("). Закрийте іншу копію або змініть порт."));
    } else if (isTx && processor_.transport.getSendErrors() > 0) {
        drawDiag(611, kRed, tr("ПОМИЛКА ВІДПРАВКИ UDP (x") + juce::String(processor_.transport.getSendErrors())
            + tr(", код ") + juce::String(processor_.transport.getLastSocketError())
            + tr("): перевірте IP приймача і фаєрвол Windows."));
    } else if (isSelfUnicastTx) {
        drawDiag(611, kRed, tr("УВАГА Unicast: вписано IP цього ж ПК (") + activeHostDiag
            + tr("). Вкажіть IP ПРИЙМАЧА та натисніть «Застосувати»."));
    } else if (processor_.getSelectedTransportMode() == 0 && droppedDiag > 20) {
        drawDiag(611, kRed, tr("ВТРАТИ НА MULTICAST: Wi-Fi ріже multicast! Перемкніть TX і RX на Unicast (IP приймача)."));
    } else if (isTx && wantMultiUi && multiErr.isNotEmpty()) {
        drawDiag(611, kRed, tr("XR18 / Багатокан.: ") + multiErr);
    } else if (isTx && processor_.isMultiCaptureActive()) {
        const juce::String devName = processor_.getMultiCaptureDeviceName().isNotEmpty()
            ? processor_.getMultiCaptureDeviceName()
            : tr("Аудіопристрій");
        drawDiag(611, kGreen, tr("XR18 / Багатокан.: ") + devName + " · "
            + juce::String(processor_.getCurrentSampleRate() / 1000.0, 1) + tr(" кГц · ")
            + juce::String(processor_.getHostChannels()) + tr(" кан. -> потік \"")
            + processor_.getStreamName() + "\"");
    } else if (isTx && processor_.isSystemAudioActive() && sysErr.isNotEmpty()) {
        drawDiag(611, kRed, tr("Звук ПК (Loopback): ") + sysErr);
    } else if (isTx && processor_.isSystemAudioActive()) {
        drawDiag(611, kGreen, tr("Захоплення звуку ПК (WASAPI Loopback): ")
            + juce::String(processor_.getCurrentSampleRate() / 1000.0, 1) + tr(" кГц · ")
            + juce::String(processor_.getHostChannels()) + tr(" кан. — весь звук Windows йде в ефір."));
    } else if (m.opusRateWarning) {
        drawDiag(611, kAccent, tr("УВАГА Opus: для >2 кан. або не-48 кГц передається PCM24."));
    } else if (codecIdxDiag == 2) {
        drawDiag(611, kAccent, tr("FLAC зараз передається як PCM24. Для Wi-Fi оберіть ADPCM 4:1 або µ-law."));
    } else if (m.requestedChannels > m.activeChannels) {
        drawDiag(611, kAccent, tr("Канали: обрано ") + juce::String(m.requestedChannels)
            + tr(" кан., але хост надає ") + juce::String(m.activeChannels) + tr(" кан. (працює без помилок у ")
            + juce::String(m.activeChannels) + tr(" кан.)."));
    } else {
        const juce::String tName = processor_.getSelectedTransportMode() == 0
            ? "Multicast"
            : (processor_.getSelectedTransportMode() == 1 ? "Unicast" : "RTP / AES67");
        drawDiag(611, kGreen, tr("Формат узгоджено: ") + juce::String(m.activeChannels)
            + tr(" кан. · ") + juce::String(processor_.getCurrentSampleRate() / 1000.0, 1)
            + tr(" кГц · ") + tName + tr(" · ")
            + (processor_.transport.isEncryptionEnabled() ? tr("PSK увімкнено.") : tr("без шифрування.")));
    }

    if (m.asrcOff) {
        drawDiag(629, kAccent, tr("УВАГА: ASRC вимкнено — на різних ПК через 20–40 хв можливі клацання буфера."));
    } else {
        drawDiag(629, kGreen, tr("ASRC увімкнено — автоматична компенсація дрейфу частот між ПК."));
    }

    // Bottom live telemetry strip
    const int fifoPct = static_cast<int>(
        (static_cast<float>(processor_.transport.getFifoReadySamples())
         / static_cast<float>(processor_.transport.getFifoCapacitySamples())) * 100.0f);
    const juce::String telemetry =
        tr("Пак.: ") + juce::String(processor_.transport.getPacketsTransferred())
        + " | " + juce::String(liveKbps_, 0) + tr(" кбіт/с")
        + " | " + tr("Втрач.: ") + juce::String(processor_.transport.getDroppedPackets())
        + " | " + tr("Перест.: ") + juce::String(processor_.transport.getReorderedPackets())
        + " | " + tr("Ігн.: ") + juce::String(processor_.transport.getIgnoredPackets())
        + " | " + tr("Пом.PSK: ") + juce::String(processor_.transport.getAuthFailedPackets())
        + " | FIFO: " + juce::String(fifoPct) + "%"
        + " | " + juce::String(processor_.transport.getActiveFramesPerPacket()) + " smp"
        + " | " + juce::String(processor_.getCurrentSampleRate() / 1000.0, 1) + tr(" кГц");

    g.setColour(kTextMuted);
    g.setFont(juce::FontOptions(11.0f));
    g.drawText(telemetry, 36, 658, 788, 18, juce::Justification::left);
}

void LanBridgeAudioProcessorEditor::resized() {
    // Header buttons
    txButton_.setBounds(518, 13, 118, 30);
    rxButton_.setBounds(642, 13, 118, 30);
    startStopButton_.setBounds(766, 13, 74, 30);

    // Card 1: Scenario preset buttons
    for (int i = 0; i < 4; ++i) {
        presetButtons_[static_cast<size_t>(i)].setBounds(34 + i * 202, 79, 192, 30);
    }

    // Card 2: Transport switcher + network inputs + discovery
    transportButtons_[0].setBounds(36, 162, 86, 24);
    transportButtons_[1].setBounds(126, 162, 74, 24);
    transportButtons_[2].setBounds(204, 162, 98, 24);
    systemAudioButton_.setBounds(312, 162, 108, 24);
    multiCaptureButton_.setBounds(424, 162, 134, 24);
    xr18SetupButton_.setBounds(562, 162, 78, 24);

    hostEditor_.setBounds(36, 207, 196, 26);
    portEditor_.setBounds(240, 207, 76, 26);
    nameEditor_.setBounds(324, 207, 206, 26);
    pskEditor_.setBounds(538, 207, 182, 26);
    applyButton_.setBounds(728, 207, 96, 26);
    discoveredBox_.setBounds(36, 253, 788, 26);

    // Card 3: Codec row + sliders + toggles
    codecBox_.setBounds(36, 341, 172, 26);
    bufferBox_.setBounds(214, 341, 106, 26);
    jitterBox_.setBounds(326, 341, 98, 26);
    channelsBox_.setBounds(430, 341, 134, 26);
    testSignalBox_.setBounds(570, 341, 254, 26);

    bitrateSlider_.setBounds(140, 372, 282, 24);
    flacLevelSlider_.setBounds(534, 372, 290, 24);

    gainSlider_.setBounds(76, 408, 254, 24);
    muteButton_.setBounds(342, 408, 74, 24);
    fecButton_.setBounds(420, 408, 96, 24);
    asrcButton_.setBounds(520, 408, 74, 24);
    dscpButton_.setBounds(598, 408, 96, 24);
    discoveryButton_.setBounds(698, 408, 126, 24);
}
