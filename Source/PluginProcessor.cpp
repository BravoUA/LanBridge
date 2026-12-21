#include "PluginProcessor.h"
#include "PluginEditor.h"
#include <algorithm>
#include <cmath>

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
    p.push_back(std::make_unique<juce::AudioParameterChoice>("codec", "Codec",
        juce::StringArray { "PCM 24-bit", "PCM 16-bit", "FLAC", "Opus" }, 0));
    p.push_back(std::make_unique<juce::AudioParameterChoice>("buffer", "Buffer Samples",
        juce::StringArray { "32", "64", "128", "256", "512" }, 1));
    p.push_back(std::make_unique<juce::AudioParameterChoice>("jitter", "Jitter Packets",
        juce::StringArray { "0", "1", "2", "3", "4", "6" }, 2));
    p.push_back(std::make_unique<juce::AudioParameterInt>("bitrate", "Opus Bitrate (kbps)",
        64, 512, 256));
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

float LanBridgeAudioProcessor::getEstimatedLatencyMs() const {
    const double sr = (std::max)(8000.0, currentSampleRate_.load(std::memory_order_relaxed));
    const int buf = getSelectedBufferSamples();
    const int jit = getSelectedJitterPackets();
    const int codecIdx = static_cast<int>(apvts.getRawParameterValue("codec")->load());
    const float bufMs = static_cast<float>((buf / sr) * 1000.0);
    const float codecMs = codecIdx == 2 ? 0.57f : (codecIdx == 3 ? 2.5f : 0.0f);
    return bufMs * static_cast<float>(1 + jit) + codecMs + 0.4f;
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

    const int codecIdx = juce::jlimit(0, 3, static_cast<int>(apvts.getRawParameterValue("codec")->load()));
    cfg.codec.codec = static_cast<lanbridge::CodecId>(codecIdx);
    cfg.codec.sampleRate = static_cast<uint32_t>(currentSampleRate_.load(std::memory_order_relaxed));
    cfg.codec.channels = static_cast<uint8_t>(juce::jlimit(1, 2, currentChannels_.load(std::memory_order_relaxed)));
    cfg.codec.opusBitrateBps = static_cast<int>(apvts.getRawParameterValue("bitrate")->load()) * 1000;
    cfg.codec.flacCompressionLevel = 1;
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
    const int maxChannels = juce::jmax(2, getTotalNumInputChannels());
    currentSampleRate_.store(sampleRate, std::memory_order_relaxed);
    currentChannels_.store(juce::jmin(maxChannels, 2), std::memory_order_relaxed);
    interleavedScratch_.assign(static_cast<size_t>(samplesPerBlock * maxChannels * 4), 0.0f);

    if (wantRunning_.load(std::memory_order_relaxed)) {
        startStream();
    }
}

void LanBridgeAudioProcessor::releaseResources() {
    transport.stopTransport();
}

bool LanBridgeAudioProcessor::isBusesLayoutSupported(const BusesLayout& layouts) const {
    return layouts.getMainInputChannelSet() == layouts.getMainOutputChannelSet()
        && (layouts.getMainOutputChannelSet() == juce::AudioChannelSet::mono()
         || layouts.getMainOutputChannelSet() == juce::AudioChannelSet::stereo());
}

void LanBridgeAudioProcessor::processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer&) {
    juce::ScopedNoDenormals noDenormals;

    const int numSamples = buffer.getNumSamples();
    const int numChannels = buffer.getNumChannels();
    if (numSamples <= 0 || numChannels <= 0) return;

    const size_t needed = static_cast<size_t>(numSamples * numChannels);
    if (interleavedScratch_.size() < needed)
        return; // Safety guard without allocating on audio thread

    const float gainLinear = juce::Decibels::decibelsToGain(apvts.getRawParameterValue("gain")->load());
    const bool muted = apvts.getRawParameterValue("mute")->load() > 0.5f;
    const bool isTx = apvts.getRawParameterValue("mode")->load() < 0.5f;

    float peakL = 0.0f, peakR = 0.0f;
    double sumLR = 0.0, sumLL = 0.0, sumRR = 0.0;

    if (isTx) {
        for (int s = 0; s < numSamples; ++s) {
            float l = 0.0f, r = 0.0f;
            for (int ch = 0; ch < numChannels; ++ch) {
                const float v = muted ? 0.0f : buffer.getSample(ch, s) * gainLinear;
                interleavedScratch_[static_cast<size_t>(s * numChannels + ch)] = v;
                if (ch == 0) { l = v; peakL = juce::jmax(peakL, std::abs(v)); }
                if (ch == 1) { r = v; peakR = juce::jmax(peakR, std::abs(v)); }
            }
            sumLR += static_cast<double>(l) * r;
            sumLL += static_cast<double>(l) * l;
            sumRR += static_cast<double>(r) * r;
        }
        if (transport.isRunning() && transport.isSender())
            transport.pushAudioInterleaved(interleavedScratch_.data(), numSamples, numChannels);
    } else {
        if (transport.isRunning() && !transport.isSender())
            transport.pullAudioInterleaved(interleavedScratch_.data(), numSamples, numChannels);
        else
            std::fill_n(interleavedScratch_.begin(), needed, 0.0f);

        for (int s = 0; s < numSamples; ++s) {
            float l = 0.0f, r = 0.0f;
            for (int ch = 0; ch < numChannels; ++ch) {
                const float v = muted ? 0.0f : interleavedScratch_[static_cast<size_t>(s * numChannels + ch)] * gainLinear;
                buffer.setSample(ch, s, v);
                if (ch == 0) { l = v; peakL = juce::jmax(peakL, std::abs(v)); }
                if (ch == 1) { r = v; peakR = juce::jmax(peakR, std::abs(v)); }
            }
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
