#include "PluginProcessor.h"
#include "PluginEditor.h"
#include <algorithm>
#include <cmath>

namespace {
constexpr double kTwoPi = 6.28318530717958647692;
constexpr double kChordFreqs[4] = { 261.63, 329.63, 392.00, 493.88 }; // Cmaj7
}

LanBridgeAudioProcessor::LanBridgeAudioProcessor()
    : AudioProcessor(BusesProperties()
        .withInput("Input", juce::AudioChannelSet::stereo(), true)
        .withOutput("Output", juce::AudioChannelSet::stereo(), true)),
      apvts(*this, nullptr, "PARAMS", createParams()) {
    apvts.state.setProperty("targetHost", targetHost_, nullptr);
    apvts.state.setProperty("targetPort", targetPort_, nullptr);
    apvts.state.setProperty("streamName", streamName_, nullptr);
    apvts.state.setProperty("pskKey", pskKey_, nullptr);
}

LanBridgeAudioProcessor::~LanBridgeAudioProcessor() {
    transport.stopTransport();
}

juce::AudioProcessorValueTreeState::ParameterLayout LanBridgeAudioProcessor::createParams() {
    std::vector<std::unique_ptr<juce::RangedAudioParameter>> p;
    p.push_back(std::make_unique<juce::AudioParameterChoice>("mode", "Mode",
        juce::StringArray { "TX Sender", "RX Receiver" }, 0));
    p.push_back(std::make_unique<juce::AudioParameterChoice>("transport", "Transport",
        juce::StringArray { "Multicast", "Unicast", "RTP / AES67" }, 0));
    p.push_back(std::make_unique<juce::AudioParameterChoice>("codec", "Codec",
        juce::StringArray { "PCM 24-bit", "PCM 16-bit", "FLAC", "Opus" }, 0));
    p.push_back(std::make_unique<juce::AudioParameterChoice>("buffer", "Buffer Samples",
        juce::StringArray { "32", "64", "128", "256", "512" }, 1));
    p.push_back(std::make_unique<juce::AudioParameterChoice>("jitter", "Jitter Packets",
        juce::StringArray { "0", "1", "2", "3", "4", "6" }, 2));
    p.push_back(std::make_unique<juce::AudioParameterChoice>("channels", "Channels",
        juce::StringArray { "1 ch", "2 ch", "4 ch" }, 1));
    p.push_back(std::make_unique<juce::AudioParameterInt>("bitrate", "Opus Bitrate (kbps)",
        64, 512, 256));
    p.push_back(std::make_unique<juce::AudioParameterInt>("flacLevel", "FLAC Level",
        0, 5, 1));
    p.push_back(std::make_unique<juce::AudioParameterChoice>("testSignal", "Test Signal",
        juce::StringArray { "Off", "1 kHz", "Chord" }, 0));
    p.push_back(std::make_unique<juce::AudioParameterFloat>("gain", "Trim Gain (dB)",
        -24.0f, 12.0f, 0.0f));
    p.push_back(std::make_unique<juce::AudioParameterBool>("mute", "Mute Stream", false));
    p.push_back(std::make_unique<juce::AudioParameterBool>("fec", "FEC / PLC", true));
    p.push_back(std::make_unique<juce::AudioParameterBool>("asrc", "Clock Drift ASRC", true));
    p.push_back(std::make_unique<juce::AudioParameterBool>("dscp", "DSCP QoS", true));
    p.push_back(std::make_unique<juce::AudioParameterBool>("discovery", "LAN Discovery", true));
    return { p.begin(), p.end() };
}

int LanBridgeAudioProcessor::getSelectedBufferSamples() const {
    static constexpr int kSizes[] = { 32, 64, 128, 256, 512 };
    const int idx = juce::jlimit(0, 4, static_cast<int>(apvts.getRawParameterValue("buffer")->load()));
    return kSizes[idx];
}

int LanBridgeAudioProcessor::getSelectedJitterPackets() const {
    static constexpr int kCounts[] = { 0, 1, 2, 3, 4, 6 };
    const int idx = juce::jlimit(0, 5, static_cast<int>(apvts.getRawParameterValue("jitter")->load()));
    return kCounts[idx];
}

