#pragma once
#include "LanProtocol.h"
#include "LanDiscovery.h"
#include "PacketCipher.h"
#include "../Codec/AudioCodec.h"
#include "../DSP/DriftCompensator.h"
#include <juce_core/juce_core.h>
#include <array>
#include <atomic>
#include <memory>
#include <vector>

namespace lanbridge {

struct TransportConfig {
    juce::String host { "239.255.10.10" };
    juce::String streamName { "Reaper Master" };
    uint16_t port = kDefaultPort;
    int framesPerPacket = 64;
    int jitterPackets = 2;
    bool enableDscpQoS = true;
    bool enableDiscovery = true;
    bool enableAsrc = true;
    bool enableRtpAes67 = false;
    CodecSettings codec;
    juce::String psk;
};

// Dedicated network worker thread decoupled from the real-time audio thread
// via a lock-free juce::AbstractFifo ring buffer, with multicast join,
// 16-slot sequence-reordering jitter buffer, continuous ASRC drift compensation,
// FEC/PLC, LAN auto-discovery beacons, and PSK cipher.
class UdpAudioTransport : private juce::Thread {
public:
    UdpAudioTransport();
    ~UdpAudioTransport() override;

    void startSender(const TransportConfig& cfg);
    void startReceiver(const TransportConfig& cfg);
    void stopTransport();

    // Real-time safe (wait-free, zero allocations)
    void pushAudioInterleaved(const float* data, int numFrames, int numChannels) noexcept;
    int  pullAudioInterleaved(float* dst, int numFrames, int numChannels) noexcept;

    bool isRunning() const noexcept { return active_.load(std::memory_order_relaxed); }
    bool isSender() const noexcept { return isSenderAtomic_.load(std::memory_order_relaxed); }
    uint64_t getPacketsTransferred() const noexcept { return packetsTransferred_.load(std::memory_order_relaxed); }
    uint64_t getBytesTransferred() const noexcept { return bytesTransferred_.load(std::memory_order_relaxed); }
    uint64_t getOverruns() const noexcept { return overruns_.load(std::memory_order_relaxed); }
    uint64_t getDroppedPackets() const noexcept { return droppedPackets_.load(std::memory_order_relaxed); }
    uint64_t getReorderedPackets() const noexcept { return reorderedPackets_.load(std::memory_order_relaxed); }
    uint64_t getIgnoredPackets() const noexcept { return ignoredPackets_.load(std::memory_order_relaxed); }
    uint64_t getAuthFailedPackets() const noexcept { return authFailedPackets_.load(std::memory_order_relaxed); }
    uint64_t getSendErrors() const noexcept { return sendErrors_.load(std::memory_order_relaxed); }
    bool isBindOk() const noexcept { return bindOk_.load(std::memory_order_relaxed); }
    int getLastSocketError() const noexcept { return lastSocketError_.load(std::memory_order_relaxed); }
    bool isEncryptionEnabled() const noexcept { return encryptionEnabled_.load(std::memory_order_relaxed); }
    uint32_t getActiveStreamId() const noexcept { return streamId_.load(std::memory_order_relaxed); }
    int getLastRxChannels() const noexcept { return lastRxChannels_.load(std::memory_order_relaxed); }
    int getActiveTxChannels() const noexcept { return activeTxChannels_.load(std::memory_order_relaxed); }
    int getActiveProtocolVersion() const noexcept { return activeProtocolVersion_.load(std::memory_order_relaxed); }
    int getFifoReadySamples() const noexcept { return fifo_.getNumReady(); }
    int getFifoCapacitySamples() const noexcept { return kRingCapacitySamples; }
    juce::String getActiveHost() const { return activeHost_; }
    uint16_t getActivePort() const noexcept { return activePort_; }
    int getActiveFramesPerPacket() const noexcept { return framesPerPacket_; }
    std::vector<DiscoveredStream> getDiscoveredStreams() const { return discovery_.getActiveStreams(); }

private:
    struct JitterSlot {
        bool valid = false;
        uint32_t seq = 0;
        uint32_t sampleRate = 48000;
        uint16_t numFrames = 0;
        uint16_t payloadBytes = 0;
        uint8_t codec = 0;
        uint8_t channels = 2;
        std::vector<uint8_t> payload;
    };

