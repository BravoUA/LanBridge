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

bool UdpAudioTransport::isMulticastIp(const juce::String& ip) {
    const auto parts = juce::StringArray::fromTokens(ip.trim(), ".", "");
    if (parts.size() != 4) return false;
    const int firstOctet = parts[0].getIntValue();
    return firstOctet >= 224 && firstOctet <= 239;
}

void UdpAudioTransport::startSender(const TransportConfig& cfg) {
    stopTransport();
    activeHost_ = cfg.host.trim().isNotEmpty() ? cfg.host.trim() : "239.255.10.10";
    streamName_ = cfg.streamName.trim().isNotEmpty() ? cfg.streamName.trim() : "Reaper Master";
    streamId_.store(hashStreamName(streamName_.toRawUTF8()), std::memory_order_relaxed);
    activePort_ = cfg.port;
    framesPerPacket_ = (std::max)(32, (std::min)(512, cfg.framesPerPacket));
    jitterPackets_ = (std::max)(0, (std::min)(8, cfg.jitterPackets));
    enableDiscovery_ = cfg.enableDiscovery;
    enableAsrc_ = cfg.enableAsrc;
    enableRtpAes67_ = cfg.enableRtpAes67;
    isSender_ = true;
    isSenderAtomic_.store(true, std::memory_order_relaxed);

    codec_.configure(cfg.codec);
    const auto trimmedPsk = cfg.psk.trim();
    cipher_.setPassphrase(trimmedPsk.isNotEmpty() ? trimmedPsk.toRawUTF8() : nullptr);
    encryptionEnabled_.store(cipher_.isEnabled(), std::memory_order_relaxed);

    fifo_.reset();
    sequence_ = 0;
    timestamp_ = 0;
    lastBeaconMs_ = 0;
    packetsTransferred_.store(0, std::memory_order_relaxed);
    bytesTransferred_.store(0, std::memory_order_relaxed);
    overruns_.store(0, std::memory_order_relaxed);
    droppedPackets_.store(0, std::memory_order_relaxed);
    ignoredPackets_.store(0, std::memory_order_relaxed);
    authFailedPackets_.store(0, std::memory_order_relaxed);

    socket_ = std::make_unique<juce::DatagramSocket>(false);
    socket_->setEnablePortReuse(true);
    socket_->bindToPort(0);

    const auto rawSock = socket_->getRawSocketHandle();
    if (rawSock >= 0) {
        if (cfg.enableDscpQoS) {
            const int tos = 0xB8; // DSCP EF (46)
#if defined(_WIN32)
            setsockopt(static_cast<SOCKET>(rawSock), IPPROTO_IP, IP_TOS,
                       reinterpret_cast<const char*>(&tos), sizeof(tos));
#else
            setsockopt(rawSock, IPPROTO_IP, IP_TOS, &tos, sizeof(tos));
#endif
        }
        // Multicast TTL=2 keeps stream strictly inside local LAN subnets
        const int ttl = 2;
        const int loop = 1;
#if defined(_WIN32)
        setsockopt(static_cast<SOCKET>(rawSock), IPPROTO_IP, IP_MULTICAST_TTL,
                   reinterpret_cast<const char*>(&ttl), sizeof(ttl));
        setsockopt(static_cast<SOCKET>(rawSock), IPPROTO_IP, IP_MULTICAST_LOOP,
                   reinterpret_cast<const char*>(&loop), sizeof(loop));
#else
        setsockopt(rawSock, IPPROTO_IP, IP_MULTICAST_TTL, &ttl, sizeof(ttl));
        setsockopt(rawSock, IPPROTO_IP, IP_MULTICAST_LOOP, &loop, sizeof(loop));
#endif
        if (isMulticastIp(activeHost_)) {
            juce::Array<juce::IPAddress> addrs;
            juce::IPAddress::findAllAddresses(addrs, false);
            juce::String chosenIp;
            for (const auto& ip : addrs) {
                const auto s = ip.toString();
                const auto parts = juce::StringArray::fromTokens(s, ".", "");
                if (parts.size() != 4) continue;
                const int o0 = parts[0].getIntValue();
                const int o1 = parts[1].getIntValue();
                if (o0 == 0 || o0 == 127 || o0 >= 224) continue;
                if (o0 == 169 && o1 == 254) continue;
                const bool isPrivate = (o0 == 192 && o1 == 168)
                                    || (o0 == 10)
                                    || (o0 == 172 && o1 >= 16 && o1 <= 31);
                if (isPrivate) { chosenIp = s; break; }
                if (chosenIp.isEmpty()) chosenIp = s;
            }
            if (chosenIp.isNotEmpty()) {
                struct in_addr ifAddr {};
                if (inet_pton(AF_INET, chosenIp.toRawUTF8(), &ifAddr) == 1) {
#if defined(_WIN32)
                    setsockopt(static_cast<SOCKET>(rawSock), IPPROTO_IP, IP_MULTICAST_IF,
                               reinterpret_cast<const char*>(&ifAddr), sizeof(ifAddr));
#else
                    setsockopt(rawSock, IPPROTO_IP, IP_MULTICAST_IF, &ifAddr, sizeof(ifAddr));
#endif
                }
            }
        }
    }

    active_.store(true, std::memory_order_relaxed);
    startThread(juce::Thread::Priority::highest);
}

