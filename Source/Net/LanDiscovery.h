#pragma once
#include "LanProtocol.h"
#include <juce_core/juce_core.h>
#include <mutex>
#include <vector>

namespace lanbridge {

struct DiscoveredStream {
    juce::String name;
    juce::String hostIp;
    uint16_t port = kDefaultPort;
    CodecId codec = CodecId::PCM24;
    uint8_t channels = 2;
    uint32_t sampleRate = 48000;
    int64_t lastSeenMs = 0;
};

// Zero-dependency UDP broadcast LAN discovery (replaces manual IP typing)
class LanDiscovery {
public:
    LanDiscovery() = default;

    void sendBeacon(const juce::String& streamName, uint16_t streamPort,
                    CodecId codec, uint8_t channels, uint32_t sampleRate) {
        DiscoveryBeacon beacon {};
        beacon.magic = kBeaconMagic;
        beacon.streamPort = streamPort;
        beacon.codec = static_cast<uint8_t>(codec);
        beacon.channels = channels;
        beacon.sampleRate = sampleRate;
        streamName.copyToUTF8(beacon.streamName, sizeof(beacon.streamName));
        juce::SystemStats::getComputerName().copyToUTF8(beacon.hostLabel, sizeof(beacon.hostLabel));

        juce::DatagramSocket sock(false);
        sock.setEnablePortReuse(true);
        sock.write("255.255.255.255", kDiscoveryPort, &beacon, sizeof(beacon));
    }

    void poll(juce::DatagramSocket& rxSock) {
        DiscoveryBeacon beacon {};
        juce::String senderIp;
        int senderPort = 0;
        const int n = rxSock.read(&beacon, sizeof(beacon), false, senderIp, senderPort);
        if (n != sizeof(beacon) || beacon.magic != kBeaconMagic) return;

        const int64_t now = juce::Time::currentTimeMillis();
        std::lock_guard<std::mutex> lock(mutex_);
        for (auto& s : streams_) {
            if (s.hostIp == senderIp && s.port == beacon.streamPort) {
                s.name = juce::String::fromUTF8(beacon.streamName);
                s.codec = static_cast<CodecId>(beacon.codec);
                s.channels = beacon.channels;
                s.sampleRate = beacon.sampleRate;
                s.lastSeenMs = now;
                return;
            }
        }
        streams_.push_back({
            juce::String::fromUTF8(beacon.streamName),
            senderIp,
            beacon.streamPort,
            static_cast<CodecId>(beacon.codec),
            beacon.channels,
            beacon.sampleRate,
            now
        });
    }

    std::vector<DiscoveredStream> getActiveStreams() const {
        const int64_t cutoff = juce::Time::currentTimeMillis() - 6000;
        std::lock_guard<std::mutex> lock(mutex_);
        std::vector<DiscoveredStream> out;
        for (const auto& s : streams_) {
            if (s.lastSeenMs >= cutoff) out.push_back(s);
        }
        return out;
    }

private:
    mutable std::mutex mutex_;
    std::vector<DiscoveredStream> streams_;
};

} // namespace lanbridge
