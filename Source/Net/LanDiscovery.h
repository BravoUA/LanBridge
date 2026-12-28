#pragma once
#include "LanProtocol.h"
#include <juce_core/juce_core.h>
#include <memory>
#include <mutex>
#include <vector>

namespace lanbridge {

struct DiscoveredStream {
    juce::String name;
    juce::String hostIp;   // Address RX must listen on (multicast group if TX is multicast, else sender IP)
    juce::String senderIp; // Actual sender PC LAN IP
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

    void sendBeacon(const juce::String& streamName, const juce::String& targetHost,
                    uint16_t streamPort, CodecId codec, uint8_t channels, uint32_t sampleRate) {
        DiscoveryBeacon beacon {};
        beacon.magic = kBeaconMagic;
        beacon.streamPort = streamPort;
        beacon.codec = static_cast<uint8_t>(codec);
        beacon.channels = channels;
        beacon.sampleRate = sampleRate;
        streamName.copyToUTF8(beacon.streamName, sizeof(beacon.streamName));
        juce::SystemStats::getComputerName().copyToUTF8(beacon.hostLabel, sizeof(beacon.hostLabel));

        const auto parts = juce::StringArray::fromTokens(targetHost.trim(), ".", "");
        if (parts.size() == 4) {
            const int o0 = parts[0].getIntValue();
            const int o1 = parts[1].getIntValue();
            const int o2 = parts[2].getIntValue();
            const int o3 = parts[3].getIntValue();
            if (o0 >= 224 && o0 <= 239 && o1 >= 0 && o1 <= 255 && o2 >= 0 && o2 <= 255 && o3 >= 0 && o3 <= 255) {
                beacon.groupIp[0] = static_cast<uint8_t>(o0);
                beacon.groupIp[1] = static_cast<uint8_t>(o1);
                beacon.groupIp[2] = static_cast<uint8_t>(o2);
                beacon.groupIp[3] = static_cast<uint8_t>(o3);
            }
        }

        if (!txSock_) {
            txSock_ = std::make_unique<juce::DatagramSocket>(true);
            txSock_->bindToPort(0);
        }
        txSock_->write("255.255.255.255", kDiscoveryPort, &beacon, sizeof(beacon));
    }

    void poll(juce::DatagramSocket& rxSock) {
        DiscoveryBeacon beacon {};
        juce::String senderIp;
        int senderPort = 0;
        const int n = rxSock.read(&beacon, sizeof(beacon), false, senderIp, senderPort);
        if (n != sizeof(beacon) || beacon.magic != kBeaconMagic) return;

        beacon.streamName[sizeof(beacon.streamName) - 1] = '\0';
        const juce::String streamName = juce::String::fromUTF8(beacon.streamName);

        juce::String targetIp = senderIp;
        if (beacon.groupIp[0] >= 224 && beacon.groupIp[0] <= 239) {
            targetIp = juce::String(beacon.groupIp[0]) + "."
                     + juce::String(beacon.groupIp[1]) + "."
                     + juce::String(beacon.groupIp[2]) + "."
                     + juce::String(beacon.groupIp[3]);
        }

        const int64_t now = juce::Time::currentTimeMillis();
        std::lock_guard<std::mutex> lock(mutex_);
        for (auto& s : streams_) {
            if (s.senderIp == senderIp && s.hostIp == targetIp && s.port == beacon.streamPort) {
                s.name = streamName;
                s.codec = static_cast<CodecId>(beacon.codec);
                s.channels = beacon.channels;
                s.sampleRate = beacon.sampleRate;
                s.lastSeenMs = now;
                return;
            }
        }
        streams_.push_back({
            streamName,
            targetIp,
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
    std::unique_ptr<juce::DatagramSocket> txSock_;
};

} // namespace lanbridge
