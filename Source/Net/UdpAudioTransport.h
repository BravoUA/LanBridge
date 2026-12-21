#pragma once
#include "LanProtocol.h"
#include "LanDiscovery.h"
#include "PacketCipher.h"
#include "../Codec/AudioCodec.h"
#include "../DSP/DriftCompensator.h"
#include <juce_core/juce_core.h>
#include <atomic>
#include <vector>

namespace lanbridge {

// Dedicated network worker thread decoupled from the real-time audio thread
// via a lock-free juce::AbstractFifo ring buffer, with ASRC drift compensation,
// optional FEC parity packets, LAN auto-discovery beacons, and PSK cipher.
class UdpAudioTransport : private juce::Thread {
public:
    UdpAudioTransport();
    ~UdpAudioTransport() override;

    void startSender(const juce::String& targetHost, uint16_t port,
                     const CodecSettings& codec, bool enableDscpQoS,
                     const char* pskOrNull);
    void startReceiver(const juce::String& bindHost, uint16_t port,
                       int jitterPackets, const char* pskOrNull);
    void stopTransport();

    // Real-time safe (wait-free, zero allocations)
    void pushAudioInterleaved(const float* data, int numFrames, int numChannels) noexcept;
    int  pullAudioInterleaved(float* dst, int numFrames, int numChannels) noexcept;

    uint64_t getPacketsTransferred() const noexcept { return packetsTransferred_.load(); }
    uint64_t getOverruns() const noexcept { return overruns_.load(); }
    uint64_t getDroppedPackets() const noexcept { return droppedPackets_.load(); }
    std::vector<DiscoveredStream> getDiscoveredStreams() const { return discovery_.getActiveStreams(); }

private:
    void run() override;

    static constexpr int kRingCapacitySamples = 48000;
    juce::AbstractFifo fifo_ { kRingCapacitySamples };
    std::vector<float> ringBuffer_;

    juce::DatagramSocket socket_ { false };
    juce::DatagramSocket discoverySocket_ { false };
    AudioCodec codec_;
    DriftCompensator drift_;
    PacketCipher cipher_;
    LanDiscovery discovery_;

    juce::String targetHost_ { "239.255.10.10" };
    uint16_t port_ = 49160;
    bool isSender_ = true;
    int jitterPackets_ = 2;
    uint32_t sequence_ = 0;
    uint32_t lastRxSequence_ = 0;
    uint32_t timestamp_ = 0;
    int64_t lastBeaconMs_ = 0;

    std::atomic<bool> active_ { false };
    std::atomic<uint64_t> packetsTransferred_ { 0 };
    std::atomic<uint64_t> overruns_ { 0 };
    std::atomic<uint64_t> droppedPackets_ { 0 };
};

} // namespace lanbridge
