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
  #include <cerrno>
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

int UdpAudioTransport::computeEffectiveTxFrames(const TransportConfig& cfg) noexcept {
    int requested = (std::max)(32, (std::min)(1024, cfg.framesPerPacket));
    const int ch = (std::max)(1, (std::min)(4, static_cast<int>(cfg.codec.channels)));

    if (cfg.codec.codec == CodecId::Opus) {
        const int opusFrames = AudioCodec::quantizeOpusFrames(requested, cfg.codec.sampleRate);
        if (opusFrames > 0 && ch <= 2)
            return opusFrames;
    }

    // Clamp frame count strictly inside MTU-safe payload (leaving room for PSK auth tag)
    const size_t maxPlain = cfg.psk.trim().isNotEmpty()
        ? (kMaxUdpPayload - PacketCipher::kTagBytes)
        : kMaxUdpPayload;

    int maxSafeFrames = 32;
    if (cfg.codec.codec == CodecId::Adpcm) {
        const size_t headerBytes = static_cast<size_t>(ch) * 4;
        const size_t availBytes = maxPlain > headerBytes ? (maxPlain - headerBytes) : 0;
        const size_t availNibbles = availBytes * 2;
        maxSafeFrames = (std::max)(32, static_cast<int>(availNibbles / static_cast<size_t>(ch)) + 1);
    } else if (cfg.codec.codec == CodecId::MuLaw) {
        maxSafeFrames = (std::max)(32, static_cast<int>(maxPlain) / (std::max)(1, ch));
    } else {
        const int bytesPerFrame = (cfg.codec.codec == CodecId::PCM16 ? 2 : 3) * ch;
        maxSafeFrames = (std::max)(32, static_cast<int>(maxPlain) / (std::max)(1, bytesPerFrame));
    }
    return (std::min)(requested, (std::min)(1024, maxSafeFrames));
}

void UdpAudioTransport::resetJitterBuffer() noexcept {
    for (auto& slot : jitterRing_) slot.valid = false;
    jitterPrimed_ = false;
    hasRxSeq_ = false;
    nextPlaySeq_ = 0;
    highestRxSeq_ = 0;
    jitterCount_ = 0;
}

