#include "PluginProcessor.h"
#include "PluginEditor.h"
#include <algorithm>
#include <cmath>

namespace {
constexpr double kTwoPi = 6.28318530717958647692;
constexpr double kChordFreqs[4] = { 261.63, 329.63, 392.00, 493.88 }; // Cmaj7
constexpr int kChannelTable[7] = { 1, 2, 4, 8, 18, 24, 32 };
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
    systemCaptureStreaming_.store(false, std::memory_order_release);
    multiCaptureStreaming_.store(false, std::memory_order_release);
    systemCapture_.stop();
    multiCapture_.stop();
    transport.stopTransport();
}

juce::AudioProcessorValueTreeState::ParameterLayout LanBridgeAudioProcessor::createParams() {
    std::vector<std::unique_ptr<juce::RangedAudioParameter>> p;
    p.push_back(std::make_unique<juce::AudioParameterChoice>("mode", "Mode",
        juce::StringArray { "TX Sender", "RX Receiver" }, 0));
    p.push_back(std::make_unique<juce::AudioParameterChoice>("transport", "Transport",
        juce::StringArray { "Multicast", "Unicast", "RTP / AES67" }, 0));
    p.push_back(std::make_unique<juce::AudioParameterChoice>("codec", "Codec",
        juce::StringArray { "PCM 24-bit", "PCM 16-bit", "FLAC", "Opus", "ADPCM 4:1", "Mu-Law 8-bit" }, 0));
    p.push_back(std::make_unique<juce::AudioParameterChoice>("buffer", "Buffer Samples",
        juce::StringArray { "32", "64", "128", "256", "512", "1024" }, 2));
    p.push_back(std::make_unique<juce::AudioParameterChoice>("jitter", "Jitter Packets",
        juce::StringArray { "0", "1", "2", "3", "4", "6", "8", "12" }, 3));
    p.push_back(std::make_unique<juce::AudioParameterChoice>("channels", "Channels",
        juce::StringArray { "1 ch", "2 ch", "4 ch", "8 ch", "18 ch (XR18)", "24 ch", "32 ch" }, 1));
    p.push_back(std::make_unique<juce::AudioParameterInt>("bitrate", "Opus Bitrate (kbps)",
        32, 512, 128));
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
    p.push_back(std::make_unique<juce::AudioParameterBool>("systemAudio", "PC System Audio Loopback", false));
    p.push_back(std::make_unique<juce::AudioParameterBool>("multiCapture", "Direct 18ch XR18 Capture", false));
    return { p.begin(), p.end() };
}

int LanBridgeAudioProcessor::getSelectedBufferSamples() const {
    static constexpr int kSizes[] = { 32, 64, 128, 256, 512, 1024 };
    const int idx = juce::jlimit(0, 5, static_cast<int>(apvts.getRawParameterValue("buffer")->load()));
    return kSizes[idx];
}

int LanBridgeAudioProcessor::getSelectedJitterPackets() const {
    static constexpr int kCounts[] = { 0, 1, 2, 3, 4, 6, 8, 12 };
    const int idx = juce::jlimit(0, 7, static_cast<int>(apvts.getRawParameterValue("jitter")->load()));
    return kCounts[idx];
}