int LanBridgeAudioProcessor::getSelectedChannels() const {
    static constexpr int kCh[] = { 1, 2, 4 };
    const int idx = juce::jlimit(0, 2, static_cast<int>(apvts.getRawParameterValue("channels")->load()));
    return kCh[idx];
}

int LanBridgeAudioProcessor::getSelectedTransportMode() const {
    return juce::jlimit(0, 2, static_cast<int>(apvts.getRawParameterValue("transport")->load()));
}

juce::String LanBridgeAudioProcessor::getTargetHost() const {
    std::lock_guard<std::mutex> lock(settingsMutex_);
    return targetHost_;
}

int LanBridgeAudioProcessor::getTargetPort() const {
    std::lock_guard<std::mutex> lock(settingsMutex_);
    return targetPort_;
}

juce::String LanBridgeAudioProcessor::getStreamName() const {
    std::lock_guard<std::mutex> lock(settingsMutex_);
    return streamName_;
}

juce::String LanBridgeAudioProcessor::getPskKey() const {
    std::lock_guard<std::mutex> lock(settingsMutex_);
    return pskKey_;
}

LanBridgeMetrics LanBridgeAudioProcessor::getStreamMetrics() const {
    LanBridgeMetrics m;
    const double sr = (std::max)(8000.0, currentSampleRate_.load(std::memory_order_relaxed));
    const int buf = getSelectedBufferSamples();
    const int jit = getSelectedJitterPackets();
    const int codecIdx = juce::jlimit(0, 3, static_cast<int>(apvts.getRawParameterValue("codec")->load()));
    const int transportIdx = getSelectedTransportMode();
    const int flacLvl = juce::jlimit(0, 5, static_cast<int>(apvts.getRawParameterValue("flacLevel")->load()));
    const int opusKbps = juce::jlimit(64, 512, static_cast<int>(apvts.getRawParameterValue("bitrate")->load()));
    const bool fec = apvts.getRawParameterValue("fec")->load() > 0.5f;
    const bool asrc = apvts.getRawParameterValue("asrc")->load() > 0.5f;

    m.requestedChannels = getSelectedChannels();
    m.activeChannels = juce::jlimit(1, juce::jmax(1, currentChannels_.load(std::memory_order_relaxed)), m.requestedChannels);

    m.bufferMs = static_cast<float>((buf / sr) * 1000.0);
    m.codecMs = codecIdx == 2 ? (0.45f + flacLvl * 0.12f) : (codecIdx == 3 ? 2.5f : 0.0f);
    m.networkMs = transportIdx == 1 ? 0.35f : 0.45f;
    m.jitterMs = m.bufferMs * static_cast<float>(jit);
    m.totalMs = m.bufferMs + m.codecMs + m.networkMs + m.jitterMs;

    m.packetsPerSec = static_cast<float>(sr / static_cast<double>(buf));

    double payloadKbps = 0.0;
    if (codecIdx == 0) {
        payloadKbps = (sr * 24.0 * m.activeChannels) / 1000.0;
    } else if (codecIdx == 1) {
        payloadKbps = (sr * 16.0 * m.activeChannels) / 1000.0;
    } else if (codecIdx == 2) {
        const double factor = (std::max)(0.42, 0.62 - flacLvl * 0.032);
        payloadKbps = ((sr * 24.0 * m.activeChannels) / 1000.0) * factor;
    } else {
        payloadKbps = static_cast<double>(opusKbps) * (std::max)(1.0, static_cast<double>(m.activeChannels) / 2.0);
    }

    const double fecKbps = fec ? (codecIdx == 3 ? payloadKbps * 0.12 : payloadKbps * 0.25) : 0.0;
    const bool enc = transport.isEncryptionEnabled() || getPskKey().isNotEmpty();
    const int headerBytes = (transportIdx == 2 ? 56 : 52) + (enc ? 16 : 0);
    const int payloadBytes = static_cast<int>(std::ceil((payloadKbps * 1000.0) / 8.0 / m.packetsPerSec));
    m.bytesPerPacket = headerBytes + payloadBytes;
    m.wireKbps = static_cast<float>((m.bytesPerPacket * 8.0 * m.packetsPerSec) / 1000.0 + fecKbps);
    m.mtuSafe = m.bytesPerPacket <= 1472;
    m.opusRateWarning = (codecIdx == 3) && (std::abs(sr - 48000.0) > 100.0);
    m.asrcOff = !asrc;
    return m;
}