void UdpAudioTransport::startSender(const TransportConfig& cfg) {
    stopTransport();
    activeHost_ = cfg.host.trim().isNotEmpty() ? cfg.host.trim() : "239.255.10.10";
    streamName_ = cfg.streamName.trim().isNotEmpty() ? cfg.streamName.trim() : "Reaper Master";
    streamId_.store(hashStreamName(streamName_.toRawUTF8()), std::memory_order_relaxed);
    activePort_ = cfg.port;
    framesPerPacket_ = computeEffectiveTxFrames(cfg);
    jitterPackets_ = (std::max)(0, (std::min)(16, cfg.jitterPackets));
    enableDiscovery_ = cfg.enableDiscovery;
    enableAsrc_ = cfg.enableAsrc;
    enableRtpAes67_ = cfg.enableRtpAes67;
    isSender_ = true;
    isSenderAtomic_.store(true, std::memory_order_relaxed);

    codec_.configure(cfg.codec);
    const int safeTxCh = (std::max)(1, (std::min)(4, static_cast<int>(codec_.getSettings().channels)));
    activeTxChannels_.store(safeTxCh, std::memory_order_relaxed);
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
    reorderedPackets_.store(0, std::memory_order_relaxed);
    ignoredPackets_.store(0, std::memory_order_relaxed);
    authFailedPackets_.store(0, std::memory_order_relaxed);
    sendErrors_.store(0, std::memory_order_relaxed);
    lastSocketError_.store(0, std::memory_order_relaxed);

    socket_ = std::make_unique<juce::DatagramSocket>(false);
    socket_->setEnablePortReuse(true);
    const bool bound = socket_->bindToPort(0);
    bindOk_.store(bound, std::memory_order_relaxed);
    if (!bound) {
#if defined(_WIN32)
        lastSocketError_.store(WSAGetLastError(), std::memory_order_relaxed);
#else
        lastSocketError_.store(errno, std::memory_order_relaxed);
#endif
    }

    const auto rawSock = socket_->getRawSocketHandle();
    if (rawSock >= 0) {
        const int bufBytes = 262144;
#if defined(_WIN32)
        setsockopt(static_cast<SOCKET>(rawSock), SOL_SOCKET, SO_SNDBUF,
                   reinterpret_cast<const char*>(&bufBytes), sizeof(bufBytes));
#else
        setsockopt(rawSock, SOL_SOCKET, SO_SNDBUF, &bufBytes, sizeof(bufBytes));
#endif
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
    framesPerPacket_ = (std::max)(32, (std::min)(1024, cfg.framesPerPacket));
    jitterPackets_ = (std::max)(0, (std::min)(16, cfg.jitterPackets));
    enableDiscovery_ = cfg.enableDiscovery;
    enableAsrc_ = cfg.enableAsrc;
    enableRtpAes67_ = cfg.enableRtpAes67;
    isSender_ = false;
    isSenderAtomic_.store(false, std::memory_order_relaxed);

    codec_.configure(cfg.codec);
    const auto trimmedPsk = cfg.psk.trim();
    cipher_.setPassphrase(trimmedPsk.isNotEmpty() ? trimmedPsk.toRawUTF8() : nullptr);
    encryptionEnabled_.store(cipher_.isEnabled(), std::memory_order_relaxed);
    lastPlayoutCh_ = (std::max)(static_cast<uint8_t>(1), (std::min)(static_cast<uint8_t>(4), cfg.codec.channels));
    lastRxChannels_.store(lastPlayoutCh_, std::memory_order_relaxed);
    drift_.prepare(lastPlayoutCh_, framesPerPacket_ * (std::max)(2, jitterPackets_ + 1));

    fifo_.reset();
    resetJitterBuffer();
    packetsTransferred_.store(0, std::memory_order_relaxed);
    bytesTransferred_.store(0, std::memory_order_relaxed);
    overruns_.store(0, std::memory_order_relaxed);
    droppedPackets_.store(0, std::memory_order_relaxed);
    reorderedPackets_.store(0, std::memory_order_relaxed);
    ignoredPackets_.store(0, std::memory_order_relaxed);
    authFailedPackets_.store(0, std::memory_order_relaxed);
    sendErrors_.store(0, std::memory_order_relaxed);
    lastSocketError_.store(0, std::memory_order_relaxed);

    socket_ = std::make_unique<juce::DatagramSocket>(false);
    socket_->setEnablePortReuse(true);
    const bool bound = socket_->bindToPort(activePort_);
    bindOk_.store(bound, std::memory_order_relaxed);
    if (!bound) {
#if defined(_WIN32)
        lastSocketError_.store(WSAGetLastError(), std::memory_order_relaxed);
#else
        lastSocketError_.store(errno, std::memory_order_relaxed);
#endif
    }

    const auto rawSock = socket_->getRawSocketHandle();
    if (rawSock >= 0) {
        const int bufBytes = 262144;
#if defined(_WIN32)
        setsockopt(static_cast<SOCKET>(rawSock), SOL_SOCKET, SO_RCVBUF,
                   reinterpret_cast<const char*>(&bufBytes), sizeof(bufBytes));
#else
        setsockopt(rawSock, SOL_SOCKET, SO_RCVBUF, &bufBytes, sizeof(bufBytes));
#endif
    }

    // Join multicast group when listening on 224.0.0.0 - 239.255.255.255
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

void UdpAudioTransport::decodeAndPush(const JitterSlot* slot, uint32_t /*expectedSeq*/,
                                      std::vector<float>& scratch, std::vector<float>& resampled) {
    if (slot != nullptr) {
        // Re-sync FIFO & ASRC cleanly whenever incoming packet channel count changes
        if (slot->channels != lastPlayoutCh_) {
            lastPlayoutCh_ = slot->channels;
            lastRxChannels_.store(lastPlayoutCh_, std::memory_order_relaxed);
            fifo_.reset();
            drift_.prepare(lastPlayoutCh_, (std::max)(64, static_cast<int>(slot->numFrames)) * (std::max)(2, jitterPackets_ + 1));
        }
        lastPlayoutRate_ = slot->sampleRate;
        lastPlayoutCodec_ = slot->codec;
        lastPlayoutFrames_ = slot->numFrames;

        const int decoded = codec_.decode(
            slot->payload.data(),
            slot->payloadBytes,
            static_cast<CodecId>(slot->codec),
            slot->sampleRate,
            slot->channels,
            scratch.data(),
            slot->numFrames,
            false
        );
        if (decoded > 0) {
            if (enableAsrc_) {
                drift_.updateControl(fifo_.getNumReady() / (std::max)(1, static_cast<int>(slot->channels)));
                const int outFrames = drift_.process(scratch.data(), decoded, resampled.data(), decoded + 8);
                if (outFrames > 0)
                    pushAudioInterleaved(resampled.data(), outFrames, slot->channels);
            } else {
                pushAudioInterleaved(scratch.data(), decoded, slot->channels);
            }
        }
    } else {
        // Genuine packet loss after jitter window expires -> PLC (Opus) or silence concealment
        droppedPackets_.fetch_add(1, std::memory_order_relaxed);
        const int plcMax = (std::max)(1, static_cast<int>(lastPlayoutFrames_));
        if (static_cast<CodecId>(lastPlayoutCodec_) == CodecId::Opus) {
            const int plcFrames = codec_.decode(
                nullptr, 0, CodecId::Opus,
                lastPlayoutRate_, lastPlayoutCh_,
                scratch.data(), plcMax, true
            );
            if (plcFrames > 0) {
                pushAudioInterleaved(scratch.data(), plcFrames, lastPlayoutCh_);
            }
        }
    }
}

void UdpAudioTransport::flushReadyJitter(std::vector<float>& scratch, std::vector<float>& resampled, bool forceDrain) {
    const int targetDepth = (std::max)(0, (std::min)(static_cast<int>(kJitterSlots) - 2, jitterPackets_));
    if (!jitterPrimed_) {
        if (!forceDrain && jitterCount_ <= targetDepth)
            return;
        jitterPrimed_ = true;
    }

    while (jitterCount_ > 0 || forceDrain) {
        auto& slot = jitterRing_[static_cast<size_t>(nextPlaySeq_) % kJitterSlots];
        if (slot.valid && slot.seq == nextPlaySeq_) {
            slot.valid = false;
            --jitterCount_;
            decodeAndPush(&slot, nextPlaySeq_, scratch, resampled);
            ++nextPlaySeq_;
            continue;
        }
        // Only treat head as genuinely lost when buffered ahead past jitter window
        if (jitterCount_ > targetDepth || forceDrain) {
            decodeAndPush(nullptr, nextPlaySeq_, scratch, resampled);
            ++nextPlaySeq_;
            if (jitterCount_ == 0) break;
            continue;
        }
        break;
    }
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

            CodecId actualCodec = settings.codec;
            const size_t maxPlain = cipher_.isEnabled()
                ? (kMaxUdpPayload - PacketCipher::kTagBytes)
                : kMaxUdpPayload;
            size_t encodedBytes = codec_.encode(
                scratch.data(), framesPerPacket_,
                packet.data() + sizeof(FrameHeader),
                maxPlain,
                actualCodec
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
                hdr.codec = static_cast<uint8_t>(actualCodec);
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
                    } else {
                        sendErrors_.fetch_add(1, std::memory_order_relaxed);
#if defined(_WIN32)
                        lastSocketError_.store(WSAGetLastError(), std::memory_order_relaxed);
#else
                        lastSocketError_.store(errno, std::memory_order_relaxed);
#endif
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
            if (static_cast<size_t>(received) < sizeof(FrameHeader) + hdr.payloadBytes) continue;

            // Filter incoming audio strictly by Stream Name ID (0 = wildcard: accept any)
            const uint32_t expectedId = streamId_.load(std::memory_order_relaxed);
            if (expectedId != 0 && hdr.streamId != expectedId) {
                ignoredPackets_.fetch_add(1, std::memory_order_relaxed);
                continue;
            }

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

            packetsTransferred_.fetch_add(1, std::memory_order_relaxed);
            bytesTransferred_.fetch_add(static_cast<uint64_t>(received), std::memory_order_relaxed);

            // Fast path when jitter == 0: play immediately, suppress duplicates (resync on TX restart)
            if (jitterPackets_ == 0) {
                if (hasRxSeq_) {
                    const int32_t diff = static_cast<int32_t>(hdr.sequence - nextPlaySeq_);
                    const bool txRestart = (hdr.sequence < 4 && nextPlaySeq_ > 16);
                    if (diff < 0 && diff > -64 && !txRestart) continue; // late or duplicate
                    if (diff > 0 && diff < 64) {
                        droppedPackets_.fetch_add(static_cast<uint64_t>(diff), std::memory_order_relaxed);
                    }
                }
                hasRxSeq_ = true;
                nextPlaySeq_ = hdr.sequence + 1;

                JitterSlot direct {};
                if (payloadLen > direct.payload.size()) continue;
                direct.valid = true;
                direct.seq = hdr.sequence;
                direct.sampleRate = hdr.sampleRate;
                direct.numFrames = hdr.numFrames;
                direct.payloadBytes = static_cast<uint16_t>(payloadLen);
                direct.codec = hdr.codec;
                direct.channels = hdr.channels;
                std::memcpy(direct.payload.data(), packet.data() + sizeof(FrameHeader), payloadLen);
                decodeAndPush(&direct, hdr.sequence, scratch, resampled);
                continue;
            }

            if (!hasRxSeq_) {
                hasRxSeq_ = true;
                nextPlaySeq_ = hdr.sequence;
                highestRxSeq_ = hdr.sequence;
                jitterPrimed_ = false;
                jitterCount_ = 0;
            }

            const int32_t delta = static_cast<int32_t>(hdr.sequence - nextPlaySeq_);
            const bool txRestart = (hdr.sequence < 4 && nextPlaySeq_ > 16);
            // Resync cleanly on sender restart or massive jump
            if (delta < -64 || delta > 64 || txRestart) {
                resetJitterBuffer();
                hasRxSeq_ = true;
                nextPlaySeq_ = hdr.sequence;
                highestRxSeq_ = hdr.sequence;
            } else if (delta < 0) {
                // Late or duplicate packet (already played or superseded)
                continue;
            }

            const bool isTrulyOutOfOrder = static_cast<int32_t>(hdr.sequence - highestRxSeq_) < 0;
            if (!isTrulyOutOfOrder)
                highestRxSeq_ = hdr.sequence;

            // If packet arrives beyond the jitter ring horizon, advance playout to make room
            while (static_cast<int32_t>(hdr.sequence - nextPlaySeq_) >= static_cast<int32_t>(kJitterSlots)) {
                auto& head = jitterRing_[static_cast<size_t>(nextPlaySeq_) % kJitterSlots];
                if (head.valid && head.seq == nextPlaySeq_) {
                    head.valid = false;
                    --jitterCount_;
                    decodeAndPush(&head, nextPlaySeq_, scratch, resampled);
                } else {
                    decodeAndPush(nullptr, nextPlaySeq_, scratch, resampled);
                }
                ++nextPlaySeq_;
            }

            auto& slot = jitterRing_[static_cast<size_t>(hdr.sequence) % kJitterSlots];
            if (slot.valid && slot.seq == hdr.sequence)
                continue; // duplicate packet

            if (isTrulyOutOfOrder)
                reorderedPackets_.fetch_add(1, std::memory_order_relaxed);

            if (payloadLen > slot.payload.size()) continue;
            if (!slot.valid) ++jitterCount_;
            slot.valid = true;
            slot.seq = hdr.sequence;
            slot.sampleRate = hdr.sampleRate;
            slot.numFrames = hdr.numFrames;
            slot.payloadBytes = static_cast<uint16_t>(payloadLen);
            slot.codec = hdr.codec;
            slot.channels = hdr.channels;
            std::memcpy(slot.payload.data(), packet.data() + sizeof(FrameHeader), payloadLen);

            flushReadyJitter(scratch, resampled, false);
        }
    }
}

} // namespace lanbridge
