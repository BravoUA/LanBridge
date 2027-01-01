#pragma once
#include <cstdint>

namespace lanbridge {

static constexpr uint32_t kMagic = 0x424E414Cu; // "LANB"
static constexpr uint32_t kBeaconMagic = 0x4E43424Cu; // "LBCN" discovery beacon
static constexpr uint8_t  kProtocolVersion = 3;
static constexpr uint8_t  kProtocolVersionV4 = 4; // Multi-channel phase-locked chunked frame (up to 32 ch, e.g. XR18)
static constexpr uint8_t  kMaxChannels = 32;
static constexpr uint16_t kDefaultPort = 49160;
static constexpr uint16_t kDiscoveryPort = 49161;
static constexpr const char* kDefaultMulticast = "239.255.10.10";
static constexpr uint16_t kMaxUdpPayload = 1436;    // v3: MTU-safe with 28-byte header + 16-byte AEAD tag
static constexpr uint16_t kMaxChunkPayload = 1396;  // v4: MTU-safe with 32-byte header + 16-byte AEAD tag
static constexpr uint8_t  kMaxChunksPerFrame = 64;  // Fits in a uint64_t completion mask
static constexpr uint16_t kMaxFramePayload = 49152; // Up to 32 ch * 512 smp * 3 B (18 ch * 512 smp * 3 B = 27648 B)

enum class CodecId : uint8_t {
    PCM24 = 0, // Uncompressed 24-bit signed int (Lossless)
    PCM16 = 1, // Uncompressed 16-bit signed int (Lossless)
    FLAC  = 2, // Low-latency streaming (currently emits lossless PCM24 for cross-plugin compatibility)
    Opus  = 3, // Restricted low-delay Opus with FEC/PLC (8/12/16/24/48 kHz, 1-2 ch)
    Adpcm = 4, // Fast packet-independent IMA-ADPCM 4:1
    MuLaw = 5, // Fast ITU-T G.711 mu-law 8-bit
};

enum class PacketFlags : uint8_t {
    None      = 0,
    KeyFrame  = 1 << 0,
    Muted     = 1 << 1,
    Aes67Rtp  = 1 << 2,
    FecParity = 1 << 3,
    Encrypted = 1 << 4,
};

// Case-insensitive FNV-1a 32-bit hash for routing/filtering by Stream Name.
// Returns 0 for empty string or "*" (wildcard: receiver accepts any stream).
inline uint32_t hashStreamName(const char* name) noexcept {
    if (name == nullptr) return 0;
    while (*name == ' ' || *name == '\t') ++name;
    if (*name == '\0' || (name[0] == '*' && (name[1] == '\0' || name[1] == ' ')))
        return 0;

    uint32_t hash = 2166136261u;
    for (const unsigned char* p = reinterpret_cast<const unsigned char*>(name); *p != 0; ++p) {
        unsigned char c = *p;
        if (c >= 'A' && c <= 'Z') c = static_cast<unsigned char>(c + 32);
        hash ^= static_cast<uint32_t>(c);
        hash *= 16777619u;
    }
    // Never return 0 for a real named stream
    return hash == 0 ? 1u : hash;
}

#pragma pack(push, 1)
// Protocol v3 (28 bytes): used for 1/2/4-channel streams (e.g. PCToOBS — 100% obs-lanbridge compatible)
struct FrameHeader {
    uint32_t magic;          // kMagic ("LANB")
    uint8_t  version;        // kProtocolVersion (3)
    uint8_t  codec;          // static_cast<uint8_t>(CodecId)
    uint8_t  channels;       // 1, 2, or 4
    uint8_t  flags;          // PacketFlags bitmask
    uint32_t streamId;       // FNV-1a hash of Stream Name (0 = wildcard)
    uint32_t sequence;       // Monotonic packet sequence number
    uint32_t timestamp;      // Sample clock timestamp (mod 2^32)
    uint32_t sampleRate;     // 44100 / 48000 / 96000
    uint16_t numFrames;      // Samples per channel in this packet
    uint16_t payloadBytes;   // Encoded payload length in bytes
};

// Protocol v4 (32 bytes): used for >4-channel streams (e.g. 18ch MixToPC from Behringer X AIR XR18).
// All chunks of the same audio frame share identical sequence & timestamp for exact phase coherence.
struct FrameHeaderV4 {
    uint32_t magic;             // kMagic ("LANB")
    uint8_t  version;           // kProtocolVersionV4 (4)
    uint8_t  codec;             // static_cast<uint8_t>(CodecId)
    uint8_t  channels;          // 1..32 (e.g. 18 for XR18)
    uint8_t  flags;             // PacketFlags bitmask
    uint32_t streamId;          // FNV-1a hash of Stream Name (0 = wildcard)
    uint32_t sequence;          // Monotonic FRAME sequence number (shared across all chunks of a frame)
    uint32_t timestamp;         // Sample clock timestamp (mod 2^32)
    uint32_t sampleRate;        // 44100 / 48000 / 96000
    uint16_t numFrames;         // Total samples per channel in the complete frame
    uint16_t payloadBytes;      // Byte length of THIS chunk's payload (includes 16B tag if encrypted)
    uint8_t  chunkIndex;        // 0 .. chunkCount - 1
    uint8_t  chunkCount;        // Total chunks in this frame (1..64)
    uint16_t totalPayloadBytes; // Total unencrypted encoded payload length across all chunks
};

struct DiscoveryBeacon {
    uint32_t magic;          // kBeaconMagic ("LBCN")
    uint16_t streamPort;     // UDP audio port
    uint8_t  codec;          // Active CodecId
    uint8_t  channels;       // 1..32
    uint32_t sampleRate;     // Hz
    char     streamName[32]; // Null-terminated UTF-8 name
    char     hostLabel[20];  // Sender machine name
    uint8_t  groupIp[4];     // Multicast destination IPv4 (0.0.0.0 = unicast sender IP)
};
#pragma pack(pop)

static_assert(sizeof(FrameHeader) == 28, "FrameHeader must stay tightly packed (28 bytes)");
static_assert(sizeof(FrameHeaderV4) == 32, "FrameHeaderV4 must stay tightly packed (32 bytes)");
static_assert(sizeof(DiscoveryBeacon) == 68, "DiscoveryBeacon must be 68 bytes");

inline bool isHeaderValid(const FrameHeader& hdr) noexcept {
    return hdr.magic == kMagic
        && hdr.version == kProtocolVersion
        && hdr.channels >= 1 && hdr.channels <= 4
        && hdr.sampleRate >= 8000 && hdr.sampleRate <= 192000
        && hdr.numFrames >= 1 && hdr.numFrames <= 1024
        && hdr.payloadBytes <= (kMaxUdpPayload + 16);
}

inline bool isHeaderValidV4(const FrameHeaderV4& hdr) noexcept {
    return hdr.magic == kMagic
        && hdr.version == kProtocolVersionV4
        && hdr.channels >= 1 && hdr.channels <= kMaxChannels
        && hdr.sampleRate >= 8000 && hdr.sampleRate <= 192000
        && hdr.numFrames >= 1 && hdr.numFrames <= 1024
        && hdr.chunkCount >= 1 && hdr.chunkCount <= kMaxChunksPerFrame
        && hdr.chunkIndex < hdr.chunkCount
        && hdr.payloadBytes >= 1 && hdr.payloadBytes <= (kMaxChunkPayload + 16)
        && hdr.totalPayloadBytes >= 1 && hdr.totalPayloadBytes <= kMaxFramePayload;
}

} // namespace lanbridge
