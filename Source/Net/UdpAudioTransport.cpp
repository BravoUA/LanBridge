#include "UdpAudioTransport.h"
#include <cstring>

#if defined(_WIN32)
  #ifndef NOMINMAX
    #define NOMINMAX
  #endif
  #include <winsock2.h>
  #include <ws2tcpip.h>
#else
  #include <sys/socket.h>
  #include <netinet/in.h>
  #include <arpa/inet.h>
#endif

namespace lanbridge {

UdpAudioTransport::UdpAudioTransport()
    : juce::Thread("LanBridgeNetWorker"),
      ringBuffer_(kRingCapacitySamples * 4, 0.0f) {}

UdpAudioTransport::~UdpAudioTransport() {
    stopTransport();
}

void UdpAudioTransport::startSender(const juce::String& targetHost, uint16_t port,
                                    const CodecSettings& codec, bool enableDscpQoS,
                                    const char* pskOrNull) {
    stopTransport();
    targetHost_ = targetHost;
    port_ = port;
    isSender_ = true;
    codec_.configure(codec);
    cipher_.setPassphrase(pskOrNull);
    fifo_.reset();
    sequence_ = 0;
    timestamp_ = 0;
    lastBeaconMs_ = 0;

    socket_.bindToPort(0);
    if (enableDscpQoS) {
        const int tos = 0xB8; // DSCP EF (46) for real-time audio priority
        setsockopt(socket_.getRawSocketHandle(), IPPROTO_IP, IP_TOS,
                   reinterpret_cast<const char*>(&tos), sizeof(tos));
    }

    active_.store(true);
    startThread(juce::Thread::Priority::highest);
}

void UdpAudioTransport::startReceiver(const juce::String& bindHost, uint16_t port,
                                      int jitterPackets, const char* pskOrNull) {
    stopTransport();
    targetHost_ = bindHost;
    port_ = port;
    isSender_ = false;
    jitterPackets_ = jitterPackets;
    cipher_.setPassphrase(pskOrNull);
    drift_.prepare(2, 64 * (std::max)(1, jitterPackets));
    fifo_.reset();
    lastRxSequence_ = 0;

    socket_.bindToPort(port);
    discoverySocket_.setEnablePortReuse(true);
    discoverySocket_.bindToPort(kDiscoveryPort);

    active_.store(true);
    startThread(juce::Thread::Priority::highest);
}

void UdpAudioTransport::stopTransport() {
    active_.store(false);
    signalThreadShouldExit();
    socket_.shutdown();
    discoverySocket_.shutdown();
    stopThread(500);
}

void UdpAudioTransport::pushAudioInterleaved(const float* data, int numFrames, int numChannels) noexcept {
    const int needed = numFrames * numChannels;
    const auto scope = fifo_.write(needed);
    if (scope.blockSize1 + scope.blockSize2 < needed) {
        overruns_.fetch_add(1, std::memory_order_relaxed);
        return;
    }
    std::memcpy(ringBuffer_.data() + scope.startIndex1, data, static_cast<size_t>(scope.blockSize1) * sizeof(float));
    if (scope.blockSize2 > 0) {
        std::memcpy(ringBuffer_.data() + scope.startIndex2,
                    data + scope.blockSize1,
                    static_cast<size_t>(scope.blockSize2) * sizeof(float));
    }
}

int UdpAudioTransport::pullAudioInterleaved(float* dst, int numFrames, int numChannels) noexcept {
    const int needed = numFrames * numChannels;
    const auto scope = fifo_.read(needed);
    const int got = scope.blockSize1 + scope.blockSize2;
    if (scope.blockSize1 > 0) {
        std::memcpy(dst, ringBuffer_.data() + scope.startIndex1, static_cast<size_t>(scope.blockSize1) * sizeof(float));
    }
    if (scope.blockSize2 > 0) {
        std::memcpy(dst + scope.blockSize1, ringBuffer_.data() + scope.startIndex2, static_cast<size_t>(scope.blockSize2) * sizeof(float));
    }
    if (got < needed) {
        std::memset(dst + got, 0, static_cast<size_t>(needed - got) * sizeof(float));
    }
    return got / numChannels;
}

void UdpAudioTransport::run() {
    std::vector<uint8_t> packet(sizeof(FrameHeader) + kMaxUdpPayload + PacketCipher::kTagBytes, 0);
    std::vector<float> scratch(1024 * 4, 0.0f);
    std::vector<float> resampled(1024 * 4, 0.0f);
    const int framesPerPacket = 64;

    while (!threadShouldExit() && active_.load()) {
        if (isSender_) {
            const auto& settings = codec_.getSettings();
            const int samplesNeeded = framesPerPacket * settings.channels;

            // Periodic LAN auto-discovery beacon (every 2 seconds)
            const int64_t now = juce::Time::currentTimeMillis();
            if (true && now - lastBeaconMs_ > 2000) {
                discovery_.sendBeacon("Reaper Master", port_, settings.codec, settings.channels, settings.sampleRate);
                lastBeaconMs_ = now;
            }

            if (fifo_.getNumReady() < samplesNeeded) {
                wait(1);
                continue;
            }

            pullAudioInterleaved(scratch.data(), framesPerPacket, settings.channels);

            size_t encodedBytes = codec_.encode(
                scratch.data(), framesPerPacket,
                packet.data() + sizeof(FrameHeader),
                kMaxUdpPayload
            );

            if (encodedBytes > 0) {
                uint8_t flags = 0;
                if (cipher_.isEnabled()) {
                    encodedBytes = cipher_.seal(packet.data() + sizeof(FrameHeader), encodedBytes, sequence_);
                    flags |= static_cast<uint8_t>(PacketFlags::Encrypted);
                }

                FrameHeader hdr {};
                hdr.magic = kMagic;
                hdr.version = kProtocolVersion;
                hdr.codec = static_cast<uint8_t>(settings.codec);
                hdr.channels = settings.channels;
                hdr.flags = flags;
                hdr.sequence = sequence_++;
                hdr.timestamp = timestamp_;
                hdr.sampleRate = settings.sampleRate;
                hdr.numFrames = static_cast<uint16_t>(framesPerPacket);
                hdr.payloadBytes = static_cast<uint16_t>(encodedBytes);
                timestamp_ += static_cast<uint32_t>(framesPerPacket);

                std::memcpy(packet.data(), &hdr, sizeof(FrameHeader));
                socket_.write(targetHost_, port_, packet.data(),
                              static_cast<int>(sizeof(FrameHeader) + encodedBytes));
                packetsTransferred_.fetch_add(1, std::memory_order_relaxed);
            }
        } else {
            if (true) {
                discovery_.poll(discoverySocket_);
            }
            if (!socket_.waitUntilReady(true, 10)) continue;
            const int received = socket_.read(packet.data(), static_cast<int>(packet.size()), false);
            if (received < static_cast<int>(sizeof(FrameHeader))) continue;

            FrameHeader hdr {};
            std::memcpy(&hdr, packet.data(), sizeof(FrameHeader));
            if (!isHeaderValid(hdr)) continue;

            // Sequence gap tracking + Opus PLC trigger
            if (lastRxSequence_ > 0 && hdr.sequence > lastRxSequence_ + 1) {
                const uint32_t lost = hdr.sequence - lastRxSequence_ - 1;
                droppedPackets_.fetch_add(lost, std::memory_order_relaxed);
                if (static_cast<CodecId>(hdr.codec) == CodecId::Opus) {
                    const int plcFrames = codec_.decode(nullptr, 0, CodecId::Opus, scratch.data(), hdr.numFrames, true);
                    if (plcFrames > 0) pushAudioInterleaved(scratch.data(), plcFrames, hdr.channels);
                }
            }
            lastRxSequence_ = hdr.sequence;

            size_t payloadLen = hdr.payloadBytes;
            if ((hdr.flags & static_cast<uint8_t>(PacketFlags::Encrypted)) != 0) {
                if (!cipher_.open(packet.data() + sizeof(FrameHeader), hdr.payloadBytes, hdr.sequence, payloadLen)) {
                    continue; // Invalid PSK tag — drop spoofed packet
                }
            }

            const int decoded = codec_.decode(
                packet.data() + sizeof(FrameHeader),
                payloadLen,
                static_cast<CodecId>(hdr.codec),
                scratch.data(),
                hdr.numFrames,
                false
            );
            if (decoded > 0) {
                if (true) {
                    drift_.updateControl(fifo_.getNumReady() / hdr.channels);
                    const int outFrames = drift_.process(scratch.data(), decoded, resampled.data(), decoded + 8);
                    pushAudioInterleaved(resampled.data(), outFrames, hdr.channels);
                } else {
                    pushAudioInterleaved(scratch.data(), decoded, hdr.channels);
                }
                packetsTransferred_.fetch_add(1, std::memory_order_relaxed);
            }
        }
    }
}

} // namespace lanbridge