int LanBridgeAudioProcessor::getSelectedChannels() const {
    const int idx = juce::jlimit(0, 6, static_cast<int>(apvts.getRawParameterValue("channels")->load()));
    return kChannelTable[idx];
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

double LanBridgeAudioProcessor::getCurrentSampleRate() const noexcept {
    if (multiCaptureStreaming_.load(std::memory_order_relaxed))
        return static_cast<double>(multiCapture_.getSampleRate());
    if (systemCaptureStreaming_.load(std::memory_order_relaxed))
        return static_cast<double>(systemCapture_.getSampleRate());
    return currentSampleRate_.load(std::memory_order_relaxed);
}

int LanBridgeAudioProcessor::getHostChannels() const noexcept {
    if (multiCaptureStreaming_.load(std::memory_order_relaxed))
        return multiCapture_.getChannels();
    if (systemCaptureStreaming_.load(std::memory_order_relaxed))
        return systemCapture_.getChannels();
    return currentChannels_.load(std::memory_order_relaxed);
}

LanBridgeMetrics LanBridgeAudioProcessor::getStreamMetrics() const {
    LanBridgeMetrics m;
    const double sr = (std::max)(8000.0, getCurrentSampleRate());
    const int buf = getSelectedBufferSamples();
    const int jit = getSelectedJitterPackets();
    const int codecIdx = juce::jlimit(0, 5, static_cast<int>(apvts.getRawParameterValue("codec")->load()));
    const int transportIdx = getSelectedTransportMode();
    const int opusKbps = juce::jlimit(32, 512, static_cast<int>(apvts.getRawParameterValue("bitrate")->load()));
    const bool fec = apvts.getRawParameterValue("fec")->load() > 0.5f;
    const bool asrc = apvts.getRawParameterValue("asrc")->load() > 0.5f;

    m.requestedChannels = multiCaptureStreaming_.load(std::memory_order_relaxed)
        ? multiCapture_.getChannels()
        : (systemCaptureStreaming_.load(std::memory_order_relaxed)
            ? systemCapture_.getChannels()
            : getSelectedChannels());
    m.activeChannels = juce::jlimit(1, juce::jmax(1, getHostChannels()), m.requestedChannels);

    m.bufferMs = static_cast<float>((buf / sr) * 1000.0);
    m.codecMs = (codecIdx == 3 && m.activeChannels <= 2) ? 2.5f : 0.0f;
    m.networkMs = transportIdx == 1 ? 0.35f : 0.45f;
    m.jitterMs = m.bufferMs * static_cast<float>(jit);
    m.totalMs = m.bufferMs + m.codecMs + m.networkMs + m.jitterMs;

    const bool opusSupportedRate = (std::abs(sr - 8000.0) < 50.0)
                                || (std::abs(sr - 12000.0) < 50.0)
                                || (std::abs(sr - 16000.0) < 50.0)
                                || (std::abs(sr - 24000.0) < 50.0)
                                || (std::abs(sr - 48000.0) < 50.0);
    const bool opusWillFallback = (codecIdx == 3) && (!opusSupportedRate || m.activeChannels > 2);
    const int effectiveCodecIdx = opusWillFallback ? 0 : codecIdx;

    const bool enc = transport.isEncryptionEnabled() || getPskKey().isNotEmpty();

    if (m.activeChannels > 4) {
        // Protocol v4 chunked phase-locked stream (e.g. 18ch XR18 MixToPC)
        m.isChunkedV4 = true;
        const int bytesPerSampleFrame = (effectiveCodecIdx == 1 ? 2 : (effectiveCodecIdx == 5 ? 1 : 3)) * m.activeChannels;
        const int maxSafeFrames = juce::jlimit(32, 512, static_cast<int>(lanbridge::kMaxFramePayload) / juce::jmax(1, bytesPerSampleFrame));
        const int effFrames = juce::jmin(buf, maxSafeFrames);
        int payloadBytes = effFrames * bytesPerSampleFrame;
        if (effectiveCodecIdx == 4) {
            payloadBytes = m.activeChannels * 4 + (((effFrames - 1) * m.activeChannels + 1) >> 1);
        }

        const int chunkStride = enc ? (lanbridge::kMaxChunkPayload - lanbridge::PacketCipher::kTagBytes)
                                    : lanbridge::kMaxChunkPayload;
        const int chunks = (std::max)(1, (payloadBytes + chunkStride - 1) / chunkStride);
        const int chunkWireOverhead = (32 + 28) + (enc ? 16 : 0); // v4 hdr + IP/UDP (+ optional tag)
        const int maxSingleChunkPayload = (std::min)(chunkStride, payloadBytes);
        const int totalFrameWireBytes = payloadBytes + chunks * chunkWireOverhead;

        m.chunksPerFrame = chunks;
        m.packetsPerSec = static_cast<float>(sr / static_cast<double>(effFrames));
        m.bytesPerPacket = maxSingleChunkPayload + chunkWireOverhead;
        m.wireKbps = static_cast<float>((totalFrameWireBytes * 8.0 * m.packetsPerSec) / 1000.0);
        m.mtuSafe = m.bytesPerPacket <= 1472;
        m.opusRateWarning = (codecIdx == 3);
        m.asrcOff = !asrc;
        return m;
    }

    const int headerBytes = (transportIdx == 2 ? 56 : 52) + (enc ? 16 : 0);
    const int maxPlain = enc ? 1420 : 1436;

    int effFrames = buf;
    if (effectiveCodecIdx == 0 || effectiveCodecIdx == 2) {
        effFrames = juce::jlimit(32, buf, maxPlain / juce::jmax(1, m.activeChannels * 3));
    } else if (effectiveCodecIdx == 1) {
        effFrames = juce::jlimit(32, buf, maxPlain / juce::jmax(1, m.activeChannels * 2));
    } else if (effectiveCodecIdx == 4) {
        const int hdr = m.activeChannels * 4;
        const int avail = juce::jmax(0, maxPlain - hdr);
        effFrames = juce::jlimit(32, buf, (avail * 2) / juce::jmax(1, m.activeChannels) + 1);
    } else if (effectiveCodecIdx == 5) {
        effFrames = juce::jlimit(32, buf, maxPlain / juce::jmax(1, m.activeChannels));
    }
    m.packetsPerSec = static_cast<float>(sr / static_cast<double>(effFrames));

    int payloadBytes = 0;
    if (effectiveCodecIdx == 0 || effectiveCodecIdx == 2) {
        payloadBytes = effFrames * m.activeChannels * 3;
    } else if (effectiveCodecIdx == 1) {
        payloadBytes = effFrames * m.activeChannels * 2;
    } else if (effectiveCodecIdx == 4) {
        payloadBytes = m.activeChannels * 4 + (((effFrames - 1) * m.activeChannels + 1) >> 1);
    } else if (effectiveCodecIdx == 5) {
        payloadBytes = effFrames * m.activeChannels;
    } else {
        const double opusBps = static_cast<double>(opusKbps) * 1000.0 * (std::max)(1.0, static_cast<double>(m.activeChannels) / 2.0);
        payloadBytes = static_cast<int>(std::ceil(opusBps / 8.0 / m.packetsPerSec));
    }

    const double fecKbps = (fec && effectiveCodecIdx == 3) ? (static_cast<double>(opusKbps) * 0.12) : 0.0;
    m.bytesPerPacket = headerBytes + payloadBytes;
    m.wireKbps = static_cast<float>((m.bytesPerPacket * 8.0 * m.packetsPerSec) / 1000.0 + fecKbps);
    m.mtuSafe = m.bytesPerPacket <= 1472;
    m.opusRateWarning = (codecIdx == 3) && !opusSupportedRate;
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

    const int codecIdx = juce::jlimit(0, 5, static_cast<int>(apvts.getRawParameterValue("codec")->load()));
    const int reqCh = getSelectedChannels();
    const int hostCh = juce::jmax(1, currentChannels_.load(std::memory_order_relaxed));
    cfg.codec.codec = static_cast<lanbridge::CodecId>(codecIdx);
    cfg.codec.sampleRate = static_cast<uint32_t>(currentSampleRate_.load(std::memory_order_relaxed));
    cfg.codec.channels = static_cast<uint8_t>(juce::jlimit(1, juce::jmin(static_cast<int>(lanbridge::kMaxChannels), hostCh), reqCh));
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
        case 0: // Wired 1 Gbps Stereo (PCToOBS — v3 OBS-compatible)
            setChoice("codec", 0);
            setChoice("buffer", 1);
            setChoice("jitter", 1);
            setChoice("channels", 1);
            setChoice("transport", 0);
            setBool("fec", false);
            setBool("asrc", true);
            setBool("dscp", true);
            setBool("multiCapture", false);
            break;
        case 1: // Wi-Fi Rescue (ADPCM 4:1, 512 smp, jitter 6, Unicast)
            setChoice("codec", 4);
            setChoice("buffer", 4);
            setChoice("jitter", 5);
            setChoice("channels", 1);
            setChoice("transport", 1);
            setBool("fec", false);
            setBool("asrc", true);
            setBool("dscp", true);
            setBool("multiCapture", false);
            break;
        case 2: // Opus 128 kbps @ 48 kHz (Unicast)
            setChoice("codec", 3);
            setInt("bitrate", 128);
            setChoice("buffer", 3);
            setChoice("jitter", 4);
            setChoice("channels", 1);
            setChoice("transport", 1);
            setBool("fec", true);
            setBool("asrc", true);
            setBool("dscp", true);
            setBool("multiCapture", false);
            break;
        case 3: // XR18 18-Channel Phase-Locked (MixToPC — v4 chunked over 1 Gbps LAN)
            setChoice("codec", 0);
            setChoice("buffer", 2);
            setChoice("jitter", 2);
            setChoice("channels", 4); // 18 ch (XR18)
            setChoice("transport", 0);
            setBool("fec", false);
            setBool("asrc", true);
            setBool("dscp", true);
            setBool("systemAudio", false);
            if (isStandaloneApp())
                setBool("multiCapture", true);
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

    // Always tear down external capture threads BEFORE stopping/restarting transport
    // to guarantee strict single-producer access to UdpAudioTransport's FIFO.
    systemCaptureStreaming_.store(false, std::memory_order_release);
    multiCaptureStreaming_.store(false, std::memory_order_release);
    systemCapture_.stop();
    multiCapture_.stop();

    auto cfg = buildTransportConfig();
    const bool isTx = apvts.getRawParameterValue("mode")->load() < 0.5f;
    const bool wantMultiCapture = isTx
        && isStandaloneApp()
        && (apvts.getRawParameterValue("multiCapture")->load() > 0.5f);
    const bool wantSysAudio = isTx
        && !wantMultiCapture
        && isStandaloneApp()
        && lanbridge::SystemAudioCapture::isSupported()
        && (apvts.getRawParameterValue("systemAudio")->load() > 0.5f);

    if (wantMultiCapture) {
        uint32_t devSr = static_cast<uint32_t>((std::max)(8000.0, currentSampleRate_.load(std::memory_order_relaxed)));
        int devCh = getSelectedChannels();
        const int reqCh = (std::max)(1, (std::min)(static_cast<int>(lanbridge::kMaxChannels), devCh));

        const bool started = multiCapture_.start([this, devSr](const float* data, int numFrames, int numChannels) {
            if (!multiCaptureStreaming_.load(std::memory_order_acquire)
                || !transport.isRunning() || !transport.isSender())
                return;

            const size_t total = static_cast<size_t>(numFrames * numChannels);
            if (multiScratch_.size() < total) return;

            const float gainLinear = juce::Decibels::decibelsToGain(apvts.getRawParameterValue("gain")->load());
            const bool muted = apvts.getRawParameterValue("mute")->load() > 0.5f;
            const int testMode = juce::jlimit(0, 2, static_cast<int>(apvts.getRawParameterValue("testSignal")->load()));
            const double sr = static_cast<double>(multiCapture_.getSampleRate() > 0 ? multiCapture_.getSampleRate() : devSr);

            float peakL = 0.0f, peakR = 0.0f;
            double sumLR = 0.0, sumLL = 0.0, sumRR = 0.0;

            for (int s = 0; s < numFrames; ++s) {
                float l = 0.0f, r = 0.0f;
                for (int ch = 0; ch < numChannels; ++ch) {
                    const float raw = testMode > 0
                        ? nextTestSample(ch, testMode, sr)
                        : data[static_cast<size_t>(s * numChannels + ch)];
                    const float v = muted ? 0.0f : raw * gainLinear;
                    multiScratch_[static_cast<size_t>(s * numChannels + ch)] = v;
                    if ((ch % 2) == 0) peakL = juce::jmax(peakL, std::abs(v));
                    else               peakR = juce::jmax(peakR, std::abs(v));
                    if (ch == 0) l = v;
                    if (ch == 1) r = v;
                }
                if (numChannels == 1) { r = l; peakR = peakL; }
                sumLR += static_cast<double>(l) * r;
                sumLL += static_cast<double>(l) * l;
                sumRR += static_cast<double>(r) * r;
            }

            transport.pushAudioInterleaved(multiScratch_.data(), numFrames, numChannels);

            const double denom = std::sqrt(sumLL * sumRR);
            const float corr = denom > 1e-9 ? static_cast<float>(sumLR / denom) : 1.0f;
            meterPeakL.store(peakL, std::memory_order_relaxed);
            meterPeakR.store(peakR, std::memory_order_relaxed);
            meterCorrelation.store(corr, std::memory_order_relaxed);
        }, reqCh, devSr, devCh);

        if (started) {
            cfg.codec.sampleRate = devSr;
            cfg.codec.channels = static_cast<uint8_t>(juce::jlimit(1, static_cast<int>(lanbridge::kMaxChannels), devCh));
            multiScratch_.assign(static_cast<size_t>(4096 * devCh), 0.0f);
            transport.startSender(cfg);
            multiCaptureStreaming_.store(true, std::memory_order_release);
            return;
        }
        // Fallback: keep transport running cleanly so UI shows the exact capture error
        transport.startSender(cfg);
        return;
    }

    if (wantSysAudio) {
        uint32_t sysSr = static_cast<uint32_t>((std::max)(8000.0, currentSampleRate_.load(std::memory_order_relaxed)));
        int sysCh = 2;
        if (systemCapture_.probeFormat(sysSr, sysCh)) {
            cfg.codec.sampleRate = sysSr;
            cfg.codec.channels = static_cast<uint8_t>(juce::jlimit(1, 2, sysCh));
            sysAudioScratch_.assign(static_cast<size_t>(1024 * sysCh), 0.0f);

            transport.startSender(cfg);
            systemCaptureStreaming_.store(true, std::memory_order_release);

            systemCapture_.start([this, sysSr](const float* data, int numFrames, int numChannels) {
                if (!systemCaptureStreaming_.load(std::memory_order_acquire)
                    || !transport.isRunning() || !transport.isSender())
                    return;

                const size_t total = static_cast<size_t>(numFrames * numChannels);
                if (sysAudioScratch_.size() < total) return;

                const float gainLinear = juce::Decibels::decibelsToGain(apvts.getRawParameterValue("gain")->load());
                const bool muted = apvts.getRawParameterValue("mute")->load() > 0.5f;
                const int testMode = juce::jlimit(0, 2, static_cast<int>(apvts.getRawParameterValue("testSignal")->load()));
                const double sr = static_cast<double>(sysSr);

                float peakL = 0.0f, peakR = 0.0f;
                double sumLR = 0.0, sumLL = 0.0, sumRR = 0.0;

                for (int s = 0; s < numFrames; ++s) {
                    float l = 0.0f, r = 0.0f;
                    for (int ch = 0; ch < numChannels; ++ch) {
                        const float raw = testMode > 0
                            ? nextTestSample(ch, testMode, sr)
                            : data[static_cast<size_t>(s * numChannels + ch)];
                        const float v = muted ? 0.0f : raw * gainLinear;
                        sysAudioScratch_[static_cast<size_t>(s * numChannels + ch)] = v;
                        if (ch == 0) { l = v; peakL = juce::jmax(peakL, std::abs(v)); }
                        if (ch == 1) { r = v; peakR = juce::jmax(peakR, std::abs(v)); }
                    }
                    if (numChannels == 1) { r = l; peakR = peakL; }
                    sumLR += static_cast<double>(l) * r;
                    sumLL += static_cast<double>(l) * l;
                    sumRR += static_cast<double>(r) * r;
                }

                transport.pushAudioInterleaved(sysAudioScratch_.data(), numFrames, numChannels);

                const double denom = std::sqrt(sumLL * sumRR);
                const float corr = denom > 1e-9 ? static_cast<float>(sumLR / denom) : 1.0f;
                meterPeakL.store(peakL, std::memory_order_relaxed);
                meterPeakR.store(peakR, std::memory_order_relaxed);
                meterCorrelation.store(corr, std::memory_order_relaxed);
            }, sysSr, sysCh);
            return;
        }
    }

    if (isTx)
        transport.startSender(cfg);
    else
        transport.startReceiver(cfg);
}

void LanBridgeAudioProcessor::stopStream() {
    wantRunning_.store(false, std::memory_order_relaxed);
    systemCaptureStreaming_.store(false, std::memory_order_release);
    multiCaptureStreaming_.store(false, std::memory_order_release);
    systemCapture_.stop();
    multiCapture_.stop();
    transport.stopTransport();
}

void LanBridgeAudioProcessor::prepareToPlay(double sampleRate, int samplesPerBlock) {
    const int hostCh = getTotalNumInputChannels() > 0 ? getTotalNumInputChannels() : getTotalNumOutputChannels();
    const int maxChannels = juce::jlimit(1, static_cast<int>(lanbridge::kMaxChannels), hostCh);
    currentSampleRate_.store(sampleRate, std::memory_order_relaxed);
    currentChannels_.store(maxChannels, std::memory_order_relaxed);
    interleavedScratch_.assign(
        static_cast<size_t>((std::max)(64, samplesPerBlock) * 4) * static_cast<size_t>(lanbridge::kMaxChannels),
        0.0f);

    if (wantRunning_.load(std::memory_order_relaxed)) {
        startStream();
    }
}

void LanBridgeAudioProcessor::releaseResources() {
    systemCaptureStreaming_.store(false, std::memory_order_release);
    multiCaptureStreaming_.store(false, std::memory_order_release);
    systemCapture_.stop();
    multiCapture_.stop();
    transport.stopTransport();
}

bool LanBridgeAudioProcessor::isBusesLayoutSupported(const BusesLayout& layouts) const {
    const auto outSet = layouts.getMainOutputChannelSet();
    if (layouts.getMainInputChannelSet() != outSet)
        return false;
    if (outSet == juce::AudioChannelSet::mono()
        || outSet == juce::AudioChannelSet::stereo()
        || outSet == juce::AudioChannelSet::quadraphonic())
        return true;
    return outSet.isDiscreteLayout()
        && outSet.size() >= 1
        && outSet.size() <= static_cast<int>(lanbridge::kMaxChannels);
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

    const double sr = (std::max)(8000.0, currentSampleRate_.load(std::memory_order_relaxed));
    const float gainLinear = juce::Decibels::decibelsToGain(apvts.getRawParameterValue("gain")->load());
    const bool muted = apvts.getRawParameterValue("mute")->load() > 0.5f;
    const bool isTx = apvts.getRawParameterValue("mode")->load() < 0.5f;
    const int testMode = juce::jlimit(0, 2, static_cast<int>(apvts.getRawParameterValue("testSignal")->load()));

    float peakL = 0.0f, peakR = 0.0f;
    double sumLR = 0.0, sumLL = 0.0, sumRR = 0.0;

    if (isTx) {
        // When external Standalone capture (XR18 / WASAPI Loopback) is active,
        // that thread owns FIFO writes and meters exclusively. Clear host output.
        if (multiCaptureStreaming_.load(std::memory_order_acquire)
            || systemCaptureStreaming_.load(std::memory_order_acquire)) {
            buffer.clear();
            return;
        }

        const bool txActive = transport.isRunning() && transport.isSender();
        const int txCh = juce::jlimit(1, juce::jmin(static_cast<int>(lanbridge::kMaxChannels), numChannels),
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
                if ((ch % 2) == 0) peakL = juce::jmax(peakL, std::abs(v));
                else               peakR = juce::jmax(peakR, std::abs(v));
                if (ch == 0) l = v;
                if (ch == 1) r = v;
            }
            if (txCh == 1) { r = l; peakR = peakL; }
            sumLR += static_cast<double>(l) * r;
            sumLL += static_cast<double>(l) * l;
            sumRR += static_cast<double>(r) * r;
        }
        if (txActive && transport.getActiveTxChannels() == txCh)
            transport.pushAudioInterleaved(interleavedScratch_.data(), numSamples, txCh);
    } else {
        const int rxCh = juce::jlimit(1, static_cast<int>(lanbridge::kMaxChannels), transport.getLastRxChannels());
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
                if ((ch % 2) == 0) peakL = juce::jmax(peakL, std::abs(v));
                else               peakR = juce::jmax(peakR, std::abs(v));
                if (ch == 0) l = v;
                if (ch == 1) r = v;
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