float LanBridgeAudioProcessor::getEstimatedLatencyMs() const {
    return getStreamMetrics().totalMs;
}

juce::String LanBridgeAudioProcessor::getLocalIpSummary() {
    juce::Array<juce::IPAddress> addrs;
    juce::IPAddress::findAllAddresses(addrs, false);
    juce::StringArray privateLanIps;
    juce::StringArray otherIps;
    for (const auto& ip : addrs) {
        const auto s = ip.toString();
        const auto parts = juce::StringArray::fromTokens(s, ".", "");
        if (parts.size() != 4) continue;
        const int o0 = parts[0].getIntValue();
        const int o1 = parts[1].getIntValue();
        if (o0 == 0 || o0 == 127 || o0 >= 224) continue;
        if (o0 == 169 && o1 == 254) continue; // skip APIPA/link-local
        const bool isPrivate = (o0 == 192 && o1 == 168)
                            || (o0 == 10)
                            || (o0 == 172 && o1 >= 16 && o1 <= 31);
        if (isPrivate)
            privateLanIps.addIfNotAlreadyThere(s);
        else
            otherIps.addIfNotAlreadyThere(s);
    }
    privateLanIps.addArray(otherIps);
    if (privateLanIps.isEmpty()) return "127.0.0.1";
    return privateLanIps.joinIntoString(", ");
}

lanbridge::TransportConfig LanBridgeAudioProcessor::buildTransportConfig() const {
    lanbridge::TransportConfig cfg;
    {
        std::lock_guard<std::mutex> lock(settingsMutex_);
        cfg.host = targetHost_;
        cfg.port = static_cast<uint16_t>(juce::jlimit(1024, 65535, targetPort_));
        cfg.streamName = streamName_;
        cfg.psk = pskKey_;
    }

    cfg.framesPerPacket = getSelectedBufferSamples();
    cfg.jitterPackets = getSelectedJitterPackets();
    cfg.enableDscpQoS = apvts.getRawParameterValue("dscp")->load() > 0.5f;
    cfg.enableDiscovery = apvts.getRawParameterValue("discovery")->load() > 0.5f;
    cfg.enableAsrc = apvts.getRawParameterValue("asrc")->load() > 0.5f;
    cfg.enableRtpAes67 = (getSelectedTransportMode() == 2);

    const int codecIdx = juce::jlimit(0, 3, static_cast<int>(apvts.getRawParameterValue("codec")->load()));
    const int reqCh = getSelectedChannels();
    const int hostCh = juce::jmax(1, currentChannels_.load(std::memory_order_relaxed));
    cfg.codec.codec = static_cast<lanbridge::CodecId>(codecIdx);
    cfg.codec.sampleRate = static_cast<uint32_t>(currentSampleRate_.load(std::memory_order_relaxed));
    cfg.codec.channels = static_cast<uint8_t>(juce::jlimit(1, juce::jmin(4, hostCh), reqCh));
    cfg.codec.opusBitrateBps = static_cast<int>(apvts.getRawParameterValue("bitrate")->load()) * 1000;
    cfg.codec.flacCompressionLevel = juce::jlimit(0, 5, static_cast<int>(apvts.getRawParameterValue("flacLevel")->load()));
    cfg.codec.enableFec = apvts.getRawParameterValue("fec")->load() > 0.5f;

    return cfg;
}