void UdpAudioTransport::startReceiver(const TransportConfig& cfg) {
    stopTransport();
    activeHost_ = cfg.host.trim().isNotEmpty() ? cfg.host.trim() : "239.255.10.10";
    streamName_ = cfg.streamName.trim(); // Empty or "*" accepts any stream
    streamId_.store(hashStreamName(streamName_.toRawUTF8()), std::memory_order_relaxed);
    activePort_ = cfg.port;
    framesPerPacket_ = (std::max)(32, (std::min)(512, cfg.framesPerPacket));
    jitterPackets_ = (std::max)(0, (std::min)(8, cfg.jitterPackets));
    enableDiscovery_ = cfg.enableDiscovery;
    enableAsrc_ = cfg.enableAsrc;
    enableRtpAes67_ = cfg.enableRtpAes67;
    isSender_ = false;
    isSenderAtomic_.store(false, std::memory_order_relaxed);

    codec_.configure(cfg.codec);
    const auto trimmedPsk = cfg.psk.trim();
    cipher_.setPassphrase(trimmedPsk.isNotEmpty() ? trimmedPsk.toRawUTF8() : nullptr);
    encryptionEnabled_.store(cipher_.isEnabled(), std::memory_order_relaxed);
    drift_.prepare((std::max)(1, static_cast<int>(cfg.codec.channels)),
                   framesPerPacket_ * (std::max)(1, jitterPackets_));

    fifo_.reset();
    lastRxSequence_ = 0;
    packetsTransferred_.store(0, std::memory_order_relaxed);
    bytesTransferred_.store(0, std::memory_order_relaxed);
    overruns_.store(0, std::memory_order_relaxed);
    droppedPackets_.store(0, std::memory_order_relaxed);
    ignoredPackets_.store(0, std::memory_order_relaxed);
    authFailedPackets_.store(0, std::memory_order_relaxed);

    socket_ = std::make_unique<juce::DatagramSocket>(false);
    socket_->setEnablePortReuse(true);
    socket_->bindToPort(activePort_);

    // Join multicast group when listening on 224.0.0.0 - 239.255.255.255
    const auto rawSock = socket_->getRawSocketHandle();
    if (rawSock >= 0 && isMulticastIp(activeHost_)) {
        auto joinOnInterface = [&](uint32_t ifaceAddr) {
            struct ip_mreq mreq {};
            inet_pton(AF_INET, activeHost_.toRawUTF8(), &mreq.imr_multiaddr);
            mreq.imr_interface.s_addr = ifaceAddr;
#if defined(_WIN32)
            setsockopt(static_cast<SOCKET>(rawSock), IPPROTO_IP, IP_ADD_MEMBERSHIP,
                       reinterpret_cast<const char*>(&mreq), sizeof(mreq));
#else
            setsockopt(rawSock, IPPROTO_IP, IP_ADD_MEMBERSHIP, &mreq, sizeof(mreq));
#endif
        };

        joinOnInterface(htonl(INADDR_ANY));

        juce::Array<juce::IPAddress> addrs;
        juce::IPAddress::findAllAddresses(addrs, false);
        for (const auto& ip : addrs) {
            const auto s = ip.toString();
            const auto parts = juce::StringArray::fromTokens(s, ".", "");
            if (parts.size() != 4) continue;
            const int o0 = parts[0].getIntValue();
            const int o1 = parts[1].getIntValue();
            if (o0 == 0 || o0 == 127 || o0 >= 224) continue;
            if (o0 == 169 && o1 == 254) continue; // skip APIPA/link-local
            struct in_addr addr {};
            if (inet_pton(AF_INET, s.toRawUTF8(), &addr) == 1) {
                joinOnInterface(addr.s_addr);
            }
        }
    }

    if (enableDiscovery_) {
        discoverySocket_ = std::make_unique<juce::DatagramSocket>(false);
        discoverySocket_->setEnablePortReuse(true);
        discoverySocket_->bindToPort(kDiscoveryPort);
    }

    active_.store(true, std::memory_order_relaxed);
    startThread(juce::Thread::Priority::highest);
}

