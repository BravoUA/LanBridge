#pragma once
#include <cstdint>

namespace lanbridge {

static constexpr uint32_t kMagic = 0x424E414Cu; // "LANB"
static constexpr uint32_t kBeaconMagic = 0x4E43424Cu; // "LBCN" discovery beacon
static constexpr uint8_t  kProtocolVersion = 2;
static constexpr uint16_t kDefaultPort = 49160;
static constexpr uint16_t kDiscoveryPort = 49161;
static constexpr const char* kDefaultMulticast = "239.255.10.10";
static constexpr uint16_t kMaxUdpPayload = 1440; // MTU-safe with optional 16-byte AEAD tag

enum class CodecId : uint8_t {
    PCM24 = 0, // Uncompressed 24-bit signed int (Lossless)
    PCM16 = 1, // Uncompressed 16-bit signed int (Lossless)
    FLAC  = 2, // Low-latency streaming libFLAC (Lossless compressed)
    Opus  = 3, // Restricted low-delay Opus with FEC/PLC
};

enum class PacketFlags : uint8_t {
    None      = 0,
    KeyFrame  = 1 << 0,
    Muted     = 1 << 1,
    Aes67Rtp  = 1 << 2,
    FecParity = 1 << 3,
    Encrypted = 1 << 4,
};

#pragma pack(push, 1)
struct FrameHeader {
    uint32_t magic;          // kMagic ("LANB")
    uint8_t  version;        // kProtocolVersion
    uint8_t  codec;          // static_cast<uint8_t>(CodecId)
    uint8_t  channels;       // 1, 2, or 4
    uint8_t  flags;          // PacketFlags bitmask
    uint32_t sequence;       // Monotonic packet sequence number
    uint32_t timestamp;      // Sample clock timestamp (mod 2^32)
    uint32_t sampleRate;     // 44100 / 48000 / 96000
    uint16_t numFrames;      // Samples per channel in this packet
    uint16_t payloadBytes;   // Encoded payload length in bytes
};

struct DiscoveryBeacon {
    uint32_t magic;          // kBeaconMagic ("LBCN")
    uint16_t streamPort;     // UDP audio port
    uint8_t  codec;          // Active CodecId
    uint8_t  channels;       // 1, 2, or 4
    uint32_t sampleRate;     // Hz
    char     streamName[32]; // Null-terminated UTF-8 name
    char     hostLabel[24];  // Sender machine name
};
#pragma pack(pop)

static_assert(sizeof(FrameHeader) == 24, "FrameHeader must stay tightly packed (24 bytes)");
static_assert(sizeof(DiscoveryBeacon) == 68, "DiscoveryBeacon must be 68 bytes");

inline bool isHeaderValid(const FrameHeader& hdr) noexcept {
    return hdr.magic == kMagic
        && hdr.version == kProtocolVersion
        && hdr.channels >= 1 && hdr.channels <= 8
        && hdr.payloadBytes <= kMaxUdpPayload;
}

} // namespace lanbridge