void LanBridgeAudioProcessor::applyNetworkSettings(const juce::String& host, int port,
                                                   const juce::String& streamName,
                                                   const juce::String& psk) {
    const bool isTx = apvts.getRawParameterValue("mode")->load() < 0.5f;
    {
        std::lock_guard<std::mutex> lock(settingsMutex_);
        targetHost_ = host.trim().isNotEmpty() ? host.trim() : "239.255.10.10";
        targetPort_ = juce::jlimit(1024, 65535, port);
        const auto trimmedName = streamName.trim();
        streamName_ = isTx ? (trimmedName.isNotEmpty() ? trimmedName : "Reaper Master") : trimmedName;
        pskKey_ = psk.trim();
        apvts.state.setProperty("targetHost", targetHost_, nullptr);
        apvts.state.setProperty("targetPort", targetPort_, nullptr);
        apvts.state.setProperty("streamName", streamName_, nullptr);
        apvts.state.setProperty("pskKey", pskKey_, nullptr);
    }

    if (wantRunning_.load(std::memory_order_relaxed)) {
        startStream();
    }
}

void LanBridgeAudioProcessor::applyPreset(int presetIndex, bool restartIfRunning) {
    auto setChoice = [this](const juce::String& id, int idx) {
        if (auto* param = dynamic_cast<juce::RangedAudioParameter*>(apvts.getParameter(id))) {
            param->beginChangeGesture();
            param->setValueNotifyingHost(param->convertTo0to1(static_cast<float>(idx)));
            param->endChangeGesture();
        }
    };
    auto setBool = [this](const juce::String& id, bool val) {
        if (auto* param = apvts.getParameter(id)) {
            param->beginChangeGesture();
            param->setValueNotifyingHost(val ? 1.0f : 0.0f);
            param->endChangeGesture();
        }
    };
    auto setInt = [this](const juce::String& id, int val) {
        if (auto* param = dynamic_cast<juce::RangedAudioParameter*>(apvts.getParameter(id))) {
            param->beginChangeGesture();
            param->setValueNotifyingHost(param->convertTo0to1(static_cast<float>(val)));
            param->endChangeGesture();
        }
    };

    switch (presetIndex) {
        case 0: // Wired 1 Gbps (PCM24, 64 smp, jitter 1, multicast)
            setChoice("codec", 0);
            setChoice("buffer", 1);
            setChoice("jitter", 1);
            setChoice("channels", 1);
            setChoice("transport", 0);
            setBool("fec", false);
            setBool("asrc", true);
            setBool("dscp", true);
            break;
        case 1: // Wi-Fi Lossless (FLAC L1, 128 smp, jitter 3, multicast)
            setChoice("codec", 2);
            setInt("flacLevel", 1);
            setChoice("buffer", 2);
            setChoice("jitter", 3);
            setChoice("channels", 1);
            setChoice("transport", 0);
            setBool("fec", true);
            setBool("asrc", true);
            setBool("dscp", true);
            break;
        case 2: // Opus 256 kbps (Opus, 128 smp, jitter 2, unicast)
            setChoice("codec", 3);
            setInt("bitrate", 256);
            setChoice("buffer", 2);
            setChoice("jitter", 2);
            setChoice("channels", 1);
            setChoice("transport", 1);
            setBool("fec", true);
            setBool("asrc", true);
            setBool("dscp", true);
            break;
        case 3: // 4-Channel Studio (PCM16, 128 smp, jitter 2, 4ch, multicast)
            setChoice("codec", 1);
            setChoice("buffer", 2);
            setChoice("jitter", 2);
            setChoice("channels", 2);
            setChoice("transport", 0);
            setBool("fec", false);
            setBool("asrc", true);
            setBool("dscp", true);
            break;
        default:
            break;
    }

    if (restartIfRunning && wantRunning_.load(std::memory_order_relaxed)) {
        startStream();
    }
}

void LanBridgeAudioProcessor::startStream() {
    wantRunning_.store(true, std::memory_order_relaxed);
    const auto cfg = buildTransportConfig();
    const bool isTx = apvts.getRawParameterValue("mode")->load() < 0.5f;
    if (isTx)
        transport.startSender(cfg);
    else
        transport.startReceiver(cfg);
}

void LanBridgeAudioProcessor::stopStream() {
    wantRunning_.store(false, std::memory_order_relaxed);
    transport.stopTransport();
}