    struct ReassemblySlot {
        bool inUse = false;
        uint32_t seq = 0;
        uint32_t sampleRate = 48000;
        uint16_t numFrames = 0;
        uint16_t totalPayloadBytes = 0;
        uint8_t codec = 0;
        uint8_t channels = 2;
        uint8_t chunkCount = 1;
        uint64_t receivedMask = 0;
        std::vector<uint8_t> data;
    };

    void run() override;
    void resetJitterBuffer() noexcept;
    void submitCompleteFrame(uint32_t seq, uint32_t sampleRate, uint16_t numFrames,
                             uint8_t codec, uint8_t channels,
                             const uint8_t* payloadData, size_t payloadLen,
                             std::vector<float>& scratch, std::vector<float>& resampled);
    void flushReadyJitter(std::vector<float>& scratch, std::vector<float>& resampled, bool forceDrain);
    void decodeAndPush(const JitterSlot* slot, uint32_t expectedSeq,
                       std::vector<float>& scratch, std::vector<float>& resampled);
    static bool isMulticastIp(const juce::String& ip);
    static int computeEffectiveTxFrames(const TransportConfig& cfg) noexcept;

    static constexpr int kRingCapacitySamples = 48000 * 8; // 384k floats (~444 ms @ 18ch 48kHz)
    static constexpr size_t kJitterSlots = 24;
    static constexpr size_t kReassemblySlots = 6;

    juce::AbstractFifo fifo_ { kRingCapacitySamples };
    std::vector<float> ringBuffer_;

    std::unique_ptr<juce::DatagramSocket> socket_;
    std::unique_ptr<juce::DatagramSocket> discoverySocket_;
    AudioCodec codec_;
    DriftCompensator drift_;
    PacketCipher cipher_;
    LanDiscovery discovery_;

    std::array<JitterSlot, kJitterSlots> jitterRing_ {};
    std::array<ReassemblySlot, kReassemblySlots> reassembly_ {};
    bool jitterPrimed_ = false;
    bool hasRxSeq_ = false;
    uint32_t nextPlaySeq_ = 0;
    uint32_t highestRxSeq_ = 0;
    int jitterCount_ = 0;
    uint32_t lastPlayoutRate_ = 48000;
    uint8_t lastPlayoutCh_ = 2;
    uint8_t lastPlayoutCodec_ = 0;
    uint16_t lastPlayoutFrames_ = 64;

    juce::String activeHost_ { "239.255.10.10" };
    juce::String streamName_ { "Reaper Master" };
    uint16_t activePort_ = kDefaultPort;
    int framesPerPacket_ = 64;
    int jitterPackets_ = 2;
    bool enableDiscovery_ = true;
    bool enableAsrc_ = true;
    bool enableRtpAes67_ = false;
    bool isSender_ = true;

    uint32_t sequence_ = 0;
    uint32_t timestamp_ = 0;
    int64_t lastBeaconMs_ = 0;

    std::atomic<bool> active_ { false };
    std::atomic<bool> isSenderAtomic_ { true };
    std::atomic<bool> encryptionEnabled_ { false };
    std::atomic<uint32_t> streamId_ { 0 };
    std::atomic<int> lastRxChannels_ { 2 };
    std::atomic<int> activeTxChannels_ { 2 };
    std::atomic<int> activeProtocolVersion_ { 3 };
    std::atomic<uint64_t> packetsTransferred_ { 0 };
    std::atomic<uint64_t> bytesTransferred_ { 0 };
    std::atomic<uint64_t> overruns_ { 0 };
    std::atomic<uint64_t> droppedPackets_ { 0 };
    std::atomic<uint64_t> reorderedPackets_ { 0 };
    std::atomic<uint64_t> ignoredPackets_ { 0 };
    std::atomic<uint64_t> authFailedPackets_ { 0 };
    std::atomic<uint64_t> sendErrors_ { 0 };
    std::atomic<bool> bindOk_ { true };
    std::atomic<int> lastSocketError_ { 0 };
};

} // namespace lanbridge