void UdpAudioTransport::stopTransport() {
    active_.store(false, std::memory_order_relaxed);
    signalThreadShouldExit();
    if (socket_) socket_->shutdown();
    if (discoverySocket_) discoverySocket_->shutdown();
    stopThread(600);
    socket_.reset();
    discoverySocket_.reset();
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
    return got / (std::max)(1, numChannels);
}

void UdpAudioTransport::run() {
    std::vector<uint8_t> packet(sizeof(FrameHeader) + kMaxUdpPayload + PacketCipher::kTagBytes, 0);
    std::vector<float> scratch(2048 * 4, 0.0f);
    std::vector<float> resampled(2048 * 4, 0.0f);

    while (!threadShouldExit() && active_.load(std::memory_order_relaxed)) {
        if (isSender_) {
            const auto& settings = codec_.getSettings();
            const int samplesNeeded = framesPerPacket_ * settings.channels;

            const int64_t now = juce::Time::currentTimeMillis();
            if (enableDiscovery_ && now - lastBeaconMs_ > 2000) {
                discovery_.sendBeacon(streamName_, activeHost_, activePort_, settings.codec, settings.channels, settings.sampleRate);
                lastBeaconMs_ = now;
            }

            if (fifo_.getNumReady() < samplesNeeded) {
                wait(1);
                continue;
            }

            pullAudioInterleaved(scratch.data(), framesPerPacket_, settings.channels);

            size_t encodedBytes = codec_.encode(
                scratch.data(), framesPerPacket_,
                packet.data() + sizeof(FrameHeader),
                kMaxUdpPayload
            );

            if (encodedBytes > 0) {
                uint8_t flags = 0;
                if (enableRtpAes67_)
                    flags |= static_cast<uint8_t>(PacketFlags::Aes67Rtp);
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
                hdr.streamId = streamId_.load(std::memory_order_relaxed);
                hdr.sequence = sequence_++;
                hdr.timestamp = timestamp_;
                hdr.sampleRate = settings.sampleRate;
                hdr.numFrames = static_cast<uint16_t>(framesPerPacket_);
                hdr.payloadBytes = static_cast<uint16_t>(encodedBytes);
                timestamp_ += static_cast<uint32_t>(framesPerPacket_);

                const int totalBytes = static_cast<int>(sizeof(FrameHeader) + encodedBytes);
                std::memcpy(packet.data(), &hdr, sizeof(FrameHeader));
                if (socket_) {
                    const int sent = socket_->write(activeHost_, activePort_, packet.data(), totalBytes);
                    if (sent > 0) {
                        packetsTransferred_.fetch_add(1, std::memory_order_relaxed);
                        bytesTransferred_.fetch_add(static_cast<uint64_t>(sent), std::memory_order_relaxed);
                    }
                }
            }
        } else {
            if (enableDiscovery_ && discoverySocket_ && discoverySocket_->waitUntilReady(true, 0)) {
                discovery_.poll(*discoverySocket_);
            }
            if (!socket_ || !socket_->waitUntilReady(true, 10)) continue;

            const int received = socket_->read(packet.data(), static_cast<int>(packet.size()), false);
            if (received < static_cast<int>(sizeof(FrameHeader))) continue;

            FrameHeader hdr {};
            std::memcpy(&hdr, packet.data(), sizeof(FrameHeader));
            if (!isHeaderValid(hdr)) continue;

            // Filter incoming audio strictly by Stream Name ID (0 = wildcard: accept any)
            const uint32_t expectedId = streamId_.load(std::memory_order_relaxed);
            if (expectedId != 0 && hdr.streamId != expectedId) {
                ignoredPackets_.fetch_add(1, std::memory_order_relaxed);
                continue;
            }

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
            const bool pktEncrypted = (hdr.flags & static_cast<uint8_t>(PacketFlags::Encrypted)) != 0;
            if (pktEncrypted != cipher_.isEnabled()) {
                authFailedPackets_.fetch_add(1, std::memory_order_relaxed);
                continue;
            }
            if (pktEncrypted) {
                if (!cipher_.open(packet.data() + sizeof(FrameHeader), hdr.payloadBytes, hdr.sequence, payloadLen)) {
                    authFailedPackets_.fetch_add(1, std::memory_order_relaxed);
                    continue;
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
                if (enableAsrc_) {
                    drift_.updateControl(fifo_.getNumReady() / (std::max)(1, static_cast<int>(hdr.channels)));
                    const int outFrames = drift_.process(scratch.data(), decoded, resampled.data(), decoded + 8);
                    pushAudioInterleaved(resampled.data(), outFrames, hdr.channels);
                } else {
                    pushAudioInterleaved(scratch.data(), decoded, hdr.channels);
                }
                packetsTransferred_.fetch_add(1, std::memory_order_relaxed);
                bytesTransferred_.fetch_add(static_cast<uint64_t>(received), std::memory_order_relaxed);
            }
        }
    }
}

} // namespace lanbridge