void LanBridgeAudioProcessor::prepareToPlay(double sampleRate, int samplesPerBlock) {
    const int hostCh = getTotalNumInputChannels() > 0 ? getTotalNumInputChannels() : getTotalNumOutputChannels();
    const int maxChannels = juce::jlimit(1, 4, hostCh);
    currentSampleRate_.store(sampleRate, std::memory_order_relaxed);
    currentChannels_.store(maxChannels, std::memory_order_relaxed);
    interleavedScratch_.assign(static_cast<size_t>((std::max)(64, samplesPerBlock) * 4 * 4), 0.0f);

    if (wantRunning_.load(std::memory_order_relaxed)) {
        startStream();
    }
}

void LanBridgeAudioProcessor::releaseResources() {
    transport.stopTransport();
}

bool LanBridgeAudioProcessor::isBusesLayoutSupported(const BusesLayout& layouts) const {
    const auto outSet = layouts.getMainOutputChannelSet();
    return layouts.getMainInputChannelSet() == outSet
        && (outSet == juce::AudioChannelSet::mono()
         || outSet == juce::AudioChannelSet::stereo()
         || outSet == juce::AudioChannelSet::quadraphonic());
}

float LanBridgeAudioProcessor::nextTestSample(int channel, int mode, double sampleRate) noexcept {
    if (mode == 1) {
        const float v = 0.25f * static_cast<float>(std::sin(testPhase_));
        if (channel == 0) {
            testPhase_ += kTwoPi * 1000.0 / sampleRate;
            if (testPhase_ >= kTwoPi) testPhase_ -= kTwoPi;
        }
        return v;
    }
    if (mode == 2) {
        const double lfo = 0.72 + 0.28 * std::sin(chordLfoPhase_);
        float acc = 0.0f;
        for (int i = 0; i < 4; ++i) {
            const float pan = (channel % 2 == 0)
                ? (i < 2 ? 1.0f : 0.45f)
                : (i < 2 ? 0.45f : 1.0f);
            acc += static_cast<float>(std::sin(chordPhases_[static_cast<size_t>(i)])) * pan;
        }
        if (channel == 0) {
            for (int i = 0; i < 4; ++i) {
                chordPhases_[static_cast<size_t>(i)] += kTwoPi * kChordFreqs[i] / sampleRate;
                if (chordPhases_[static_cast<size_t>(i)] >= kTwoPi)
                    chordPhases_[static_cast<size_t>(i)] -= kTwoPi;
            }
            chordLfoPhase_ += kTwoPi * 0.35 / sampleRate;
            if (chordLfoPhase_ >= kTwoPi) chordLfoPhase_ -= kTwoPi;
        }
        return acc * 0.08f * static_cast<float>(lfo);
    }
    return 0.0f;
}

void LanBridgeAudioProcessor::processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer&) {
    juce::ScopedNoDenormals noDenormals;

    const int numSamples = buffer.getNumSamples();
    const int numChannels = buffer.getNumChannels();
    if (numSamples <= 0 || numChannels <= 0) return;

    const int activeCh = juce::jlimit(1, juce::jmin(4, numChannels), getSelectedChannels());
    const size_t needed = static_cast<size_t>(numSamples * activeCh);
    if (interleavedScratch_.size() < needed)
        return; // Safety guard without allocating on audio thread

    const double sr = (std::max)(8000.0, currentSampleRate_.load(std::memory_order_relaxed));
    const float gainLinear = juce::Decibels::decibelsToGain(apvts.getRawParameterValue("gain")->load());
    const bool muted = apvts.getRawParameterValue("mute")->load() > 0.5f;
    const bool isTx = apvts.getRawParameterValue("mode")->load() < 0.5f;
    const int testMode = juce::jlimit(0, 2, static_cast<int>(apvts.getRawParameterValue("testSignal")->load()));

    float peakL = 0.0f, peakR = 0.0f;
    double sumLR = 0.0, sumLL = 0.0, sumRR = 0.0;

    if (isTx) {
        const bool txActive = transport.isRunning() && transport.isSender();
        const int txCh = juce::jlimit(1, juce::jmin(4, numChannels),
                                      txActive ? transport.getActiveTxChannels() : getSelectedChannels());
        const size_t txNeeded = static_cast<size_t>(numSamples * txCh);
        if (interleavedScratch_.size() < txNeeded)
            return;

        for (int s = 0; s < numSamples; ++s) {
            float l = 0.0f, r = 0.0f;
            for (int ch = 0; ch < txCh; ++ch) {
                const float raw = testMode > 0
                    ? nextTestSample(ch, testMode, sr)
                    : buffer.getSample(ch, s);
                const float v = muted ? 0.0f : raw * gainLinear;
                interleavedScratch_[static_cast<size_t>(s * txCh + ch)] = v;
                if (ch == 0) { l = v; peakL = juce::jmax(peakL, std::abs(v)); }
                if (ch == 1) { r = v; peakR = juce::jmax(peakR, std::abs(v)); }
            }
            if (txCh == 1) { r = l; peakR = peakL; }
            sumLR += static_cast<double>(l) * r;
            sumLL += static_cast<double>(l) * l;
            sumRR += static_cast<double>(r) * r;
        }
        if (txActive && transport.getActiveTxChannels() == txCh)
            transport.pushAudioInterleaved(interleavedScratch_.data(), numSamples, txCh);
    } else {
        const int rxCh = juce::jlimit(1, 4, transport.getLastRxChannels());
        const size_t rxNeeded = static_cast<size_t>(numSamples * rxCh);
        if (interleavedScratch_.size() < rxNeeded)
            return;

        if (transport.isRunning() && !transport.isSender())
            transport.pullAudioInterleaved(interleavedScratch_.data(), numSamples, rxCh);
        else
            std::fill_n(interleavedScratch_.begin(), rxNeeded, 0.0f);

        for (int s = 0; s < numSamples; ++s) {
            float l = 0.0f, r = 0.0f;
            for (int ch = 0; ch < numChannels; ++ch) {
                const int srcCh = ch < rxCh ? ch : (rxCh == 1 ? 0 : ch % rxCh);
                const float raw = testMode > 0
                    ? nextTestSample(ch, testMode, sr)
                    : interleavedScratch_[static_cast<size_t>(s * rxCh + srcCh)];
                const float v = muted ? 0.0f : raw * gainLinear;
                buffer.setSample(ch, s, v);
                if (ch == 0) { l = v; peakL = juce::jmax(peakL, std::abs(v)); }
                if (ch == 1) { r = v; peakR = juce::jmax(peakR, std::abs(v)); }
            }
            if (numChannels == 1) { r = l; peakR = peakL; }
            sumLR += static_cast<double>(l) * r;
            sumLL += static_cast<double>(l) * l;
            sumRR += static_cast<double>(r) * r;
        }
    }

    const double denom = std::sqrt(sumLL * sumRR);
    const float corr = denom > 1e-9 ? static_cast<float>(sumLR / denom) : 1.0f;

    meterPeakL.store(peakL, std::memory_order_relaxed);
    meterPeakR.store(peakR, std::memory_order_relaxed);
    meterCorrelation.store(corr, std::memory_order_relaxed);
}

juce::AudioProcessorEditor* LanBridgeAudioProcessor::createEditor() {
    return new LanBridgeAudioProcessorEditor(*this);
}

void LanBridgeAudioProcessor::getStateInformation(juce::MemoryBlock& destData) {
    if (auto xml = apvts.copyState().createXml())
        copyXmlToBinary(*xml, destData);
}

void LanBridgeAudioProcessor::setStateInformation(const void* data, int sizeInBytes) {
    if (auto xml = getXmlFromBinary(data, sizeInBytes)) {
        apvts.replaceState(juce::ValueTree::fromXml(*xml));
        std::lock_guard<std::mutex> lock(settingsMutex_);
        if (apvts.state.hasProperty("targetHost"))
            targetHost_ = apvts.state.getProperty("targetHost").toString();
        if (apvts.state.hasProperty("targetPort"))
            targetPort_ = static_cast<int>(apvts.state.getProperty("targetPort"));
        if (apvts.state.hasProperty("streamName"))
            streamName_ = apvts.state.getProperty("streamName").toString();
        if (apvts.state.hasProperty("pskKey"))
            pskKey_ = apvts.state.getProperty("pskKey").toString();
    }
    if (wantRunning_.load(std::memory_order_relaxed)) {
        startStream();
    }
}

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter() {
    return new LanBridgeAudioProcessor();
}
