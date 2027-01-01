import { PluginConfig, CODEC_SPECS } from '../types/pluginConfig';

export interface GeneratedFile {
  path: string;
  language: 'cmake' | 'cpp' | 'c' | 'yaml' | 'markdown' | 'json';
  category: 'build' | 'dsp' | 'network' | 'obs' | 'ci' | 'docs';
  summary: string;
  content: string;
}

function sanitizeId(name: string): string {
  return name.replace(/[^a-zA-Z0-9]/g, '') || 'LanBridge';
}

function pluginCode4(name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9]/g, '').padEnd(4, 'X');
  return clean.slice(0, 4);
}

function codecEnumValue(codec: PluginConfig['codec']): string {
  switch (codec) {
    case 'pcm24':
      return 'CodecId::PCM24';
    case 'pcm16':
      return 'CodecId::PCM16';
    case 'flac':
      return 'CodecId::FLAC';
    case 'opus':
      return 'CodecId::Opus';
  }
}

export function generateRepositoryFiles(config: PluginConfig): GeneratedFile[] {
  const targetName = sanitizeId(config.pluginName);
  const pluginCode = pluginCode4(config.pluginName);
  const manufCode = pluginCode4(config.manufacturer);
  const spec = CODEC_SPECS[config.codec];

  const formatList: string[] = [];
  if (config.formats.vst3) formatList.push('VST3');
  if (config.formats.au) formatList.push('AU');
  if (config.formats.standalone) formatList.push('Standalone');
  if (formatList.length === 0) formatList.push('VST3');

  const cmakeLists = `cmake_minimum_required(VERSION 3.22)
project(${targetName} VERSION ${config.version} LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)
set(CMAKE_OSX_ARCHITECTURES "arm64;x86_64" CACHE STRING "macOS universal binary")

option(BUILD_OBS_PLUGIN "Build native OBS Studio audio source plugin" ${config.formats.obsSource ? 'ON' : 'OFF'})
option(ENABLE_FLAC "Enable low-latency libFLAC lossless codec" ON)
option(ENABLE_OPUS "Enable Opus restricted low-delay codec with FEC" ON)
option(ENABLE_DISCOVERY "Enable automatic LAN stream discovery beacons" ${config.enableDiscovery ? 'ON' : 'OFF'})
option(ENABLE_ASRC "Enable adaptive clock-drift compensation" ${config.enableDriftAsrc ? 'ON' : 'OFF'})
option(ENABLE_ENCRYPTION "Enable optional PSK authenticated encryption" ${config.enableEncryption ? 'ON' : 'OFF'})
option(ENABLE_ASIO "Enable Steinberg ASIO SDK for 18ch XR18 Windows Standalone capture" OFF)
set(ASIO_SDK_DIR "" CACHE PATH "Path to Steinberg ASIO SDK root (containing common/iasiodrv.h)")

include(FetchContent)

# JUCE 8
FetchContent_Declare(
    JUCE
    GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
    GIT_TAG 8.0.4
    GIT_SHALLOW TRUE
)
FetchContent_MakeAvailable(JUCE)

${config.formats.clap ? `# CLAP wrapper (Reaper native CLAP support)
FetchContent_Declare(
    clap_juce_extensions
    GIT_REPOSITORY https://github.com/free-audio/clap-juce-extensions.git
    GIT_TAG main
    GIT_SHALLOW TRUE
)
FetchContent_MakeAvailable(clap_juce_extensions)
` : ''}
if(ENABLE_OPUS)
    set(OPUS_BUILD_TESTING OFF CACHE BOOL "" FORCE)
    set(OPUS_BUILD_PROGRAMS OFF CACHE BOOL "" FORCE)
    FetchContent_Declare(
        opus
        GIT_REPOSITORY https://github.com/xiph/opus.git
        GIT_TAG v1.5.2
        GIT_SHALLOW TRUE
    )
    FetchContent_MakeAvailable(opus)
endif()

if(ENABLE_FLAC)
    set(BUILD_TESTING OFF CACHE BOOL "" FORCE)
    set(BUILD_PROGRAMS OFF CACHE BOOL "" FORCE)
    set(BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
    set(BUILD_DOCS OFF CACHE BOOL "" FORCE)
    set(INSTALL_MANPAGES OFF CACHE BOOL "" FORCE)
    set(WITH_OGG OFF CACHE BOOL "" FORCE)
    FetchContent_Declare(
        flac
        GIT_REPOSITORY https://github.com/xiph/flac.git
        GIT_TAG 1.4.3
        GIT_SHALLOW TRUE
    )
    FetchContent_MakeAvailable(flac)
endif()

set(LANBRIDGE_ICON_ARGS "")
if(EXISTS "\${CMAKE_CURRENT_SOURCE_DIR}/Assets/LanBridgeIcon.png")
    set(LANBRIDGE_ICON_ARGS
        ICON_BIG "\${CMAKE_CURRENT_SOURCE_DIR}/Assets/LanBridgeIcon.png"
        ICON_SMALL "\${CMAKE_CURRENT_SOURCE_DIR}/Assets/LanBridgeIcon.png"
    )
endif()

juce_add_plugin(${targetName}
    COMPANY_NAME "${config.manufacturer}"
    BUNDLE_ID "${config.bundleId}"
    IS_SYNTH FALSE
    NEEDS_MIDI_INPUT FALSE
    NEEDS_MIDI_OUTPUT FALSE
    IS_MIDI_EFFECT FALSE
    EDITOR_WANTS_KEYBOARD_FOCUS TRUE
    COPY_PLUGIN_AFTER_BUILD FALSE
    PLUGIN_MANUFACTURER_CODE ${manufCode}
    PLUGIN_CODE ${pluginCode}
    FORMATS ${formatList.join(' ')}
    PRODUCT_NAME "${config.pluginName}"
    \${LANBRIDGE_ICON_ARGS}
)

${config.formats.clap ? `clap_juce_extensions_plugin(TARGET ${targetName}
    CLAP_ID "${config.bundleId}"
    CLAP_FEATURES audio-effect utility
)` : ''}

target_sources(${targetName} PRIVATE
    Source/PluginProcessor.cpp
    Source/PluginEditor.cpp
    Source/Audio/SystemAudioCapture.cpp
    Source/Audio/MultiChannelCapture.cpp
    Source/Codec/AudioCodec.cpp
    Source/Net/UdpAudioTransport.cpp
)

target_include_directories(${targetName} PRIVATE Source)
if(ENABLE_ASIO AND WIN32 AND ASIO_SDK_DIR)
    target_include_directories(${targetName} PRIVATE "\${ASIO_SDK_DIR}/common")
    target_compile_definitions(${targetName} PUBLIC JUCE_ASIO=1)
    message(STATUS "ASIO enabled using SDK: \${ASIO_SDK_DIR}")
endif()

target_compile_definitions(${targetName} PUBLIC
    JUCE_WEB_BROWSER=0
    JUCE_USE_CURL=0
    JUCE_VST3_CAN_REPLACE_VST2=0
    LANBRIDGE_DEFAULT_PORT=${config.port}
    LANBRIDGE_DEFAULT_HOST="${config.targetHost}"
    LANBRIDGE_DEFAULT_STREAM="${config.streamName}"
    LANBRIDGE_ENABLE_FEC=${config.enableFec ? '1' : '0'}
    LANBRIDGE_ENABLE_ASRC=${config.enableDriftAsrc ? '1' : '0'}
    LANBRIDGE_ENABLE_DISCOVERY=${config.enableDiscovery ? '1' : '0'}
    LANBRIDGE_ENABLE_ENCRYPTION=${config.enableEncryption ? '1' : '0'}
    $<$<PLATFORM_ID:Windows>:NOMINMAX>
    $<$<BOOL:\${ENABLE_OPUS}>:LANBRIDGE_HAS_OPUS=1>
    $<$<BOOL:\${ENABLE_FLAC}>:LANBRIDGE_HAS_FLAC=1>
)

target_link_libraries(${targetName}
    PRIVATE
        juce::juce_audio_utils
        juce::juce_dsp
        $<$<BOOL:\${ENABLE_OPUS}>:opus>
        $<$<BOOL:\${ENABLE_FLAC}>:FLAC>
    PUBLIC
        juce::juce_recommended_config_flags
        juce::juce_recommended_lto_flags
        juce::juce_recommended_warning_flags
)

if(WIN32)
    target_link_libraries(${targetName} PRIVATE ws2_32 ole32 uuid)
endif()

if(MSVC)
    target_compile_options(${targetName} PRIVATE /utf-8)
endif()

# Optional native OBS Studio input source plugin
# Only built when precompiled libobs CMake package (headers + .lib/.so/.dylib) is available
if(BUILD_OBS_PLUGIN)
    find_package(libobs QUIET)
    if(libobs_FOUND)
        add_library(obs-${targetName.toLowerCase()} MODULE
            Source/ObsBridge/obs-lanbridge.c
        )
        target_compile_definitions(obs-${targetName.toLowerCase()} PRIVATE
            $<$<BOOL:\${ENABLE_OPUS}>:LANBRIDGE_HAS_OPUS=1>
            $<$<BOOL:\${ENABLE_FLAC}>:LANBRIDGE_HAS_FLAC=1>
        )
        target_link_libraries(obs-${targetName.toLowerCase()} PRIVATE
            OBS::libobs
            $<$<BOOL:\${ENABLE_OPUS}>:opus>
            $<$<BOOL:\${ENABLE_FLAC}>:FLAC>
        )
        if(WIN32)
            target_link_libraries(obs-${targetName.toLowerCase()} PRIVATE ws2_32 iphlpapi)
        endif()
        message(STATUS "Building native OBS plugin target: obs-${targetName.toLowerCase()}")
    else()
        message(STATUS "Precompiled libobs package not found; VST3/AU/CLAP/Standalone will build without obs-${targetName.toLowerCase()}.")
    endif()
endif()
`;

  const lanProtocolHeader = `#pragma once
#include <cstdint>

namespace lanbridge {

static constexpr uint32_t kMagic = 0x424E414Cu; // "LANB"
static constexpr uint32_t kBeaconMagic = 0x4E43424Cu; // "LBCN" discovery beacon
static constexpr uint8_t  kProtocolVersion = 3;
static constexpr uint8_t  kProtocolVersionV4 = 4; // Multi-channel phase-locked chunked frame (up to 32 ch, e.g. XR18)
static constexpr uint8_t  kMaxChannels = 32;
static constexpr uint16_t kDefaultPort = ${config.port};
static constexpr uint16_t kDiscoveryPort = ${Math.min(65535, config.port + 1)};
static constexpr const char* kDefaultMulticast = "${config.targetHost}";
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
    while (*name == ' ' || *name == '\\t') ++name;
    if (*name == '\\0' || (name[0] == '*' && (name[1] == '\\0' || name[1] == ' ')))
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
`;

  const driftCompensatorHeader = `#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>

namespace lanbridge {

// Lightweight adaptive sample-rate compensator (ASRC) using continuous fractional
// interpolation with a persistent per-channel history sample across packet boundaries.
// Zero dropped/duplicated samples at packet edges — absorbs +/- 50 ppm quartz drift
// between PCs during multi-hour Reaper -> OBS sessions without clicks or buzzing.
class DriftCompensator {
public:
    void prepare(int channels, int targetFillFrames) {
        channels_ = (std::max)(1, channels);
        targetFill_ = static_cast<float>((std::max)(64, targetFillFrames));
        prevSample_.assign(static_cast<size_t>(channels_), 0.0f);
        hasHistory_ = false;
        phase_ = 0.0f;
        integralErr_ = 0.0f;
        currentRatio_ = 1.0f;
    }

    // Update PI loop once per block based on current RX FIFO occupancy (in frames)
    void updateControl(int currentFillFrames) noexcept {
        const float err = (static_cast<float>(currentFillFrames) - targetFill_) / targetFill_;
        integralErr_ = (std::max)(-0.002f, (std::min)(0.002f, integralErr_ + err * 0.00012f));
        // Clamp resampling drift strictly to +/- 0.15% (inaudible pitch change < 2.6 cents)
        const float adj = (std::max)(-0.0015f, (std::min)(0.0015f, err * 0.0006f + integralErr_));
        currentRatio_ = 1.0f + adj;
    }

    int process(const float* in, int inFrames, float* out, int maxOutFrames) noexcept {
        if (in == nullptr || out == nullptr || inFrames <= 0 || maxOutFrames <= 0)
            return 0;

        if (!hasHistory_) {
            for (int ch = 0; ch < channels_; ++ch)
                prevSample_[static_cast<size_t>(ch)] = in[ch];
            hasHistory_ = true;
            phase_ = 0.0f;
        }

        // Virtual stream spans [-1] = prevSample_, [0..inFrames-1] = current block.
        // We emit samples while phase_ < (inFrames - 1) so the final sample becomes
        // the next block's prevSample_ — strictly continuous with zero seam clicks.
        const float limit = static_cast<float>(inFrames - 1);
        int outIdx = 0;
        while (outIdx < maxOutFrames && phase_ < limit) {
            const int idx0 = static_cast<int>(std::floor(phase_));
            const float frac = phase_ - static_cast<float>(idx0);

            for (int ch = 0; ch < channels_; ++ch) {
                const float s0 = (idx0 < 0)
                    ? prevSample_[static_cast<size_t>(ch)]
                    : in[idx0 * channels_ + ch];
                const int idx1 = idx0 + 1;
                const float s1 = (idx1 < 0)
                    ? prevSample_[static_cast<size_t>(ch)]
                    : in[idx1 * channels_ + ch];
                out[outIdx * channels_ + ch] = s0 + (s1 - s0) * frac;
            }
            phase_ += currentRatio_;
            ++outIdx;
        }

        // Preserve final frame for seamless interpolation into the next packet
        for (int ch = 0; ch < channels_; ++ch)
            prevSample_[static_cast<size_t>(ch)] = in[(inFrames - 1) * channels_ + ch];

        // Shift cursor into next block's coordinate system (typically in [-1, 0))
        phase_ -= static_cast<float>(inFrames);
        if (phase_ < -1.0f)
            phase_ = -1.0f;
        else if (phase_ > limit)
            phase_ = 0.0f;

        return outIdx;
    }

    float getRatio() const noexcept { return currentRatio_; }

private:
    int channels_ = 2;
    float targetFill_ = 256.0f;
    float phase_ = 0.0f;
    float integralErr_ = 0.0f;
    float currentRatio_ = 1.0f;
    bool hasHistory_ = false;
    std::vector<float> prevSample_;
};

} // namespace lanbridge
`;

  const packetCipherHeader = `#pragma once
#include <cstdint>
#include <cstddef>
#include <cstring>

namespace lanbridge {

// Lightweight authenticated stream cipher hook for optional LAN PSK protection.
// Replace xorStream/computeTag with libsodium crypto_aead_chacha20poly1305_ietf_*
// for production cryptographic guarantees when streaming over untrusted Wi-Fi.
class PacketCipher {
public:
    static constexpr size_t kTagBytes = 16;

    void setPassphrase(const char* key) noexcept {
        uint64_t h1 = 0x9e3779b97f4a7c15ULL;
        uint64_t h2 = 0xbf58476d1ce4e5b9ULL;
        if (key != nullptr) {
            for (const char* p = key; *p != '\\0'; ++p) {
                h1 = (h1 ^ static_cast<uint8_t>(*p)) * 0x94d049bb133111ebULL;
                h2 = (h2 ^ (static_cast<uint8_t>(*p) + 0x37)) * 0xd6e8feb86659fd93ULL;
            }
        }
        k0_ = h1;
        k1_ = h2;
        enabled_ = (key != nullptr && key[0] != '\\0');
    }

    bool isEnabled() const noexcept { return enabled_; }

    // Encrypts payload in place using packet sequence as nonce and appends 16-byte tag
    size_t seal(uint8_t* payload, size_t len, uint32_t sequence) const noexcept {
        if (!enabled_) return len;
        xorStream(payload, len, sequence);
        uint64_t t0 = computeTag(payload, len, sequence, k0_);
        uint64_t t1 = computeTag(payload, len, sequence ^ 0xA5A5A5A5u, k1_);
        std::memcpy(payload + len, &t0, 8);
        std::memcpy(payload + len + 8, &t1, 8);
        return len + kTagBytes;
    }

    bool open(uint8_t* payload, size_t sealedLen, uint32_t sequence, size_t& outLen) const noexcept {
        if (!enabled_) {
            outLen = sealedLen;
            return true;
        }
        if (sealedLen < kTagBytes) return false;
        const size_t bodyLen = sealedLen - kTagBytes;
        uint64_t t0 = computeTag(payload, bodyLen, sequence, k0_);
        uint64_t t1 = computeTag(payload, bodyLen, sequence ^ 0xA5A5A5A5u, k1_);
        uint64_t rx0 = 0, rx1 = 0;
        std::memcpy(&rx0, payload + bodyLen, 8);
        std::memcpy(&rx1, payload + bodyLen + 8, 8);
        if (((t0 ^ rx0) | (t1 ^ rx1)) != 0) return false;
        xorStream(payload, bodyLen, sequence);
        outLen = bodyLen;
        return true;
    }

private:
    static inline uint64_t splitmix64(uint64_t& x) noexcept {
        uint64_t z = (x += 0x9e3779b97f4a7c15ULL);
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        return z ^ (z >> 31);
    }

    void xorStream(uint8_t* data, size_t len, uint32_t seq) const noexcept {
        uint64_t state = k0_ ^ (static_cast<uint64_t>(seq) * 0x9e3779b97f4a7c15ULL);
        for (size_t i = 0; i < len; ) {
            const uint64_t ks = splitmix64(state);
            for (int b = 0; b < 8 && i < len; ++b, ++i) {
                data[i] ^= static_cast<uint8_t>((ks >> (b * 8)) & 0xFF);
            }
        }
    }

    uint64_t computeTag(const uint8_t* data, size_t len, uint32_t seq, uint64_t seed) const noexcept {
        uint64_t acc = seed ^ seq;
        for (size_t i = 0; i < len; ++i) {
            acc = (acc ^ data[i]) * 0x100000001b3ULL;
        }
        return splitmix64(acc);
    }

    uint64_t k0_ = 0;
    uint64_t k1_ = 0;
    bool enabled_ = false;
};

} // namespace lanbridge
`;

  const lanDiscoveryHeader = `#pragma once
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

        beacon.streamName[sizeof(beacon.streamName) - 1] = '\\0';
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
`;

  const audioCodecHeader = `#pragma once
#include "../Net/LanProtocol.h"
#include <cstdint>
#include <vector>

namespace lanbridge {

struct CodecSettings {
    CodecId codec = CodecId::PCM24;
    uint32_t sampleRate = 48000;
    uint8_t channels = 2;
    int opusBitrateBps = 256000;
    int flacCompressionLevel = 1; // 0..5 (low CPU)
    bool enableFec = true;
};

class AudioCodec {
public:
    AudioCodec() = default;
    ~AudioCodec();

    bool configure(const CodecSettings& settings);
    const CodecSettings& getSettings() const noexcept { return current_; }

    // Returns a valid libopus restricted-low-delay frame count (samples/ch) for the sample rate,
    // or 0 if the sample rate is not natively supported by Opus (e.g., 44100 or 96000 Hz).
    static int quantizeOpusFrames(int requestedFrames, uint32_t sampleRate) noexcept;

    // Interleaved float [-1, 1] -> encoded wire bytes.
    // outActualCodec is ALWAYS set to the exact wire format actually written (never lies).
    size_t encode(const float* interleaved, int numFrames,
                  uint8_t* dst, size_t dstCapacity, CodecId& outActualCodec) noexcept;

    // Wire bytes -> interleaved float [-1, 1] (pass src == nullptr for Opus PLC concealment).
    // Uses packet's own sampleRate and channels so RX never desyncs from TX.
    int decode(const uint8_t* src, size_t srcBytes, CodecId codec,
               uint32_t sampleRate, uint8_t channels,
               float* interleavedOut, int maxFrames, bool useFec = false) noexcept;

private:
    CodecSettings current_;
    void* opusEnc_ = nullptr;
    void* opusDec_ = nullptr;
    uint32_t opusDecRate_ = 0;
    uint8_t opusDecCh_ = 0;
    uint8_t adpcmPrevStep_[kMaxChannels] = {};

    void releaseHandles() noexcept;
};

} // namespace lanbridge
`;

  const audioCodecCpp = `#include "AudioCodec.h"
#include <algorithm>
#include <cmath>
#include <cstring>

#if defined(LANBRIDGE_HAS_OPUS)
  #include <opus.h>
#endif

namespace lanbridge {

static inline int32_t floatToInt24(float s) noexcept {
    const float clamped = (std::max)(-1.0f, (std::min)(1.0f, s));
    return static_cast<int32_t>(std::lrintf(clamped * 8388607.0f));
}

static inline int16_t floatToInt16(float s) noexcept {
    const float clamped = (std::max)(-1.0f, (std::min)(1.0f, s));
    return static_cast<int16_t>(std::lrintf(clamped * 32767.0f));
}

static constexpr int kImaIndexTable[16] = {
    -1, -1, -1, -1, 2, 4, 6, 8,
    -1, -1, -1, -1, 2, 4, 6, 8
};

static constexpr int kImaStepTable[89] = {
    7, 8, 9, 10, 11, 12, 13, 14, 16, 17,
    19, 21, 23, 25, 28, 31, 34, 37, 41, 45,
    50, 55, 60, 66, 73, 80, 88, 97, 107, 118,
    130, 143, 157, 173, 190, 209, 230, 253, 279, 307,
    337, 371, 408, 449, 494, 544, 598, 658, 724, 796,
    876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066,
    2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358,
    5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899,
    15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767
};

static inline uint8_t imaEncodeSample(int16_t sample, int32_t& predictor, int& stepIdx) noexcept {
    int diff = static_cast<int>(sample) - predictor;
    uint8_t nibble = 0;
    if (diff < 0) {
        nibble = 8;
        diff = -diff;
    }
    int step = kImaStepTable[stepIdx];
    int vpdiff = step >> 3;
    if (diff >= step) { nibble |= 4; diff -= step; vpdiff += step; }
    step >>= 1;
    if (diff >= step) { nibble |= 2; diff -= step; vpdiff += step; }
    step >>= 1;
    if (diff >= step) { nibble |= 1; vpdiff += step; }

    if (nibble & 8) predictor -= vpdiff;
    else            predictor += vpdiff;
    if (predictor > 32767) predictor = 32767;
    if (predictor < -32768) predictor = -32768;

    stepIdx += kImaIndexTable[nibble & 0x0F];
    if (stepIdx < 0) stepIdx = 0;
    if (stepIdx > 88) stepIdx = 88;
    return nibble;
}

static inline int16_t imaDecodeSample(uint8_t nibble, int32_t& predictor, int& stepIdx) noexcept {
    int step = kImaStepTable[stepIdx];
    int vpdiff = step >> 3;
    if (nibble & 4) vpdiff += step;
    if (nibble & 2) vpdiff += (step >> 1);
    if (nibble & 1) vpdiff += (step >> 2);

    if (nibble & 8) predictor -= vpdiff;
    else            predictor += vpdiff;
    if (predictor > 32767) predictor = 32767;
    if (predictor < -32768) predictor = -32768;

    stepIdx += kImaIndexTable[nibble & 0x0F];
    if (stepIdx < 0) stepIdx = 0;
    if (stepIdx > 88) stepIdx = 88;
    return static_cast<int16_t>(predictor);
}

static inline uint8_t linearToMuLaw(int16_t sample) noexcept {
    static constexpr int kBias = 0x84;
    static constexpr int kClip = 32635;
    int s = sample;
    uint8_t sign = 0;
    if (s < 0) {
        sign = 0x80;
        s = -s;
    }
    if (s > kClip) s = kClip;
    s += kBias;

    int exponent = 7;
    for (int mask = 0x4000; (s & mask) == 0 && exponent > 0; mask >>= 1) {
        --exponent;
    }
    const int mantissa = (s >> (exponent + 3)) & 0x0F;
    return static_cast<uint8_t>(~(sign | (exponent << 4) | mantissa));
}

static inline int16_t muLawToLinear(uint8_t uval) noexcept {
    static constexpr int kBias = 0x84;
    uval = static_cast<uint8_t>(~uval);
    const int t = (((uval & 0x0F) << 3) + kBias) << ((uval & 0x70) >> 4);
    return static_cast<int16_t>((uval & 0x80) ? (kBias - t) : (t - kBias));
}

static inline bool isOpusSampleRate(uint32_t sr) noexcept {
    return sr == 8000 || sr == 12000 || sr == 16000 || sr == 24000 || sr == 48000;
}

int AudioCodec::quantizeOpusFrames(int requestedFrames, uint32_t sampleRate) noexcept {
    if (!isOpusSampleRate(sampleRate)) return 0;
    // libopus restricted low-delay accepts 2.5, 5, 10, 20 ms frames
    const int f25 = static_cast<int>(sampleRate / 400); // 120 @ 48k
    const int f50 = static_cast<int>(sampleRate / 200); // 240 @ 48k
    const int f100 = static_cast<int>(sampleRate / 100); // 480 @ 48k
    if (requestedFrames <= (f25 + f50) / 2) return f25;
    if (requestedFrames <= (f50 + f100) / 2) return f50;
    return f100;
}

AudioCodec::~AudioCodec() {
    releaseHandles();
}

void AudioCodec::releaseHandles() noexcept {
#if defined(LANBRIDGE_HAS_OPUS)
    if (opusEnc_ != nullptr) {
        opus_encoder_destroy(static_cast<OpusEncoder*>(opusEnc_));
        opusEnc_ = nullptr;
    }
    if (opusDec_ != nullptr) {
        opus_decoder_destroy(static_cast<OpusDecoder*>(opusDec_));
        opusDec_ = nullptr;
    }
#endif
    opusDecRate_ = 0;
    opusDecCh_ = 0;
}

bool AudioCodec::configure(const CodecSettings& settings) {
    releaseHandles();
    current_ = settings;
    current_.channels = static_cast<uint8_t>((std::max)(1, (std::min)(static_cast<int>(kMaxChannels), static_cast<int>(settings.channels))));
    for (int c = 0; c < kMaxChannels; ++c) adpcmPrevStep_[c] = 0;

#if defined(LANBRIDGE_HAS_OPUS)
    if (settings.codec == CodecId::Opus && isOpusSampleRate(settings.sampleRate)) {
        int err = OPUS_OK;
        // libopus standard encoder supports 1 or 2 channels
        const int opusCh = (current_.channels == 1) ? 1 : 2;
        if (current_.channels <= 2) {
            auto* enc = opus_encoder_create(
                static_cast<opus_int32>(settings.sampleRate),
                opusCh,
                OPUS_APPLICATION_RESTRICTED_LOWDELAY,
                &err
            );
            if (err == OPUS_OK && enc != nullptr) {
                opus_encoder_ctl(enc, OPUS_SET_BITRATE(settings.opusBitrateBps));
                opus_encoder_ctl(enc, OPUS_SET_COMPLEXITY(3)); // Low CPU profile
                opus_encoder_ctl(enc, OPUS_SET_SIGNAL(OPUS_SIGNAL_MUSIC));
                opus_encoder_ctl(enc, OPUS_SET_INBAND_FEC(settings.enableFec ? 1 : 0));
                opus_encoder_ctl(enc, OPUS_SET_PACKET_LOSS_PERC(settings.enableFec ? 5 : 0));
                opusEnc_ = enc;
            }
        }
    }
#endif

    return true;
}

size_t AudioCodec::encode(const float* interleaved, int numFrames,
                          uint8_t* dst, size_t dstCapacity, CodecId& outActualCodec) noexcept {
    if (interleaved == nullptr || dst == nullptr || numFrames <= 0) {
        outActualCodec = current_.codec;
        return 0;
    }

    const int ch = (std::max)(1, static_cast<int>(current_.channels));
    const int totalSamples = numFrames * ch;

    if (current_.codec == CodecId::PCM16) {
        const size_t bytesNeeded = static_cast<size_t>(totalSamples) * 2;
        if (bytesNeeded > dstCapacity) { outActualCodec = CodecId::PCM16; return 0; }
        for (int i = 0; i < totalSamples; ++i) {
            const int16_t s = floatToInt16(interleaved[i]);
            dst[i * 2 + 0] = static_cast<uint8_t>(s & 0xFF);
            dst[i * 2 + 1] = static_cast<uint8_t>((static_cast<uint16_t>(s) >> 8) & 0xFF);
        }
        outActualCodec = CodecId::PCM16;
        return bytesNeeded;
    }

    if (current_.codec == CodecId::MuLaw) {
        const size_t bytesNeeded = static_cast<size_t>(totalSamples);
        if (bytesNeeded > dstCapacity) { outActualCodec = CodecId::MuLaw; return 0; }
        for (int i = 0; i < totalSamples; ++i) {
            dst[i] = linearToMuLaw(floatToInt16(interleaved[i]));
        }
        outActualCodec = CodecId::MuLaw;
        return bytesNeeded;
    }

    if (current_.codec == CodecId::Adpcm) {
        const size_t headerBytes = static_cast<size_t>(ch) * 4;
        const size_t nibbleSamples = static_cast<size_t>((std::max)(0, numFrames - 1)) * static_cast<size_t>(ch);
        const size_t dataBytes = (nibbleSamples + 1) >> 1;
        const size_t bytesNeeded = headerBytes + dataBytes;
        if (bytesNeeded > dstCapacity) { outActualCodec = CodecId::Adpcm; return 0; }

        int32_t pred[kMaxChannels] = {};
        int stepIdx[kMaxChannels] = {};
        for (int c = 0; c < ch; ++c) {
            const int16_t s0 = floatToInt16(interleaved[c]);
            pred[c] = static_cast<int32_t>(s0);
            stepIdx[c] = (std::min)(88, static_cast<int>(adpcmPrevStep_[c]));
            dst[c * 4 + 0] = static_cast<uint8_t>(s0 & 0xFF);
            dst[c * 4 + 1] = static_cast<uint8_t>((static_cast<uint16_t>(s0) >> 8) & 0xFF);
            dst[c * 4 + 2] = static_cast<uint8_t>(stepIdx[c]);
            dst[c * 4 + 3] = 0;
        }
        if (dataBytes > 0) std::memset(dst + headerBytes, 0, dataBytes);

        size_t sIdx = 0;
        for (int f = 1; f < numFrames; ++f) {
            for (int c = 0; c < ch; ++c) {
                const int16_t s = floatToInt16(interleaved[f * ch + c]);
                const uint8_t nib = imaEncodeSample(s, pred[c], stepIdx[c]);
                uint8_t& byte = dst[headerBytes + (sIdx >> 1)];
                if ((sIdx & 1) == 0) byte = static_cast<uint8_t>(nib & 0x0F);
                else                 byte |= static_cast<uint8_t>((nib & 0x0F) << 4);
                ++sIdx;
            }
        }
        for (int c = 0; c < ch; ++c) adpcmPrevStep_[c] = static_cast<uint8_t>(stepIdx[c]);
        outActualCodec = CodecId::Adpcm;
        return bytesNeeded;
    }

    if (current_.codec == CodecId::PCM24 || current_.codec == CodecId::FLAC) {
        // Always emit clean, lossless 24-bit little-endian PCM so BOTH LanBridge RX
        // and obs-lanbridge decode identically with zero noise/screech.
        const size_t bytesNeeded = static_cast<size_t>(totalSamples) * 3;
        if (bytesNeeded > dstCapacity) { outActualCodec = CodecId::PCM24; return 0; }
        for (int i = 0; i < totalSamples; ++i) {
            const int32_t v = floatToInt24(interleaved[i]);
            dst[i * 3 + 0] = static_cast<uint8_t>(v & 0xFF);
            dst[i * 3 + 1] = static_cast<uint8_t>((v >> 8) & 0xFF);
            dst[i * 3 + 2] = static_cast<uint8_t>((v >> 16) & 0xFF);
        }
        outActualCodec = CodecId::PCM24;
        return bytesNeeded;
    }

#if defined(LANBRIDGE_HAS_OPUS)
    if (current_.codec == CodecId::Opus && opusEnc_ != nullptr
        && current_.channels <= 2
        && isOpusSampleRate(current_.sampleRate)) {
        const int encoded = opus_encode_float(
            static_cast<OpusEncoder*>(opusEnc_),
            interleaved,
            numFrames,
            dst,
            static_cast<opus_int32>(dstCapacity)
        );
        if (encoded > 0) {
            outActualCodec = CodecId::Opus;
            return static_cast<size_t>(encoded);
        }
    }
#endif

    // Safe honest fallback: encode as PCM24 AND stamp outActualCodec = CodecId::PCM24
    // so the receiver NEVER feeds raw PCM bytes into Opus or FLAC decoders.
    const size_t bytesNeeded = static_cast<size_t>(totalSamples) * 3;
    if (bytesNeeded <= dstCapacity) {
        for (int i = 0; i < totalSamples; ++i) {
            const int32_t v = floatToInt24(interleaved[i]);
            dst[i * 3 + 0] = static_cast<uint8_t>(v & 0xFF);
            dst[i * 3 + 1] = static_cast<uint8_t>((v >> 8) & 0xFF);
            dst[i * 3 + 2] = static_cast<uint8_t>((v >> 16) & 0xFF);
        }
        outActualCodec = CodecId::PCM24;
        return bytesNeeded;
    }

    // If PCM24 exceeds MTU (e.g. 480 frames @ 48kHz), fall back to PCM16 if it fits
    const size_t pcm16Bytes = static_cast<size_t>(totalSamples) * 2;
    if (pcm16Bytes <= dstCapacity) {
        for (int i = 0; i < totalSamples; ++i) {
            const int16_t s = floatToInt16(interleaved[i]);
            dst[i * 2 + 0] = static_cast<uint8_t>(s & 0xFF);
            dst[i * 2 + 1] = static_cast<uint8_t>((static_cast<uint16_t>(s) >> 8) & 0xFF);
        }
        outActualCodec = CodecId::PCM16;
        return pcm16Bytes;
    }

    outActualCodec = CodecId::PCM24;
    return 0;
}

int AudioCodec::decode(const uint8_t* src, size_t srcBytes, CodecId codec,
                       uint32_t sampleRate, uint8_t channels,
                       float* interleavedOut, int maxFrames, bool useFec) noexcept {
    if (interleavedOut == nullptr || maxFrames <= 0 || channels == 0 || channels > kMaxChannels)
        return 0;

    const int ch = static_cast<int>(channels);

    if (codec == CodecId::PCM16 && src != nullptr) {
        const int totalSamples = (std::min)(static_cast<int>(srcBytes / 2), maxFrames * ch);
        const int frames = totalSamples / ch;
        for (int i = 0; i < frames * ch; ++i) {
            const int16_t s = static_cast<int16_t>(
                static_cast<uint16_t>(src[i * 2 + 0])
                | (static_cast<uint16_t>(src[i * 2 + 1]) << 8));
            interleavedOut[i] = static_cast<float>(s) / 32768.0f;
        }
        return frames;
    }

    if (codec == CodecId::MuLaw && src != nullptr) {
        const int totalSamples = (std::min)(static_cast<int>(srcBytes), maxFrames * ch);
        const int frames = totalSamples / ch;
        for (int i = 0; i < frames * ch; ++i) {
            interleavedOut[i] = static_cast<float>(muLawToLinear(src[i])) / 32768.0f;
        }
        return frames;
    }

    if (codec == CodecId::Adpcm && src != nullptr && ch <= kMaxChannels) {
        const size_t headerBytes = static_cast<size_t>(ch) * 4;
        if (srcBytes < headerBytes) return 0;

        int32_t pred[kMaxChannels] = {};
        int stepIdx[kMaxChannels] = {};
        for (int c = 0; c < ch; ++c) {
            const int16_t s0 = static_cast<int16_t>(
                static_cast<uint16_t>(src[c * 4 + 0])
                | (static_cast<uint16_t>(src[c * 4 + 1]) << 8));
            pred[c] = static_cast<int32_t>(s0);
            stepIdx[c] = (std::max)(0, (std::min)(88, static_cast<int>(src[c * 4 + 2])));
            interleavedOut[c] = static_cast<float>(s0) / 32768.0f;
        }

        const size_t availNibbles = (srcBytes - headerBytes) * 2;
        const int extraFrames = (std::min)(maxFrames - 1, static_cast<int>(availNibbles / static_cast<size_t>(ch)));
        size_t sIdx = 0;
        for (int f = 1; f <= extraFrames; ++f) {
            for (int c = 0; c < ch; ++c) {
                const uint8_t packed = src[headerBytes + (sIdx >> 1)];
                const uint8_t nib = ((sIdx & 1) == 0) ? (packed & 0x0F) : ((packed >> 4) & 0x0F);
                const int16_t s = imaDecodeSample(nib, pred[c], stepIdx[c]);
                interleavedOut[f * ch + c] = static_cast<float>(s) / 32768.0f;
                ++sIdx;
            }
        }
        return 1 + extraFrames;
    }

    if ((codec == CodecId::PCM24 || codec == CodecId::FLAC) && src != nullptr) {
        const int totalSamples = (std::min)(static_cast<int>(srcBytes / 3), maxFrames * ch);
        const int frames = totalSamples / ch;
        for (int i = 0; i < frames * ch; ++i) {
            int32_t v = static_cast<int32_t>(src[i * 3 + 0])
                      | (static_cast<int32_t>(src[i * 3 + 1]) << 8)
                      | (static_cast<int32_t>(src[i * 3 + 2]) << 16);
            if (v & 0x800000) v |= ~0xFFFFFF;
            interleavedOut[i] = static_cast<float>(v) / 8388608.0f;
        }
        return frames;
    }

#if defined(LANBRIDGE_HAS_OPUS)
    if (codec == CodecId::Opus && isOpusSampleRate(sampleRate) && ch <= 2) {
        if (opusDec_ == nullptr || opusDecRate_ != sampleRate || opusDecCh_ != channels) {
            if (opusDec_ != nullptr) {
                opus_decoder_destroy(static_cast<OpusDecoder*>(opusDec_));
                opusDec_ = nullptr;
            }
            int err = OPUS_OK;
            auto* dec = opus_decoder_create(static_cast<opus_int32>(sampleRate), ch, &err);
            if (err != OPUS_OK || dec == nullptr) return 0;
            opusDec_ = dec;
            opusDecRate_ = sampleRate;
            opusDecCh_ = channels;
        }
        // When src == nullptr, Opus generates Packet Loss Concealment (PLC)
        return opus_decode_float(
            static_cast<OpusDecoder*>(opusDec_),
            src,
            static_cast<opus_int32>(srcBytes),
            interleavedOut,
            maxFrames,
            useFec ? 1 : 0
        );
    }
#endif

    return 0;
}

} // namespace lanbridge
`;

  const udpTransportHeader = `#pragma once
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
`;

  const udpTransportCpp = `#include "UdpAudioTransport.h"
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
      ringBuffer_(static_cast<size_t>(kRingCapacitySamples), 0.0f) {
    for (auto& slot : jitterRing_)
        slot.payload.assign(kMaxFramePayload + PacketCipher::kTagBytes, 0);
    for (auto& r : reassembly_)
        r.data.assign(kMaxFramePayload, 0);
}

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
    const int ch = (std::max)(1, (std::min)(static_cast<int>(kMaxChannels), static_cast<int>(cfg.codec.channels)));

    // Protocol v4 (>4 ch, e.g. 18ch Behringer XR18 MixToPC):
    // Split full phase-locked frame into MTU-safe UDP chunks under kMaxFramePayload.
    if (ch > 4) {
        const int maxFramesCap = 512;
        requested = (std::min)(requested, maxFramesCap);
        const int bytesPerFrame = (cfg.codec.codec == CodecId::PCM16 ? 2
                                 : (cfg.codec.codec == CodecId::MuLaw ? 1 : 3)) * ch;
        const int maxSafeFrames = (std::max)(32, static_cast<int>(kMaxFramePayload) / (std::max)(1, bytesPerFrame));
        return (std::min)(requested, maxSafeFrames);
    }

    // Protocol v3 (1..4 ch, e.g. stereo PCToOBS — 100% obs-lanbridge compatible)
    if (cfg.codec.codec == CodecId::Opus) {
        const int opusFrames = AudioCodec::quantizeOpusFrames(requested, cfg.codec.sampleRate);
        if (opusFrames > 0 && ch <= 2)
            return opusFrames;
    }

    // Clamp frame count strictly inside single-packet MTU-safe payload (leaving room for PSK auth tag)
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
    for (auto& r : reassembly_) { r.inUse = false; r.receivedMask = 0; }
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
    const int safeTxCh = (std::max)(1, (std::min)(static_cast<int>(kMaxChannels), static_cast<int>(codec_.getSettings().channels)));
    activeTxChannels_.store(safeTxCh, std::memory_order_relaxed);
    activeProtocolVersion_.store(safeTxCh > 4 ? kProtocolVersionV4 : kProtocolVersion, std::memory_order_relaxed);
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
        const int bufBytes = 1048576; // 1 MB TX queue for 18/32ch burst frames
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
    lastPlayoutCh_ = (std::max)(static_cast<uint8_t>(1), (std::min)(kMaxChannels, cfg.codec.channels));
    lastRxChannels_.store(lastPlayoutCh_, std::memory_order_relaxed);
    activeProtocolVersion_.store(lastPlayoutCh_ > 4 ? kProtocolVersionV4 : kProtocolVersion, std::memory_order_relaxed);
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
        const int bufBytes = 1048576; // 1 MB RX queue for 18/32ch burst frames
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
        if (static_cast<CodecId>(lastPlayoutCodec_) == CodecId::Opus && lastPlayoutCh_ <= 2) {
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

void UdpAudioTransport::submitCompleteFrame(uint32_t seq, uint32_t sampleRate, uint16_t numFrames,
                                            uint8_t codec, uint8_t channels,
                                            const uint8_t* payloadData, size_t payloadLen,
                                            std::vector<float>& scratch, std::vector<float>& resampled) {
    packetsTransferred_.fetch_add(1, std::memory_order_relaxed);

    // Fast path when jitter == 0: play immediately, suppress duplicates (resync on TX restart)
    if (jitterPackets_ == 0) {
        if (hasRxSeq_) {
            const int32_t diff = static_cast<int32_t>(seq - nextPlaySeq_);
            const bool txRestart = (seq < 4 && nextPlaySeq_ > 16);
            if (diff < 0 && diff > -64 && !txRestart) return;
            if (diff > 0 && diff < 64) {
                droppedPackets_.fetch_add(static_cast<uint64_t>(diff), std::memory_order_relaxed);
            }
        }
        hasRxSeq_ = true;
        nextPlaySeq_ = seq + 1;

        auto& direct = jitterRing_[0];
        if (payloadLen > direct.payload.size()) return;
        direct.valid = true;
        direct.seq = seq;
        direct.sampleRate = sampleRate;
        direct.numFrames = numFrames;
        direct.payloadBytes = static_cast<uint16_t>(payloadLen);
        direct.codec = codec;
        direct.channels = channels;
        std::memcpy(direct.payload.data(), payloadData, payloadLen);
        direct.valid = false;
        decodeAndPush(&direct, seq, scratch, resampled);
        return;
    }

    if (!hasRxSeq_) {
        hasRxSeq_ = true;
        nextPlaySeq_ = seq;
        highestRxSeq_ = seq;
        jitterPrimed_ = false;
        jitterCount_ = 0;
    }

    const int32_t delta = static_cast<int32_t>(seq - nextPlaySeq_);
    const bool txRestart = (seq < 4 && nextPlaySeq_ > 16);
    if (delta < -64 || delta > 64 || txRestart) {
        resetJitterBuffer();
        hasRxSeq_ = true;
        nextPlaySeq_ = seq;
        highestRxSeq_ = seq;
    } else if (delta < 0) {
        return;
    }

    const bool isTrulyOutOfOrder = static_cast<int32_t>(seq - highestRxSeq_) < 0;
    if (!isTrulyOutOfOrder)
        highestRxSeq_ = seq;

    while (static_cast<int32_t>(seq - nextPlaySeq_) >= static_cast<int32_t>(kJitterSlots)) {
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

    auto& slot = jitterRing_[static_cast<size_t>(seq) % kJitterSlots];
    if (slot.valid && slot.seq == seq)
        return;

    if (isTrulyOutOfOrder)
        reorderedPackets_.fetch_add(1, std::memory_order_relaxed);

    if (payloadLen > slot.payload.size()) return;
    if (!slot.valid) ++jitterCount_;
    slot.valid = true;
    slot.seq = seq;
    slot.sampleRate = sampleRate;
    slot.numFrames = numFrames;
    slot.payloadBytes = static_cast<uint16_t>(payloadLen);
    slot.codec = codec;
    slot.channels = channels;
    std::memcpy(slot.payload.data(), payloadData, payloadLen);

    flushReadyJitter(scratch, resampled, false);
}

void UdpAudioTransport::run() {
    std::vector<uint8_t> packet(sizeof(FrameHeaderV4) + kMaxUdpPayload + PacketCipher::kTagBytes, 0);
    std::vector<uint8_t> frameBuf(kMaxFramePayload + PacketCipher::kTagBytes, 0);
    std::vector<float> scratch(2048 * static_cast<size_t>(kMaxChannels), 0.0f);
    std::vector<float> resampled(2048 * static_cast<size_t>(kMaxChannels), 0.0f);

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
            const bool useV4 = (settings.channels > 4);
            const size_t encodeCap = useV4
                ? kMaxFramePayload
                : (cipher_.isEnabled() ? (kMaxUdpPayload - PacketCipher::kTagBytes) : kMaxUdpPayload);

            size_t encodedBytes = codec_.encode(
                scratch.data(), framesPerPacket_,
                frameBuf.data(),
                encodeCap,
                actualCodec
            );

            if (encodedBytes > 0 && socket_) {
                uint8_t baseFlags = 0;
                if (enableRtpAes67_)
                    baseFlags |= static_cast<uint8_t>(PacketFlags::Aes67Rtp);

                if (!useV4) {
                    // Protocol v3 (1..4 ch, e.g. PCToOBS — 100% obs-lanbridge compatible)
                    uint8_t flags = baseFlags;
                    size_t wirePayload = encodedBytes;
                    std::memcpy(packet.data() + sizeof(FrameHeader), frameBuf.data(), encodedBytes);
                    if (cipher_.isEnabled()) {
                        wirePayload = cipher_.seal(packet.data() + sizeof(FrameHeader), encodedBytes, sequence_);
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
                    hdr.payloadBytes = static_cast<uint16_t>(wirePayload);
                    timestamp_ += static_cast<uint32_t>(framesPerPacket_);

                    const int totalBytes = static_cast<int>(sizeof(FrameHeader) + wirePayload);
                    std::memcpy(packet.data(), &hdr, sizeof(FrameHeader));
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
                } else {
                    // Protocol v4 (phase-locked chunked multi-channel frame, e.g. 18ch XR18 MixToPC)
                    const uint32_t frameSeq = sequence_++;
                    const uint32_t frameTs = timestamp_;
                    timestamp_ += static_cast<uint32_t>(framesPerPacket_);

                    const size_t chunkStride = cipher_.isEnabled()
                        ? (kMaxChunkPayload - PacketCipher::kTagBytes)
                        : kMaxChunkPayload;
                    const size_t chunkCount = (encodedBytes + chunkStride - 1) / chunkStride;
                    if (chunkCount == 0 || chunkCount > kMaxChunksPerFrame) continue;

                    uint64_t frameBytesSent = 0;
                    bool allOk = true;
                    uint8_t flags = baseFlags | (cipher_.isEnabled() ? static_cast<uint8_t>(PacketFlags::Encrypted) : 0);

                    for (size_t ci = 0; ci < chunkCount; ++ci) {
                        const size_t offset = ci * chunkStride;
                        const size_t plainLen = (std::min)(chunkStride, encodedBytes - offset);
                        std::memcpy(packet.data() + sizeof(FrameHeaderV4), frameBuf.data() + offset, plainLen);

                        size_t wirePayload = plainLen;
                        if (cipher_.isEnabled()) {
                            wirePayload = cipher_.seal(packet.data() + sizeof(FrameHeaderV4), plainLen,
                                                       frameSeq * 64u + static_cast<uint32_t>(ci));
                        }

                        FrameHeaderV4 hdr {};
                        hdr.magic = kMagic;
                        hdr.version = kProtocolVersionV4;
                        hdr.codec = static_cast<uint8_t>(actualCodec);
                        hdr.channels = settings.channels;
                        hdr.flags = flags;
                        hdr.streamId = streamId_.load(std::memory_order_relaxed);
                        hdr.sequence = frameSeq;
                        hdr.timestamp = frameTs;
                        hdr.sampleRate = settings.sampleRate;
                        hdr.numFrames = static_cast<uint16_t>(framesPerPacket_);
                        hdr.payloadBytes = static_cast<uint16_t>(wirePayload);
                        hdr.chunkIndex = static_cast<uint8_t>(ci);
                        hdr.chunkCount = static_cast<uint8_t>(chunkCount);
                        hdr.totalPayloadBytes = static_cast<uint16_t>(encodedBytes);

                        const int totalBytes = static_cast<int>(sizeof(FrameHeaderV4) + wirePayload);
                        std::memcpy(packet.data(), &hdr, sizeof(FrameHeaderV4));
                        const int sent = socket_->write(activeHost_, activePort_, packet.data(), totalBytes);
                        if (sent > 0) {
                            frameBytesSent += static_cast<uint64_t>(sent);
                        } else {
                            allOk = false;
                            sendErrors_.fetch_add(1, std::memory_order_relaxed);
#if defined(_WIN32)
                            lastSocketError_.store(WSAGetLastError(), std::memory_order_relaxed);
#else
                            lastSocketError_.store(errno, std::memory_order_relaxed);
#endif
                        }
                    }

                    if (frameBytesSent > 0)
                        bytesTransferred_.fetch_add(frameBytesSent, std::memory_order_relaxed);
                    if (allOk)
                        packetsTransferred_.fetch_add(1, std::memory_order_relaxed);
                }
            }
        } else {
            if (enableDiscovery_ && discoverySocket_ && discoverySocket_->waitUntilReady(true, 0)) {
                discovery_.poll(*discoverySocket_);
            }
            if (!socket_ || !socket_->waitUntilReady(true, 10)) continue;

            const int received = socket_->read(packet.data(), static_cast<int>(packet.size()), false);
            if (received < static_cast<int>(sizeof(FrameHeader))) continue;

            uint32_t magic = 0;
            std::memcpy(&magic, packet.data(), sizeof(magic));
            if (magic != kMagic) continue;
            const uint8_t ver = packet[4];

            if (ver == kProtocolVersion) {
                FrameHeader hdr {};
                std::memcpy(&hdr, packet.data(), sizeof(FrameHeader));
                if (!isHeaderValid(hdr)) continue;
                if (static_cast<size_t>(received) < sizeof(FrameHeader) + hdr.payloadBytes) continue;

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

                bytesTransferred_.fetch_add(static_cast<uint64_t>(received), std::memory_order_relaxed);
                activeProtocolVersion_.store(kProtocolVersion, std::memory_order_relaxed);
                submitCompleteFrame(hdr.sequence, hdr.sampleRate, hdr.numFrames,
                                    hdr.codec, hdr.channels,
                                    packet.data() + sizeof(FrameHeader), payloadLen,
                                    scratch, resampled);
            } else if (ver == kProtocolVersionV4) {
                if (received < static_cast<int>(sizeof(FrameHeaderV4))) continue;
                FrameHeaderV4 hdr {};
                std::memcpy(&hdr, packet.data(), sizeof(FrameHeaderV4));
                if (!isHeaderValidV4(hdr)) continue;
                if (static_cast<size_t>(received) < sizeof(FrameHeaderV4) + hdr.payloadBytes) continue;

                const uint32_t expectedId = streamId_.load(std::memory_order_relaxed);
                if (expectedId != 0 && hdr.streamId != expectedId) {
                    ignoredPackets_.fetch_add(1, std::memory_order_relaxed);
                    continue;
                }

                size_t plainLen = hdr.payloadBytes;
                const bool pktEncrypted = (hdr.flags & static_cast<uint8_t>(PacketFlags::Encrypted)) != 0;
                if (pktEncrypted != cipher_.isEnabled()) {
                    authFailedPackets_.fetch_add(1, std::memory_order_relaxed);
                    continue;
                }
                if (pktEncrypted) {
                    if (!cipher_.open(packet.data() + sizeof(FrameHeaderV4), hdr.payloadBytes,
                                      hdr.sequence * 64u + static_cast<uint32_t>(hdr.chunkIndex), plainLen)) {
                        authFailedPackets_.fetch_add(1, std::memory_order_relaxed);
                        continue;
                    }
                }

                bytesTransferred_.fetch_add(static_cast<uint64_t>(received), std::memory_order_relaxed);
                activeProtocolVersion_.store(kProtocolVersionV4, std::memory_order_relaxed);

                const size_t chunkStride = pktEncrypted
                    ? (kMaxChunkPayload - PacketCipher::kTagBytes)
                    : kMaxChunkPayload;
                const size_t offset = static_cast<size_t>(hdr.chunkIndex) * chunkStride;
                if (offset + plainLen > hdr.totalPayloadBytes || hdr.totalPayloadBytes > kMaxFramePayload)
                    continue;

                // Single-chunk fast path
                if (hdr.chunkCount == 1) {
                    submitCompleteFrame(hdr.sequence, hdr.sampleRate, hdr.numFrames,
                                        hdr.codec, hdr.channels,
                                        packet.data() + sizeof(FrameHeaderV4), plainLen,
                                        scratch, resampled);
                    continue;
                }

                // Find existing reassembly slot, an empty slot, or evict oldest
                ReassemblySlot* target = nullptr;
                ReassemblySlot* freeSlot = nullptr;
                ReassemblySlot* oldestSlot = &reassembly_[0];
                for (auto& r : reassembly_) {
                    if (r.inUse && r.seq == hdr.sequence) { target = &r; break; }
                    if (!r.inUse && freeSlot == nullptr) freeSlot = &r;
                    if (r.inUse && oldestSlot->inUse && static_cast<int32_t>(r.seq - oldestSlot->seq) < 0)
                        oldestSlot = &r;
                }

                if (target == nullptr) {
                    target = (freeSlot != nullptr) ? freeSlot : oldestSlot;
                    target->inUse = true;
                    target->seq = hdr.sequence;
                    target->sampleRate = hdr.sampleRate;
                    target->numFrames = hdr.numFrames;
                    target->totalPayloadBytes = hdr.totalPayloadBytes;
                    target->codec = hdr.codec;
                    target->channels = hdr.channels;
                    target->chunkCount = hdr.chunkCount;
                    target->receivedMask = 0;
                } else if (target->chunkCount != hdr.chunkCount || target->totalPayloadBytes != hdr.totalPayloadBytes) {
                    target->sampleRate = hdr.sampleRate;
                    target->numFrames = hdr.numFrames;
                    target->totalPayloadBytes = hdr.totalPayloadBytes;
                    target->codec = hdr.codec;
                    target->channels = hdr.channels;
                    target->chunkCount = hdr.chunkCount;
                    target->receivedMask = 0;
                }

                std::memcpy(target->data.data() + offset, packet.data() + sizeof(FrameHeaderV4), plainLen);
                target->receivedMask |= (1ULL << hdr.chunkIndex);

                const uint64_t fullMask = (hdr.chunkCount >= 64)
                    ? ~0ULL
                    : ((1ULL << hdr.chunkCount) - 1ULL);
                if (target->receivedMask == fullMask) {
                    target->inUse = false;
                    submitCompleteFrame(target->seq, target->sampleRate, target->numFrames,
                                        target->codec, target->channels,
                                        target->data.data(), target->totalPayloadBytes,
                                        scratch, resampled);
                }
            }
        }
    }
}

} // namespace lanbridge
`;

  const systemAudioCaptureHeader = `#pragma once
#include <juce_core/juce_core.h>
#include <atomic>
#include <cstdint>
#include <functional>

namespace lanbridge {

// Cross-platform system playback capture (WASAPI Loopback on Windows).
// Captures whatever audio is playing on the PC (browsers, players, games)
// without needing a virtual audio cable. Only active in Standalone TX mode.
class SystemAudioCapture : private juce::Thread {
public:
    using AudioCallback = std::function<void(const float* interleaved, int numFrames, int numChannels)>;

    SystemAudioCapture();
    ~SystemAudioCapture() override;

    static bool isSupported() noexcept;

    // Probes the current default render endpoint format (outputs 1 or 2 channels).
    // Returns true if a valid playback device was found.
    bool probeFormat(uint32_t& outSampleRate, int& outChannels);

    // Starts background loopback capture; callback is invoked on the capture thread.
    bool start(AudioCallback callback, uint32_t expectedSampleRate, int expectedChannels);
    void stop();

    bool isRunning() const noexcept { return running_.load(std::memory_order_relaxed); }
    uint32_t getSampleRate() const noexcept { return activeSampleRate_.load(std::memory_order_relaxed); }
    int getChannels() const noexcept { return activeChannels_.load(std::memory_order_relaxed); }
    juce::String getLastError() const;

private:
    void run() override;
    void setError(const juce::String& err);

    AudioCallback callback_;
    std::atomic<bool> running_ { false };
    std::atomic<uint32_t> activeSampleRate_ { 48000 };
    std::atomic<int> activeChannels_ { 2 };
    uint32_t expectedSampleRate_ = 48000;
    int expectedChannels_ = 2;

    mutable juce::CriticalSection errLock_;
    juce::String lastError_;
};

} // namespace lanbridge
`;

  const systemAudioCaptureCpp = `#include "SystemAudioCapture.h"
#include <algorithm>
#include <cmath>
#include <cstring>
#include <vector>

#if defined(_WIN32)
  #ifndef NOMINMAX
    #define NOMINMAX
  #endif
  #ifndef WIN32_LEAN_AND_MEAN
    #define WIN32_LEAN_AND_MEAN
  #endif
  #include <windows.h>
  #include <objbase.h>
  #include <mmdeviceapi.h>
  #include <audioclient.h>
  #include <mmreg.h>
#endif

namespace lanbridge {

#if defined(_WIN32)
namespace {

static const GUID kSubTypeIeeeFloat = {
    0x00000003, 0x0000, 0x0010,
    { 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71 }
};

static const GUID kSubTypePcm = {
    0x00000001, 0x0000, 0x0010,
    { 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71 }
};

static bool inspectWaveFormat(const WAVEFORMATEX* fmt, bool& outIsFloat, int& outBits, int& outSrcCh) noexcept {
    if (fmt == nullptr || fmt->nChannels == 0 || fmt->nSamplesPerSec == 0)
        return false;

    outSrcCh = static_cast<int>(fmt->nChannels);
    outBits = static_cast<int>(fmt->wBitsPerSample);
    outIsFloat = false;

    if (fmt->wFormatTag == WAVE_FORMAT_IEEE_FLOAT) {
        outIsFloat = (outBits == 32);
        return outIsFloat;
    }
    if (fmt->wFormatTag == WAVE_FORMAT_PCM) {
        return outBits == 16 || outBits == 24 || outBits == 32;
    }
    if (fmt->wFormatTag == WAVE_FORMAT_EXTENSIBLE && fmt->cbSize >= 22) {
        const auto* ext = reinterpret_cast<const WAVEFORMATEXTENSIBLE*>(fmt);
        if (IsEqualGUID(ext->SubFormat, kSubTypeIeeeFloat)) {
            outIsFloat = (outBits == 32);
            return outIsFloat;
        }
        if (IsEqualGUID(ext->SubFormat, kSubTypePcm)) {
            return outBits == 16 || outBits == 24 || outBits == 32;
        }
    }
    return false;
}

static inline float readSampleNormalized(const uint8_t* ptr, bool isFloat, int bits) noexcept {
    if (isFloat && bits == 32) {
        float v = 0.0f;
        std::memcpy(&v, ptr, sizeof(float));
        if (!std::isfinite(v)) return 0.0f;
        return (std::max)(-1.0f, (std::min)(1.0f, v));
    }
    if (bits == 16) {
        int16_t s = 0;
        std::memcpy(&s, ptr, sizeof(int16_t));
        return static_cast<float>(s) / 32768.0f;
    }
    if (bits == 24) {
        int32_t v = static_cast<int32_t>(ptr[0])
                  | (static_cast<int32_t>(ptr[1]) << 8)
                  | (static_cast<int32_t>(ptr[2]) << 16);
        if (v & 0x800000) v |= ~0xFFFFFF;
        return static_cast<float>(v) / 8388608.0f;
    }
    if (bits == 32) {
        int32_t s = 0;
        std::memcpy(&s, ptr, sizeof(int32_t));
        return static_cast<float>(static_cast<double>(s) / 2147483648.0);
    }
    return 0.0f;
}

template <typename T>
static void safeRelease(T*& p) noexcept {
    if (p != nullptr) {
        p->Release();
        p = nullptr;
    }
}

} // namespace
#endif

SystemAudioCapture::SystemAudioCapture()
    : juce::Thread("LanBridgeSysAudio") {}

SystemAudioCapture::~SystemAudioCapture() {
    stop();
}

bool SystemAudioCapture::isSupported() noexcept {
#if defined(_WIN32)
    return true;
#else
    return false;
#endif
}

void SystemAudioCapture::setError(const juce::String& err) {
    const juce::ScopedLock sl(errLock_);
    lastError_ = err;
}

juce::String SystemAudioCapture::getLastError() const {
    const juce::ScopedLock sl(errLock_);
    return lastError_;
}

bool SystemAudioCapture::probeFormat(uint32_t& outSampleRate, int& outChannels) {
#if defined(_WIN32)
    const HRESULT comHr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    const bool didInit = SUCCEEDED(comHr);

    IMMDeviceEnumerator* enumerator = nullptr;
    IMMDevice* device = nullptr;
    IAudioClient* client = nullptr;
    WAVEFORMATEX* mixFmt = nullptr;
    bool ok = false;

    HRESULT hr = CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL,
                                  __uuidof(IMMDeviceEnumerator), reinterpret_cast<void**>(&enumerator));
    if (SUCCEEDED(hr) && enumerator != nullptr) {
        hr = enumerator->GetDefaultAudioEndpoint(eRender, eConsole, &device);
    }
    if (SUCCEEDED(hr) && device != nullptr) {
        hr = device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, reinterpret_cast<void**>(&client));
    }
    if (SUCCEEDED(hr) && client != nullptr) {
        hr = client->GetMixFormat(&mixFmt);
    }
    if (SUCCEEDED(hr) && mixFmt != nullptr && mixFmt->nSamplesPerSec >= 8000 && mixFmt->nChannels >= 1) {
        outSampleRate = static_cast<uint32_t>(mixFmt->nSamplesPerSec);
        outChannels = (mixFmt->nChannels == 1) ? 1 : 2;
        activeSampleRate_.store(outSampleRate, std::memory_order_relaxed);
        activeChannels_.store(outChannels, std::memory_order_relaxed);
        ok = true;
    } else {
        setError(juce::String::fromUTF8("Не вдалося відкрити аудіовихід Windows (WASAPI)."));
    }

    if (mixFmt != nullptr) CoTaskMemFree(mixFmt);
    safeRelease(client);
    safeRelease(device);
    safeRelease(enumerator);
    if (didInit) CoUninitialize();
    return ok;
#else
    juce::ignoreUnused(outSampleRate, outChannels);
    setError(juce::String::fromUTF8("Захоплення звуку ПК доступне на Windows (WASAPI Loopback)."));
    return false;
#endif
}

bool SystemAudioCapture::start(AudioCallback callback, uint32_t expectedSampleRate, int expectedChannels) {
    stop();
    setError({});

#if !defined(_WIN32)
    juce::ignoreUnused(callback, expectedSampleRate, expectedChannels);
    setError(juce::String::fromUTF8("Захоплення звуку ПК доступне на Windows (WASAPI Loopback)."));
    return false;
#else
    callback_ = std::move(callback);
    expectedSampleRate_ = expectedSampleRate;
    expectedChannels_ = (expectedChannels == 1) ? 1 : 2;
    running_.store(true, std::memory_order_release);
    startThread(juce::Thread::Priority::high);
    return true;
#endif
}

void SystemAudioCapture::stop() {
    running_.store(false, std::memory_order_release);
    signalThreadShouldExit();
    stopThread(1200);
    callback_ = nullptr;
}

void SystemAudioCapture::run() {
#if defined(_WIN32)
    const HRESULT comHr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    const bool didInit = SUCCEEDED(comHr);

    std::vector<float> outBuf(4096 * 2, 0.0f);

    while (!threadShouldExit() && running_.load(std::memory_order_acquire)) {
        IMMDeviceEnumerator* enumerator = nullptr;
        IMMDevice* device = nullptr;
        IAudioClient* client = nullptr;
        IAudioCaptureClient* capture = nullptr;
        WAVEFORMATEX* mixFmt = nullptr;

        HRESULT hr = CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL,
                                      __uuidof(IMMDeviceEnumerator), reinterpret_cast<void**>(&enumerator));
        if (SUCCEEDED(hr) && enumerator != nullptr)
            hr = enumerator->GetDefaultAudioEndpoint(eRender, eConsole, &device);
        if (SUCCEEDED(hr) && device != nullptr)
            hr = device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, reinterpret_cast<void**>(&client));
        if (SUCCEEDED(hr) && client != nullptr)
            hr = client->GetMixFormat(&mixFmt);

        bool isFloat = false;
        int bits = 0;
        int srcCh = 0;
        const bool fmtOk = SUCCEEDED(hr) && inspectWaveFormat(mixFmt, isFloat, bits, srcCh);
        if (!fmtOk) {
            setError(juce::String::fromUTF8("Непідтримуваний формат виходу Windows."));
            if (mixFmt != nullptr) CoTaskMemFree(mixFmt);
            safeRelease(client);
            safeRelease(device);
            safeRelease(enumerator);
            wait(400);
            continue;
        }

        const uint32_t devRate = static_cast<uint32_t>(mixFmt->nSamplesPerSec);
        const int outCh = expectedChannels_;
        activeSampleRate_.store(devRate, std::memory_order_relaxed);
        activeChannels_.store(outCh, std::memory_order_relaxed);

        // Request 40 ms shared loopback buffer (low latency, glitch-free)
        const REFERENCE_TIME hnsBufferDuration = 400000;
        hr = client->Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK,
                                hnsBufferDuration, 0, mixFmt, nullptr);
        if (SUCCEEDED(hr))
            hr = client->GetService(__uuidof(IAudioCaptureClient), reinterpret_cast<void**>(&capture));
        if (SUCCEEDED(hr))
            hr = client->Start();

        if (FAILED(hr) || capture == nullptr) {
            setError(juce::String::fromUTF8("Не вдалося запустити WASAPI Loopback."));
            if (mixFmt != nullptr) CoTaskMemFree(mixFmt);
            safeRelease(capture);
            safeRelease(client);
            safeRelease(device);
            safeRelease(enumerator);
            wait(400);
            continue;
        }

        setError({});
        const int bytesPerSample = bits / 8;
        const int frameStride = srcCh * bytesPerSample;

        while (!threadShouldExit() && running_.load(std::memory_order_acquire)) {
            UINT32 packetFrames = 0;
            hr = capture->GetNextPacketSize(&packetFrames);
            if (hr == AUDCLNT_E_DEVICE_INVALIDATED || FAILED(hr))
                break; // Default speaker changed — reopen cleanly

            if (packetFrames == 0) {
                wait(2);
                continue;
            }

            while (packetFrames > 0 && !threadShouldExit() && running_.load(std::memory_order_acquire)) {
                BYTE* data = nullptr;
                UINT32 framesAvailable = 0;
                DWORD flags = 0;

                hr = capture->GetBuffer(&data, &framesAvailable, &flags, nullptr, nullptr);
                if (FAILED(hr)) break;

                const bool silent = (flags & AUDCLNT_BUFFERFLAGS_SILENT) != 0 || data == nullptr;
                UINT32 offset = 0;
                while (offset < framesAvailable) {
                    const UINT32 chunk = (std::min)(framesAvailable - offset, static_cast<UINT32>(1024));
                    const size_t needed = static_cast<size_t>(chunk) * static_cast<size_t>(outCh);
                    if (outBuf.size() < needed) outBuf.resize(needed, 0.0f);

                    if (silent) {
                        std::memset(outBuf.data(), 0, needed * sizeof(float));
                    } else {
                        const uint8_t* frameBase = data + static_cast<size_t>(offset) * static_cast<size_t>(frameStride);
                        for (UINT32 f = 0; f < chunk; ++f) {
                            const uint8_t* fp = frameBase + static_cast<size_t>(f) * static_cast<size_t>(frameStride);
                            if (outCh == 1) {
                                float mono = 0.0f;
                                for (int c = 0; c < srcCh; ++c)
                                    mono += readSampleNormalized(fp + c * bytesPerSample, isFloat, bits);
                                outBuf[f] = mono / static_cast<float>((std::max)(1, srcCh));
                            } else {
                                float l = readSampleNormalized(fp, isFloat, bits);
                                float r = (srcCh >= 2) ? readSampleNormalized(fp + bytesPerSample, isFloat, bits) : l;
                                // Fold surround/center channels gently if output is 5.1/7.1
                                if (srcCh > 2) {
                                    const float cSample = readSampleNormalized(fp + 2 * bytesPerSample, isFloat, bits) * 0.5f;
                                    l += cSample;
                                    r += cSample;
                                    for (int c = 4; c < srcCh; c += 2) {
                                        l += readSampleNormalized(fp + c * bytesPerSample, isFloat, bits) * 0.35f;
                                        if (c + 1 < srcCh)
                                            r += readSampleNormalized(fp + (c + 1) * bytesPerSample, isFloat, bits) * 0.35f;
                                    }
                                    l = (std::max)(-1.0f, (std::min)(1.0f, l));
                                    r = (std::max)(-1.0f, (std::min)(1.0f, r));
                                }
                                outBuf[f * 2 + 0] = l;
                                outBuf[f * 2 + 1] = r;
                            }
                        }
                    }

                    if (callback_) {
                        callback_(outBuf.data(), static_cast<int>(chunk), outCh);
                    }
                    offset += chunk;
                }

                capture->ReleaseBuffer(framesAvailable);
                hr = capture->GetNextPacketSize(&packetFrames);
                if (FAILED(hr)) break;
            }
        }

        client->Stop();
        if (mixFmt != nullptr) CoTaskMemFree(mixFmt);
        safeRelease(capture);
        safeRelease(client);
        safeRelease(device);
        safeRelease(enumerator);

        if (!threadShouldExit() && running_.load(std::memory_order_acquire))
            wait(250);
    }

    if (didInit) CoUninitialize();
#endif
}

} // namespace lanbridge
`;

  const multiChannelCaptureHeader = `#pragma once
#include <juce_audio_devices/juce_audio_devices.h>
#include <atomic>
#include <functional>
#include <mutex>
#include <vector>

namespace lanbridge {

// Direct multi-channel audio input capture (e.g. Behringer X AIR XR18 18-in USB interface)
// for the Standalone desktop app without requiring a DAW.
// Uses CoreAudio natively on macOS, ALSA/JACK on Linux, and ASIO on Windows
// (when built with -DENABLE_ASIO=ON -DASIO_SDK_DIR=...).
class MultiChannelCapture : private juce::AudioIODeviceCallback {
public:
    using AudioCallback = std::function<void(const float* interleaved, int numFrames, int numChannels)>;

    MultiChannelCapture();
    ~MultiChannelCapture() override;

    juce::AudioDeviceManager& getDeviceManager() noexcept { return deviceManager_; }

    // Ensures the device manager is initialized once (does not touch any active audio host device).
    void ensureInitialised();

    // Starts streaming up to desiredChannels active input channels from the selected device.
    // Returns false and sets getLastError() if no input device / channels are available.
    bool start(AudioCallback callback, int desiredChannels, uint32_t& outSampleRate, int& outActiveChannels);
    void stop();

    bool isRunning() const noexcept { return running_.load(std::memory_order_relaxed); }
    uint32_t getSampleRate() const noexcept { return sampleRate_.load(std::memory_order_relaxed); }
    int getChannels() const noexcept { return activeChannels_.load(std::memory_order_relaxed); }
    juce::String getDeviceName() const;
    juce::String getLastError() const;

    static bool hasAsioCompiled() noexcept {
#if defined(JUCE_ASIO) && JUCE_ASIO
        return true;
#else
        return false;
#endif
    }

private:
    void audioDeviceIOCallbackWithContext(const float* const* inputChannelData,
                                          int numInputChannels,
                                          float* const* outputChannelData,
                                          int numOutputChannels,
                                          int numSamples,
                                          const juce::AudioIODeviceCallbackContext& context) override;
    void audioDeviceAboutToStart(juce::AudioIODevice* device) override;
    void audioDeviceStopped() override;

    juce::AudioDeviceManager deviceManager_;
    bool initialised_ = false;
    AudioCallback callback_;
    int desiredChannels_ = 18;
    std::vector<float> scratch_;

    std::atomic<bool> running_ { false };
    std::atomic<uint32_t> sampleRate_ { 48000 };
    std::atomic<int> activeChannels_ { 0 };
    mutable std::mutex errorMutex_;
    juce::String lastError_;
};

} // namespace lanbridge
`;

  const multiChannelCaptureCpp = `#include "MultiChannelCapture.h"
#include "../Net/LanProtocol.h"
#include <algorithm>
#include <cstring>

namespace lanbridge {

MultiChannelCapture::MultiChannelCapture() = default;

MultiChannelCapture::~MultiChannelCapture() {
    stop();
}

void MultiChannelCapture::ensureInitialised() {
    if (initialised_) return;
    // Open up to 32 input channels and 0 output channels so we never fight the
    // Standalone window's output device or create feedback loops.
    const auto err = deviceManager_.initialiseWithDefaultDevices(static_cast<int>(kMaxChannels), 0);
    if (err.isNotEmpty()) {
        std::lock_guard<std::mutex> lock(errorMutex_);
        lastError_ = err;
    }
    initialised_ = true;
}

juce::String MultiChannelCapture::getDeviceName() const {
    if (auto* dev = deviceManager_.getCurrentAudioDevice())
        return dev->getName();
    return {};
}

juce::String MultiChannelCapture::getLastError() const {
    std::lock_guard<std::mutex> lock(errorMutex_);
    return lastError_;
}

bool MultiChannelCapture::start(AudioCallback callback, int desiredChannels,
                                uint32_t& outSampleRate, int& outActiveChannels) {
    stop();
    ensureInitialised();

    auto* dev = deviceManager_.getCurrentAudioDevice();
    if (dev == nullptr) {
        std::lock_guard<std::mutex> lock(errorMutex_);
        lastError_ = juce::String::fromUTF8("Аудіопристрій входу не обрано. Натисніть «Входи XR18...».");
        return false;
    }

    const int devInputs = dev->getInputChannelNames().size();
    if (devInputs <= 0) {
        std::lock_guard<std::mutex> lock(errorMutex_);
        lastError_ = juce::String::fromUTF8("Обраний пристрій не має вхідних каналів: ") + dev->getName();
        return false;
    }

    // Enable the first min(desiredChannels, devInputs) channels on the device if fewer are active
    const int targetCh = (std::max)(1, (std::min)(static_cast<int>(kMaxChannels), (std::min)(desiredChannels, devInputs)));
    auto setup = deviceManager_.getAudioDeviceSetup();
    int currentActiveCount = setup.inputChannels.countNumberOfSetBits();
    if (currentActiveCount < targetCh) {
        setup.useDefaultInputChannels = false;
        setup.inputChannels.clear();
        setup.inputChannels.setRange(0, targetCh, true);
        const auto err = deviceManager_.setAudioDeviceSetup(setup, true);
        if (err.isNotEmpty()) {
            std::lock_guard<std::mutex> lock(errorMutex_);
            lastError_ = err;
        }
        dev = deviceManager_.getCurrentAudioDevice();
        if (dev == nullptr) return false;
    }

    const double sr = dev->getCurrentSampleRate();
    outSampleRate = static_cast<uint32_t>((std::max)(8000.0, sr));
    outActiveChannels = (std::max)(1, (std::min)(targetCh, dev->getActiveInputChannels().countNumberOfSetBits()));

    desiredChannels_ = outActiveChannels;
    sampleRate_.store(outSampleRate, std::memory_order_relaxed);
    activeChannels_.store(outActiveChannels, std::memory_order_relaxed);
    scratch_.assign(static_cast<size_t>((std::max)(2048, dev->getCurrentBufferSizeSamples()) * outActiveChannels), 0.0f);

    {
        std::lock_guard<std::mutex> lock(errorMutex_);
        lastError_.clear();
    }

    callback_ = std::move(callback);
    running_.store(true, std::memory_order_release);
    deviceManager_.addAudioCallback(this);
    return true;
}

void MultiChannelCapture::stop() {
    running_.store(false, std::memory_order_release);
    if (initialised_)
        deviceManager_.removeAudioCallback(this);
    callback_ = nullptr;
    activeChannels_.store(0, std::memory_order_relaxed);
}

void MultiChannelCapture::audioDeviceAboutToStart(juce::AudioIODevice* device) {
    if (device == nullptr) return;
    const int buf = (std::max)(2048, device->getCurrentBufferSizeSamples());
    const int ch = (std::max)(1, desiredChannels_);
    if (scratch_.size() < static_cast<size_t>(buf * ch))
        scratch_.assign(static_cast<size_t>(buf * ch), 0.0f);
    sampleRate_.store(static_cast<uint32_t>((std::max)(8000.0, device->getCurrentSampleRate())), std::memory_order_relaxed);
}

void MultiChannelCapture::audioDeviceStopped() {}

void MultiChannelCapture::audioDeviceIOCallbackWithContext(
    const float* const* inputChannelData,
    int numInputChannels,
    float* const* outputChannelData,
    int numOutputChannels,
    int numSamples,
    const juce::AudioIODeviceCallbackContext&) {
    // Always silence any unused output buffers
    for (int ch = 0; ch < numOutputChannels; ++ch) {
        if (outputChannelData[ch] != nullptr)
            std::memset(outputChannelData[ch], 0, static_cast<size_t>(numSamples) * sizeof(float));
    }

    if (!running_.load(std::memory_order_acquire) || !callback_ || numSamples <= 0 || numInputChannels <= 0)
        return;

    const int chCount = (std::max)(1, (std::min)(desiredChannels_, static_cast<int>(kMaxChannels)));
    const size_t needed = static_cast<size_t>(numSamples * chCount);
    if (scratch_.size() < needed)
        return;

    for (int s = 0; s < numSamples; ++s) {
        for (int c = 0; c < chCount; ++c) {
            const float sample = (c < numInputChannels && inputChannelData[c] != nullptr)
                ? inputChannelData[c][s]
                : 0.0f;
            scratch_[static_cast<size_t>(s * chCount + c)] = sample;
        }
    }

    callback_(scratch_.data(), numSamples, chCount);
}

} // namespace lanbridge
`;

  const processorHeader = `#pragma once
#include <juce_audio_processors/juce_audio_processors.h>
#include "Net/UdpAudioTransport.h"
#include "Audio/SystemAudioCapture.h"
#include "Audio/MultiChannelCapture.h"
#include <array>
#include <atomic>
#include <mutex>
#include <vector>

struct ${targetName}Metrics {
    float bufferMs = 0.0f;
    float codecMs = 0.0f;
    float networkMs = 0.0f;
    float jitterMs = 0.0f;
    float totalMs = 0.0f;
    float wireKbps = 0.0f;
    float packetsPerSec = 0.0f;
    int bytesPerPacket = 0;
    int chunksPerFrame = 1;
    bool isChunkedV4 = false;
    bool mtuSafe = true;
    int activeChannels = 2;
    int requestedChannels = 2;
    bool opusRateWarning = false;
    bool asrcOff = false;
};

class ${targetName}AudioProcessor : public juce::AudioProcessor {
public:
    ${targetName}AudioProcessor();
    ~${targetName}AudioProcessor() override;

    void prepareToPlay(double sampleRate, int samplesPerBlock) override;
    void releaseResources() override;
    bool isBusesLayoutSupported(const BusesLayout& layouts) const override;
    void processBlock(juce::AudioBuffer<float>&, juce::MidiBuffer&) override;

    juce::AudioProcessorEditor* createEditor() override;
    bool hasEditor() const override { return true; }

    const juce::String getName() const override { return "${config.pluginName}"; }
    bool acceptsMidi() const override { return false; }
    bool producesMidi() const override { return false; }
    double getTailLengthSeconds() const override { return 0.0; }

    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram(int) override {}
    const juce::String getProgramName(int) override { return {}; }
    void changeProgramName(int, const juce::String&) override {}

    void getStateInformation(juce::MemoryBlock& destData) override;
    void setStateInformation(const void* data, int sizeInBytes) override;

    // Live UI actions (thread-safe)
    void applyNetworkSettings(const juce::String& host, int port,
                              const juce::String& streamName, const juce::String& psk);
    void applyPreset(int presetIndex, bool restartIfRunning = true);
    void startStream();
    void stopStream();
    bool isStreamRunning() const noexcept { return transport.isRunning(); }
    bool isStandaloneApp() const noexcept { return wrapperType == wrapperType_Standalone; }
    bool isSystemAudioSupported() const noexcept { return lanbridge::SystemAudioCapture::isSupported(); }
    bool isSystemAudioActive() const noexcept { return systemCaptureStreaming_.load(std::memory_order_relaxed); }
    juce::String getSystemAudioError() const { return systemCapture_.getLastError(); }
    bool isMultiCaptureActive() const noexcept { return multiCaptureStreaming_.load(std::memory_order_relaxed); }
    juce::String getMultiCaptureDeviceName() const { return multiCapture_.getDeviceName(); }
    juce::String getMultiCaptureError() const { return multiCapture_.getLastError(); }
    juce::AudioDeviceManager& getMultiCaptureManager() noexcept { multiCapture_.ensureInitialised(); return multiCapture_.getDeviceManager(); }
    static bool hasAsioCompiled() noexcept { return lanbridge::MultiChannelCapture::hasAsioCompiled(); }

    juce::String getTargetHost() const;
    int getTargetPort() const;
    juce::String getStreamName() const;
    juce::String getPskKey() const;
    double getCurrentSampleRate() const noexcept;
    int getHostChannels() const noexcept;
    int getSelectedBufferSamples() const;
    int getSelectedJitterPackets() const;
    int getSelectedChannels() const;
    int getSelectedTransportMode() const;
    float getEstimatedLatencyMs() const;
    ${targetName}Metrics getStreamMetrics() const;
    static juce::String getLocalIpSummary();

    juce::AudioProcessorValueTreeState apvts;
    lanbridge::UdpAudioTransport transport;

    std::atomic<float> meterPeakL { 0.0f };
    std::atomic<float> meterPeakR { 0.0f };
    std::atomic<float> meterCorrelation { 1.0f };

private:
    juce::AudioProcessorValueTreeState::ParameterLayout createParams();
    lanbridge::TransportConfig buildTransportConfig() const;
    float nextTestSample(int channel, int mode, double sampleRate) noexcept;

    mutable std::mutex settingsMutex_;
    juce::String targetHost_ { "239.255.10.10" };
    int targetPort_ = 49160;
    juce::String streamName_ { "Reaper Master" };
    juce::String pskKey_ { "" };

    std::atomic<double> currentSampleRate_ { 48000.0 };
    std::atomic<int> currentChannels_ { 2 };
    std::atomic<bool> wantRunning_ { true };
    std::atomic<bool> systemCaptureStreaming_ { false };
    std::atomic<bool> multiCaptureStreaming_ { false };
    lanbridge::SystemAudioCapture systemCapture_;
    lanbridge::MultiChannelCapture multiCapture_;
    std::vector<float> sysAudioScratch_;
    std::vector<float> multiScratch_;
    std::vector<float> interleavedScratch_;
    double testPhase_ = 0.0;
    std::array<double, 4> chordPhases_ { 0.0, 0.0, 0.0, 0.0 };
    double chordLfoPhase_ = 0.0;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(${targetName}AudioProcessor)
};
`;

  const processorCpp = `#include "PluginProcessor.h"
#include "PluginEditor.h"
#include <algorithm>
#include <cmath>

namespace {
constexpr double kTwoPi = 6.28318530717958647692;
constexpr double kChordFreqs[4] = { 261.63, 329.63, 392.00, 493.88 }; // Cmaj7
constexpr int kChannelTable[7] = { 1, 2, 4, 8, 18, 24, 32 };
}

${targetName}AudioProcessor::${targetName}AudioProcessor()
    : AudioProcessor(BusesProperties()
        .withInput("Input", juce::AudioChannelSet::stereo(), true)
        .withOutput("Output", juce::AudioChannelSet::stereo(), true)),
      apvts(*this, nullptr, "PARAMS", createParams()) {
    apvts.state.setProperty("targetHost", targetHost_, nullptr);
    apvts.state.setProperty("targetPort", targetPort_, nullptr);
    apvts.state.setProperty("streamName", streamName_, nullptr);
    apvts.state.setProperty("pskKey", pskKey_, nullptr);
}

${targetName}AudioProcessor::~${targetName}AudioProcessor() {
    systemCaptureStreaming_.store(false, std::memory_order_release);
    multiCaptureStreaming_.store(false, std::memory_order_release);
    systemCapture_.stop();
    multiCapture_.stop();
    transport.stopTransport();
}

juce::AudioProcessorValueTreeState::ParameterLayout ${targetName}AudioProcessor::createParams() {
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

int ${targetName}AudioProcessor::getSelectedBufferSamples() const {
    static constexpr int kSizes[] = { 32, 64, 128, 256, 512, 1024 };
    const int idx = juce::jlimit(0, 5, static_cast<int>(apvts.getRawParameterValue("buffer")->load()));
    return kSizes[idx];
}

int ${targetName}AudioProcessor::getSelectedJitterPackets() const {
    static constexpr int kCounts[] = { 0, 1, 2, 3, 4, 6, 8, 12 };
    const int idx = juce::jlimit(0, 7, static_cast<int>(apvts.getRawParameterValue("jitter")->load()));
    return kCounts[idx];
}

int ${targetName}AudioProcessor::getSelectedChannels() const {
    const int idx = juce::jlimit(0, 6, static_cast<int>(apvts.getRawParameterValue("channels")->load()));
    return kChannelTable[idx];
}

int ${targetName}AudioProcessor::getSelectedTransportMode() const {
    return juce::jlimit(0, 2, static_cast<int>(apvts.getRawParameterValue("transport")->load()));
}

juce::String ${targetName}AudioProcessor::getTargetHost() const {
    std::lock_guard<std::mutex> lock(settingsMutex_);
    return targetHost_;
}

int ${targetName}AudioProcessor::getTargetPort() const {
    std::lock_guard<std::mutex> lock(settingsMutex_);
    return targetPort_;
}

juce::String ${targetName}AudioProcessor::getStreamName() const {
    std::lock_guard<std::mutex> lock(settingsMutex_);
    return streamName_;
}

juce::String ${targetName}AudioProcessor::getPskKey() const {
    std::lock_guard<std::mutex> lock(settingsMutex_);
    return pskKey_;
}

double ${targetName}AudioProcessor::getCurrentSampleRate() const noexcept {
    if (multiCaptureStreaming_.load(std::memory_order_relaxed))
        return static_cast<double>(multiCapture_.getSampleRate());
    if (systemCaptureStreaming_.load(std::memory_order_relaxed))
        return static_cast<double>(systemCapture_.getSampleRate());
    return currentSampleRate_.load(std::memory_order_relaxed);
}

int ${targetName}AudioProcessor::getHostChannels() const noexcept {
    if (multiCaptureStreaming_.load(std::memory_order_relaxed))
        return multiCapture_.getChannels();
    if (systemCaptureStreaming_.load(std::memory_order_relaxed))
        return systemCapture_.getChannels();
    return currentChannels_.load(std::memory_order_relaxed);
}

${targetName}Metrics ${targetName}AudioProcessor::getStreamMetrics() const {
    ${targetName}Metrics m;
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

float ${targetName}AudioProcessor::getEstimatedLatencyMs() const {
    return getStreamMetrics().totalMs;
}

juce::String ${targetName}AudioProcessor::getLocalIpSummary() {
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

lanbridge::TransportConfig ${targetName}AudioProcessor::buildTransportConfig() const {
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

void ${targetName}AudioProcessor::applyNetworkSettings(const juce::String& host, int port,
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

void ${targetName}AudioProcessor::applyPreset(int presetIndex, bool restartIfRunning) {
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

void ${targetName}AudioProcessor::startStream() {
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

void ${targetName}AudioProcessor::stopStream() {
    wantRunning_.store(false, std::memory_order_relaxed);
    systemCaptureStreaming_.store(false, std::memory_order_release);
    multiCaptureStreaming_.store(false, std::memory_order_release);
    systemCapture_.stop();
    multiCapture_.stop();
    transport.stopTransport();
}

void ${targetName}AudioProcessor::prepareToPlay(double sampleRate, int samplesPerBlock) {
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

void ${targetName}AudioProcessor::releaseResources() {
    systemCaptureStreaming_.store(false, std::memory_order_release);
    multiCaptureStreaming_.store(false, std::memory_order_release);
    systemCapture_.stop();
    multiCapture_.stop();
    transport.stopTransport();
}

bool ${targetName}AudioProcessor::isBusesLayoutSupported(const BusesLayout& layouts) const {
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

float ${targetName}AudioProcessor::nextTestSample(int channel, int mode, double sampleRate) noexcept {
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

void ${targetName}AudioProcessor::processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer&) {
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

juce::AudioProcessorEditor* ${targetName}AudioProcessor::createEditor() {
    return new ${targetName}AudioProcessorEditor(*this);
}

void ${targetName}AudioProcessor::getStateInformation(juce::MemoryBlock& destData) {
    if (auto xml = apvts.copyState().createXml())
        copyXmlToBinary(*xml, destData);
}

void ${targetName}AudioProcessor::setStateInformation(const void* data, int sizeInBytes) {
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
    return new ${targetName}AudioProcessor();
}
`;

  const lanBridgeLogoHeader = `#pragma once
#include <cstdint>
#include <cstddef>

namespace lanbridge {
namespace assets {

// Embedded 72x72 PNG emblem for VST3 / AU / CLAP / Standalone header bar
static constexpr unsigned char kLogoPng[] = {
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x48, 0x00, 0x00, 0x00, 0x48, 0x08, 0x02, 0x00, 0x00, 0x00, 0xda, 0x8f, 0x24,
    0x10, 0x00, 0x00, 0x18, 0x0f, 0x49, 0x44, 0x41, 0x54, 0x68, 0xde, 0x9d, 0x5b, 0x69, 0x94, 0x1c,
    0xd5, 0x75, 0xbe, 0xf7, 0x55, 0x55, 0x6f, 0xd3, 0x3d, 0xd3, 0x3d, 0xab, 0x46, 0xdb, 0x20, 0x09,
    0x81, 0x84, 0x84, 0x10, 0x20, 0x11, 0x76, 0x84, 0x58, 0x6d, 0x20, 0x1c, 0x13, 0xc0, 0x90, 0x63,
    0xe0, 0x98, 0xc4, 0x38, 0x0e, 0x71, 0x8c, 0x6d, 0xec, 0xf8, 0xb0, 0x85, 0xc4, 0x36, 0x76, 0x6c,
    0x1f, 0x1f, 0x6f, 0xe0, 0x78, 0x05, 0x1b, 0x02, 0x06, 0x5b, 0x60, 0x02, 0x06, 0x1b, 0xcc, 0x22,
    0x10, 0xc8, 0x08, 0x0c, 0xda, 0x90, 0x40, 0x0b, 0x5a, 0x06, 0x6d, 0xa3, 0x19, 0xf5, 0x2c, 0xbd,
    0x56, 0xd5, 0xbb, 0x37, 0x3f, 0xaa, 0xea, 0xd5, 0x7b, 0xd5, 0x23, 0x9c, 0xe3, 0xfe, 0x33, 0x3d,
    0xd5, 0xd5, 0xd5, 0xef, 0xbe, 0x7b, 0xef, 0x77, 0xb7, 0xef, 0x61, 0xb1, 0x6b, 0x0a, 0x1c, 0xe6,
    0x85, 0x00, 0x1c, 0xbd, 0x81, 0xe8, 0x7d, 0xeb, 0xa7, 0x7f, 0xc5, 0x4b, 0x3d, 0x10, 0x11, 0x80,
    0xff, 0xfa, 0xe7, 0x1c, 0xf6, 0xc5, 0x2c, 0x26, 0x59, 0xb2, 0xfa, 0xf4, 0x2f, 0x2d, 0x4b, 0xbf,
    0x82, 0xe6, 0xa7, 0x93, 0x7e, 0x65, 0x92, 0x3b, 0xd9, 0xd8, 0x3b, 0xfd, 0x1e, 0xfc, 0x4b, 0x8f,
    0xfa, 0x20, 0xb9, 0x00, 0x04, 0x30, 0x03, 0x26, 0xef, 0x46, 0xed, 0xcf, 0xa4, 0x1f, 0xa1, 0xf9,
    0x86, 0x5b, 0x3e, 0x6d, 0x5d, 0x9f, 0xbe, 0x50, 0xd6, 0x6c, 0x41, 0x00, 0x20, 0xa2, 0x7e, 0x43,
    0xf8, 0x91, 0x76, 0x11, 0xcd, 0x27, 0x43, 0xcb, 0x1a, 0x5a, 0x84, 0x47, 0x1b, 0x10, 0x5b, 0x95,
    0xc3, 0xd1, 0x76, 0x7e, 0xc0, 0x56, 0xb1, 0xf9, 0x86, 0x8d, 0x75, 0x23, 0x00, 0x9b, 0x57, 0x26,
    0xd5, 0x73, 0xbc, 0xa3, 0xac, 0xad, 0x92, 0x23, 0x73, 0x4a, 0x3c, 0xd6, 0x10, 0xdb, 0x58, 0x09,
    0xa2, 0xfa, 0x42, 0xf4, 0xb2, 0x13, 0xbe, 0xc4, 0x93, 0xa9, 0x15, 0x5b, 0xe4, 0xc1, 0x68, 0x47,
    0xc3, 0xa7, 0xaa, 0x67, 0x06, 0x4a, 0x66, 0xed, 0x37, 0x10, 0x81, 0x01, 0x83, 0xef, 0x21, 0x20,
    0x20, 0x03, 0x00, 0x33, 0x02, 0xb2, 0xf6, 0x5c, 0x0c, 0x1f, 0x07, 0x0c, 0xd1, 0x1d, 0x09, 0xd1,
    0xb5, 0x95, 0x63, 0x72, 0x83, 0x5a, 0xae, 0x23, 0xd8, 0xad, 0x7b, 0x6f, 0xec, 0x47, 0xa0, 0x4f,
    0x66, 0xc4, 0xd8, 0x23, 0x02, 0x41, 0x10, 0x38, 0xf8, 0x1f, 0xd9, 0x44, 0x14, 0xd6, 0xac, 0x11,
    0xa3, 0x2f, 0xc4, 0xf6, 0xa7, 0x2e, 0x70, 0x84, 0x1e, 0xad, 0xbf, 0x1e, 0x49, 0xa0, 0x6d, 0x2a,
    0x02, 0x82, 0x40, 0x66, 0x46, 0x43, 0x31, 0x80, 0xda, 0x22, 0x21, 0xa1, 0xb1, 0x0f, 0x82, 0x0d,
    0x66, 0x44, 0x64, 0x00, 0x29, 0x7d, 0x00, 0x14, 0x42, 0x08, 0x21, 0x10, 0x80, 0x51, 0x13, 0x17,
    0x58, 0x3d, 0x1d, 0x8d, 0x8d, 0xd1, 0x17, 0x1e, 0x1b, 0x67, 0xa0, 0x36, 0x66, 0xb5, 0x26, 0x44,
    0xdd, 0x8a, 0x18, 0x40, 0x18, 0x8a, 0x0a, 0xf4, 0xc0, 0xcc, 0xe4, 0x13, 0x03, 0x5b, 0x42, 0xe8,
    0xdf, 0xe0, 0xc3, 0xc0, 0x89, 0x7d, 0x38, 0xdb, 0xe5, 0x68, 0x33, 0xa4, 0xef, 0x5b, 0xb6, 0x5d,
    0x2c, 0x75, 0xb6, 0xe5, 0x72, 0xb6, 0xe3, 0x58, 0xc2, 0x42, 0xc4, 0xf0, 0x33, 0x44, 0x8c, 0x4c,
    0x52, 0xbb, 0x12, 0xbf, 0x8f, 0x01, 0x08, 0x81, 0x81, 0x83, 0x3f, 0x81, 0x8c, 0xa1, 0x67, 0xaa,
    0xbf, 0x00, 0x4c, 0x81, 0x09, 0x72, 0x68, 0x09, 0xcc, 0xea, 0x3d, 0x03, 0x4b, 0x29, 0x7d, 0xcf,
    0xab, 0xd5, 0x6a, 0x95, 0x4a, 0xc5, 0xf7, 0x7d, 0xcb, 0xb2, 0x22, 0xdb, 0x08, 0x0d, 0x3f, 0xe1,
    0xc3, 0x58, 0xec, 0x9a, 0x82, 0x93, 0xc9, 0xcd, 0x08, 0x08, 0x40, 0x92, 0x3a, 0x3a, 0x8a, 0xc5,
    0x52, 0x09, 0x10, 0xa5, 0xf4, 0x49, 0x12, 0x00, 0xa0, 0x08, 0x16, 0x2e, 0x04, 0x86, 0x2f, 0xe5,
    0xc0, 0x88, 0xa1, 0xf7, 0x21, 0x20, 0x60, 0x42, 0x89, 0x9c, 0xb0, 0x8a, 0x48, 0x8e, 0x68, 0xf5,
    0xcc, 0x1c, 0x08, 0x17, 0x08, 0xcc, 0xf1, 0x67, 0xcc, 0x1c, 0x3c, 0xd7, 0xb2, 0x6c, 0x00, 0x1e,
    0x1d, 0x1d, 0x1d, 0x1b, 0x1b, 0xb3, 0x84, 0x50, 0xce, 0x92, 0x50, 0x39, 0x00, 0xdb, 0x93, 0xda,
    0x61, 0xb0, 0x32, 0x29, 0x65, 0x4f, 0x4f, 0x4f, 0x3e, 0x5f, 0xa8, 0x37, 0xea, 0x4c, 0x84, 0x28,
    0x84, 0x10, 0x28, 0x30, 0xb0, 0x4f, 0x65, 0x0d, 0x81, 0x49, 0x22, 0x87, 0xce, 0x11, 0x28, 0x85,
    0x91, 0x03, 0xd3, 0xd3, 0x76, 0x2d, 0x34, 0x45, 0x8e, 0x05, 0x0b, 0x7c, 0x4e, 0x13, 0x2d, 0x96,
    0x2a, 0xb8, 0xaa, 0x3e, 0x65, 0x62, 0x66, 0x66, 0xd7, 0x75, 0x11, 0xb1, 0x58, 0x2c, 0xa6, 0x9c,
    0xd4, 0xf0, 0xf0, 0x41, 0x14, 0x02, 0x93, 0x22, 0x85, 0x6a, 0x11, 0xca, 0xf9, 0x59, 0x0b, 0x2f,
    0x00, 0x28, 0x7d, 0xbf, 0xab, 0xab, 0x3b, 0x93, 0xc9, 0x4e, 0x54, 0x26, 0x80, 0x59, 0x08, 0x11,
    0x5a, 0x60, 0x84, 0xc2, 0xca, 0x8a, 0x0c, 0x3c, 0x0c, 0xa0, 0x3e, 0x02, 0xcc, 0x38, 0x18, 0xb0,
    0x86, 0x9b, 0x6c, 0x48, 0x15, 0x0b, 0xaa, 0x90, 0x56, 0x77, 0x05, 0x03, 0xc9, 0x40, 0x08, 0xc1,
    0xcc, 0x95, 0x6a, 0x35, 0x9d, 0x49, 0x77, 0x76, 0x77, 0x4b, 0x29, 0x01, 0xd1, 0x5c, 0x79, 0xf8,
    0x35, 0xa1, 0x21, 0x64, 0x8c, 0xbc, 0x52, 0xca, 0xb6, 0x7c, 0x3e, 0x9b, 0xcd, 0x34, 0x1a, 0x75,
    0x4b, 0x58, 0x1c, 0x47, 0x03, 0xcd, 0x67, 0xc3, 0x6d, 0xc7, 0x68, 0xad, 0x9a, 0x93, 0x46, 0xc8,
    0x98, 0x70, 0x70, 0x2d, 0x7f, 0xe2, 0xd8, 0xe2, 0x75, 0x94, 0x89, 0x75, 0x04, 0x80, 0xea, 0x5d,
    0x28, 0x34, 0x33, 0x10, 0x31, 0x00, 0x58, 0x42, 0xd4, 0x1b, 0xf5, 0x4c, 0x3a, 0x53, 0x28, 0x14,
    0xa4, 0xef, 0x6b, 0xdb, 0x11, 0x3f, 0x5a, 0x24, 0xb2, 0x87, 0x60, 0xf1, 0x02, 0xb1, 0x50, 0x28,
    0x34, 0x5d, 0x37, 0x30, 0x25, 0x8c, 0x8c, 0x1e, 0xb4, 0xc0, 0xcd, 0x00, 0xc0, 0x18, 0x59, 0x10,
    0xb3, 0xb1, 0xe6, 0x18, 0xd3, 0xb5, 0xa5, 0x45, 0xb2, 0xa2, 0x06, 0x0d, 0x3a, 0xc0, 0x87, 0x57,
    0x18, 0xd5, 0x16, 0xea, 0x8f, 0x62, 0x16, 0x00, 0x22, 0x84, 0x54, 0x10, 0x28, 0x5c, 0xb7, 0x59,
    0xc8, 0xe7, 0x03, 0x1d, 0x62, 0x00, 0xaf, 0x9a, 0x7a, 0x44, 0x4b, 0x42, 0x84, 0x44, 0x94, 0xce,
    0x64, 0x10, 0x91, 0x89, 0xf5, 0x74, 0x0e, 0x94, 0x09, 0xea, 0xa0, 0x1e, 0x78, 0x39, 0x28, 0xf1,
    0xa3, 0xe0, 0x1a, 0x2e, 0xd2, 0x70, 0x28, 0xe5, 0x35, 0x21, 0x50, 0x2a, 0x7f, 0x8a, 0xb5, 0xcb,
    0xea, 0x76, 0xe5, 0x3c, 0xfa, 0x0e, 0x04, 0x7a, 0x0c, 0x9f, 0x47, 0x04, 0x00, 0x99, 0x6c, 0x96,
    0x88, 0x74, 0xff, 0xc2, 0x28, 0x53, 0x03, 0x34, 0x52, 0x1e, 0x66, 0xe6, 0x54, 0x2a, 0x15, 0xdf,
    0x8d, 0xba, 0xe5, 0xa9, 0x4d, 0x8c, 0x97, 0x18, 0xc9, 0xc9, 0x0a, 0xc6, 0x94, 0xac, 0xfa, 0xd2,
    0x21, 0xfa, 0x42, 0xfc, 0x04, 0xe5, 0x65, 0x1c, 0xeb, 0x4f, 0xfb, 0x32, 0x32, 0xc6, 0x26, 0x1b,
    0xdc, 0x4e, 0x3a, 0xf4, 0x00, 0x4a, 0xa2, 0x54, 0xca, 0xd1, 0xfd, 0x43, 0xc9, 0x67, 0xb3, 0x66,
    0x8a, 0xa8, 0xf9, 0x28, 0x11, 0x85, 0xdb, 0xc3, 0x10, 0x60, 0x1e, 0x30, 0x47, 0xf8, 0xcd, 0x0c,
    0x88, 0x0c, 0x8c, 0x1c, 0x86, 0x57, 0x56, 0x69, 0xab, 0xfe, 0x2b, 0x22, 0xda, 0x2d, 0xc6, 0x70,
    0xa7, 0x63, 0x47, 0xe5, 0x49, 0x94, 0x19, 0xab, 0x84, 0xd5, 0x3e, 0x44, 0x12, 0x07, 0xff, 0xe8,
    0xf6, 0xc5, 0xc8, 0xc4, 0x2c, 0x84, 0x15, 0x2e, 0xcf, 0x44, 0x0a, 0x3b, 0x91, 0xa1, 0x06, 0xf6,
    0x1a, 0x87, 0x4e, 0x15, 0x54, 0x99, 0xe3, 0x74, 0x39, 0x48, 0x72, 0x03, 0xa9, 0x38, 0x40, 0x7b,
    0x66, 0x14, 0x2a, 0x12, 0x47, 0xde, 0x14, 0x6e, 0x8a, 0x7a, 0x16, 0x20, 0x02, 0x41, 0xc2, 0xe4,
    0x34, 0xa0, 0xd7, 0x8c, 0xde, 0xd0, 0x3c, 0x70, 0x1c, 0x19, 0x14, 0xb4, 0x24, 0xa0, 0x99, 0x13,
    0x25, 0x8a, 0xad, 0xe3, 0x16, 0xc7, 0x4f, 0x25, 0x00, 0x4b, 0x43, 0x99, 0x30, 0x7b, 0x0a, 0xfc,
    0x2b, 0x94, 0x18, 0x85, 0xe6, 0x42, 0x88, 0x5a, 0xe6, 0x8b, 0x88, 0x51, 0xc6, 0x04, 0x4c, 0x8c,
    0xa8, 0x74, 0xc0, 0x46, 0xea, 0xae, 0x5b, 0x5e, 0xe4, 0x06, 0x6a, 0x4f, 0x03, 0xab, 0xc5, 0x58,
    0x66, 0x06, 0xcd, 0xbc, 0x75, 0x5d, 0x2b, 0xb9, 0xf4, 0x58, 0x61, 0xb7, 0x96, 0x71, 0xc4, 0x26,
    0xbe, 0x29, 0x5c, 0x54, 0x1e, 0xaf, 0xdc, 0x3e, 0xbe, 0x10, 0xe5, 0x7e, 0x11, 0xc4, 0x05, 0xf1,
    0x1b, 0x39, 0x11, 0x37, 0xb5, 0x6c, 0x5c, 0xc3, 0x51, 0xd4, 0x32, 0x10, 0x05, 0x49, 0xa8, 0x42,
    0x2b, 0x6b, 0x16, 0xca, 0x93, 0x94, 0x2b, 0x31, 0x0e, 0xa0, 0xe6, 0x63, 0xb1, 0x56, 0x0d, 0xd5,
    0x71, 0x0c, 0x57, 0xa8, 0xe2, 0x15, 0x27, 0x4b, 0xae, 0xb8, 0x00, 0x40, 0xe5, 0x67, 0xa0, 0xd2,
    0x8d, 0xc0, 0xb7, 0x54, 0xfe, 0x88, 0xa0, 0x2b, 0x89, 0x35, 0x14, 0xd2, 0x1d, 0x29, 0xd4, 0x9b,
    0x7e, 0x35, 0x06, 0x5b, 0x26, 0x66, 0x30, 0xab, 0x35, 0x8e, 0x76, 0x38, 0xda, 0x8d, 0x70, 0x8d,
    0x36, 0x18, 0xc5, 0x18, 0xab, 0x6f, 0xb0, 0xf2, 0x78, 0xa5, 0x18, 0xc6, 0xb8, 0x6c, 0x09, 0xf4,
    0x18, 0x96, 0x5a, 0xa1, 0xee, 0x18, 0x01, 0x80, 0xa2, 0x5c, 0x1f, 0x05, 0x82, 0x2f, 0xa5, 0xeb,
    0xf9, 0xbe, 0x4f, 0x52, 0x86, 0x78, 0x28, 0x10, 0x84, 0x40, 0xc7, 0x16, 0x29, 0xc7, 0xb6, 0x2c,
    0x8b, 0x19, 0x98, 0x88, 0x5b, 0x05, 0x8b, 0x34, 0x1a, 0xc5, 0xc8, 0x08, 0x4e, 0x03, 0x8f, 0xe5,
    0x18, 0x55, 0x81, 0x93, 0x69, 0x0b, 0x27, 0xca, 0x16, 0x2d, 0x8e, 0xe8, 0x69, 0x85, 0x96, 0x1c,
    0x21, 0xc4, 0x9a, 0x08, 0xb4, 0x14, 0x69, 0x2a, 0xb2, 0x56, 0x60, 0x06, 0x4b, 0x20, 0x10, 0x55,
    0x1a, 0x4d, 0x8f, 0x30, 0x9f, 0x2f, 0x4c, 0x9b, 0xd6, 0x3f, 0xbd, 0xbf, 0x34, 0xad, 0xaf, 0xd8,
    0x51, 0x48, 0x03, 0xc0, 0xd8, 0x78, 0x63, 0xef, 0xd0, 0xd8, 0xe0, 0xbe, 0xf2, 0xfe, 0xa1, 0x91,
    0xb1, 0xf1, 0xaa, 0x23, 0x38, 0x9b, 0x71, 0x84, 0x10, 0x52, 0x72, 0x2c, 0x06, 0x68, 0x59, 0x57,
    0xa2, 0xd5, 0xc3, 0x4a, 0xc5, 0x00, 0x10, 0xb8, 0x8d, 0x56, 0x86, 0x2a, 0xd4, 0x56, 0x82, 0xa1,
    0x66, 0xcd, 0x66, 0x02, 0x1e, 0x9a, 0x23, 0x23, 0x63, 0x6c, 0xfa, 0x08, 0xa6, 0xea, 0xa2, 0x60,
    0x8f, 0x08, 0x3c, 0x36, 0x5e, 0xb5, 0xd3, 0xb9, 0x25, 0xc7, 0x2f, 0x58, 0xb6, 0x64, 0xe0, 0xb4,
    0x05, 0xdd, 0xc7, 0xcc, 0xe9, 0x70, 0xd2, 0xd4, 0x98, 0xa8, 0x55, 0xeb, 0x4d, 0x66, 0x68, 0xcb,
    0xe6, 0xb2, 0xed, 0x6d, 0x9e, 0xcb, 0x1b, 0xb7, 0x1d, 0x7a, 0x75, 0xfd, 0xc1, 0x17, 0xdf, 0xd8,
    0xb5, 0x76, 0xd3, 0x2e, 0xaf, 0x59, 0x6b, 0xcb, 0xa5, 0x10, 0x90, 0x99, 0x34, 0x2c, 0xd1, 0x93,
    0x64, 0x8e, 0x53, 0x7e, 0x2d, 0xff, 0x54, 0x15, 0x8f, 0xd1, 0x6e, 0x41, 0x04, 0xe6, 0xb0, 0x6c,
    0x51, 0xb6, 0x4e, 0xc0, 0x2c, 0x65, 0xb1, 0x58, 0xb2, 0x6c, 0x3b, 0xcc, 0x31, 0x94, 0x97, 0xa8,
    0x77, 0x61, 0x15, 0x16, 0xd5, 0x65, 0x80, 0x80, 0x60, 0x59, 0x56, 0xb3, 0xd9, 0x74, 0xa5, 0x7d,
    0xfe, 0x99, 0xc7, 0x5e, 0x7b, 0xde, 0xc0, 0xc2, 0x01, 0xbb, 0xb3, 0xcb, 0x19, 0x2b, 0xd7, 0x1f,
    0x7d, 0xf6, 0x9d, 0xc7, 0x57, 0x6e, 0xdb, 0x32, 0x38, 0xba, 0xf7, 0x60, 0x95, 0x19, 0xa6, 0xf5,
    0xb4, 0x1d, 0x35, 0x50, 0xba, 0xe4, 0x8c, 0xd9, 0x7f, 0x77, 0xde, 0xfc, 0x62, 0x29, 0x37, 0x72,
    0x88, 0x37, 0xef, 0x91, 0x3f, 0x7f, 0x72, 0xf3, 0x33, 0xab, 0xde, 0xce, 0xda, 0x94, 0x4e, 0xa7,
    0x7c, 0x49, 0x1c, 0x3b, 0x62, 0x9c, 0x39, 0xc6, 0x85, 0x4c, 0x0c, 0x02, 0x1c, 0xe8, 0xac, 0x3c,
    0x5a, 0xb6, 0x84, 0x15, 0xd4, 0x35, 0x71, 0x40, 0x2b, 0x75, 0x4d, 0x89, 0xf2, 0x21, 0x00, 0x66,
    0x62, 0x62, 0xa2, 0x8e, 0x8e, 0xa2, 0x6d, 0xdb, 0x6c, 0x16, 0x59, 0x10, 0x4b, 0x13, 0xd7, 0x97,
    0xc1, 0xe7, 0xb6, 0x6d, 0x8d, 0x57, 0x1a, 0x7d, 0x3d, 0xdd, 0x77, 0xdd, 0x78, 0xc6, 0x82, 0xa9,
    0x72, 0xcf, 0xd0, 0xc4, 0xd1, 0xb3, 0x7a, 0x9f, 0x78, 0x69, 0xcb, 0x37, 0x7e, 0xb1, 0x66, 0xdb,
    0x9e, 0x89, 0x5c, 0x36, 0x63, 0xd9, 0xce, 0xe5, 0x67, 0xcf, 0x92, 0x44, 0x8f, 0xad, 0xdc, 0x05,
    0xec, 0x8f, 0x4f, 0x54, 0x8f, 0x9c, 0xd6, 0x7e, 0xdb, 0x27, 0x4e, 0xbf, 0xe8, 0x8c, 0xa3, 0xd7,
    0xbd, 0xfd, 0xde, 0xb4, 0x9e, 0xb6, 0x2d, 0xe5, 0xe2, 0x1d, 0xff, 0xfd, 0xf2, 0xfb, 0x7b, 0xf6,
    0xb4, 0xe7, 0xb3, 0x52, 0x92, 0x56, 0x61, 0xc6, 0x9e, 0xa6, 0x25, 0xc5, 0x51, 0xaa, 0x82, 0x48,
    0x44, 0xa3, 0x63, 0x65, 0x21, 0x2c, 0x01, 0xa8, 0x00, 0x0a, 0x01, 0xac, 0x6c, 0x2e, 0x6f, 0x74,
    0x45, 0x91, 0x19, 0x38, 0x9d, 0x4e, 0x0b, 0x14, 0x1c, 0xed, 0x01, 0x87, 0x92, 0xa0, 0xd9, 0x90,
    0xc3, 0xa0, 0xa5, 0x61, 0x59, 0x58, 0x1e, 0x6f, 0x9c, 0xb6, 0x64, 0xde, 0xff, 0xdc, 0x7e, 0xea,
    0x96, 0x0d, 0x6b, 0xee, 0x7f, 0xfe, 0xe0, 0xd2, 0x53, 0xcf, 0xf9, 0xee, 0x03, 0xab, 0xee, 0xbc,
    0xe7, 0x39, 0x5f, 0xa4, 0xfb, 0xfb, 0xba, 0x3a, 0x4b, 0x85, 0x5a, 0x93, 0xfe, 0xf3, 0x93, 0x8b,
    0x8f, 0x3b, 0xba, 0xfb, 0xd7, 0xcf, 0x0f, 0xa6, 0x33, 0xd9, 0xce, 0x62, 0x61, 0xbc, 0xe6, 0x3f,
    0xfc, 0x87, 0x0d, 0xe3, 0x75, 0x58, 0xbc, 0xf4, 0xec, 0x7b, 0x1e, 0x59, 0x33, 0x23, 0x3b, 0xf4,
    0x85, 0x6b, 0x96, 0x6c, 0x1c, 0x74, 0xdf, 0xdd, 0x31, 0x94, 0x4d, 0x5b, 0x4c, 0x5a, 0xd4, 0xd6,
    0xa0, 0x14, 0x12, 0x15, 0x16, 0x02, 0x30, 0x37, 0x9a, 0x0d, 0x81, 0x02, 0x51, 0xe8, 0x6e, 0x65,
    0x65, 0x72, 0x79, 0x03, 0x3f, 0x98, 0x01, 0x38, 0x9d, 0xca, 0x28, 0xb5, 0xaa, 0xa2, 0x20, 0x19,
    0x44, 0x00, 0x20, 0x90, 0x6a, 0xc2, 0xfd, 0xf0, 0xe9, 0x47, 0xdf, 0xfd, 0xcf, 0x47, 0x7e, 0xf3,
    0xa7, 0x4f, 0xff, 0xe2, 0x15, 0xba, 0xfd, 0xdf, 0xfe, 0xe5, 0x07, 0x3f, 0x79, 0xf8, 0xde, 0x15,
    0x2f, 0xcd, 0x9c, 0x39, 0x2d, 0xdf, 0x96, 0xf3, 0x25, 0xd7, 0x9b, 0xd2, 0xf5, 0xfc, 0x8b, 0x4e,
    0xe9, 0xaf, 0xd6, 0xdc, 0xe7, 0xfe, 0xbc, 0xff, 0x33, 0x57, 0xcc, 0x1b, 0x1e, 0x75, 0xab, 0x2e,
    0x74, 0xb4, 0xe7, 0x9f, 0x59, 0xb5, 0xc1, 0xf7, 0xe9, 0x86, 0x4f, 0x5c, 0x7f, 0xf3, 0xb7, 0x9e,
    0x7c, 0x7f, 0xfb, 0xfa, 0xef, 0x7d, 0xf6, 0x8c, 0xc1, 0x31, 0xe7, 0xad, 0x4d, 0x7b, 0x33, 0x19,
    0x41, 0xc4, 0xba, 0x23, 0x45, 0x89, 0x29, 0x27, 0xaa, 0x26, 0x66, 0x68, 0x36, 0x1b, 0x22, 0xc8,
    0x7b, 0x34, 0x8d, 0xd9, 0x93, 0x74, 0x0b, 0xd8, 0x68, 0xf9, 0x84, 0xd1, 0x16, 0x02, 0xf4, 0xd7,
    0x42, 0x21, 0xb3, 0x65, 0x89, 0xd1, 0x89, 0xe6, 0x79, 0x27, 0xcf, 0xfd, 0xd6, 0xc7, 0x07, 0x3e,
    0x7d, 0xd7, 0x13, 0x8f, 0xbf, 0xd9, 0x7c, 0xfa, 0x37, 0x5f, 0x7b, 0x68, 0xc5, 0xa3, 0x0f, 0xfe,
    0xef, 0xca, 0xd9, 0xb3, 0x8e, 0x10, 0x28, 0x7c, 0x9f, 0x8b, 0xf9, 0xd4, 0x91, 0xd3, 0x0b, 0x2f,
    0xaf, 0xdb, 0x8f, 0xc0, 0xd2, 0xf7, 0x32, 0x0e, 0xde, 0x74, 0xe5, 0xdc, 0xf5, 0x5b, 0x0f, 0x6e,
    0xda, 0xe5, 0x97, 0x0a, 0xa9, 0x39, 0xb3, 0x06, 0x1e, 0xfc, 0xed, 0x0b, 0xb9, 0xb6, 0xc2, 0x37,
    0xbf, 0x7c, 0xf3, 0xe5, 0x1f, 0xff, 0xe2, 0x58, 0xed, 0x89, 0x6f, 0x7f, 0x76, 0x79, 0x65, 0x62,
    0xe2, 0x0f, 0xab, 0xb7, 0x77, 0xe4, 0xd3, 0x52, 0x12, 0x18, 0xb5, 0xb5, 0xd9, 0x26, 0x89, 0xd2,
    0x20, 0xd4, 0x12, 0x53, 0x05, 0x65, 0x62, 0xd2, 0xbe, 0x3c, 0x69, 0xce, 0x0a, 0xac, 0x25, 0xa3,
    0x14, 0x27, 0xe8, 0x42, 0x60, 0xb5, 0xd6, 0x3c, 0x6a, 0x66, 0xf7, 0x7f, 0x5d, 0x33, 0xe3, 0xcb,
    0x3f, 0x7b, 0xe5, 0xfe, 0x3f, 0xee, 0xff, 0x8f, 0x2f, 0xdd, 0xb8, 0x7e, 0xdd, 0xc6, 0x9f, 0xdd,
    0xff, 0xd8, 0xc0, 0xcc, 0x99, 0xc0, 0x60, 0x09, 0xa8, 0x37, 0xfd, 0x63, 0x66, 0x64, 0x7f, 0xf9,
    0xa5, 0x13, 0x3b, 0xb2, 0xd8, 0x68, 0x7a, 0x02, 0x50, 0xfa, 0x7e, 0x79, 0xb4, 0xea, 0xba, 0x5e,
    0xd3, 0x95, 0x63, 0x15, 0x0f, 0x18, 0xa6, 0x4d, 0x9b, 0xf6, 0xf3, 0x07, 0x1f, 0x7f, 0xe7, 0xdd,
    0x6d, 0x5f, 0xb9, 0xed, 0xa6, 0x7b, 0x9f, 0x1e, 0xbc, 0xf5, 0xee, 0x17, 0xbf, 0x7e, 0xdd, 0x11,
    0xf3, 0x67, 0xf7, 0xd5, 0xea, 0xae, 0x40, 0x0c, 0x7b, 0x02, 0xc1, 0x06, 0x93, 0xde, 0x3d, 0x30,
    0x4a, 0xef, 0x64, 0x67, 0x00, 0x50, 0xf0, 0x61, 0x9a, 0xfa, 0x7a, 0x39, 0x49, 0x5a, 0x9e, 0x10,
    0x86, 0x7f, 0x66, 0xe9, 0x4b, 0xcb, 0x72, 0xbe, 0x72, 0xed, 0x9c, 0x27, 0x5f, 0xdc, 0xf8, 0x9d,
    0x15, 0xdb, 0x2e, 0xbc, 0xf0, 0xcc, 0xd9, 0xb3, 0x66, 0x7e, 0xff, 0x87, 0x3f, 0xcd, 0x15, 0xda,
    0x6d, 0xdb, 0x62, 0x80, 0xf2, 0x84, 0x5b, 0x6b, 0x78, 0xc4, 0x54, 0xab, 0xd5, 0x5d, 0xd7, 0x05,
    0x66, 0x22, 0x62, 0x60, 0x5b, 0x70, 0xa5, 0xe6, 0x9e, 0xb2, 0xa0, 0xeb, 0xb6, 0x6b, 0xe6, 0x33,
    0x91, 0x10, 0xa2, 0xa3, 0xd4, 0xf5, 0xe3, 0x7b, 0x1f, 0xea, 0xef, 0xeb, 0x3e, 0x67, 0xf9, 0x29,
    0xf7, 0x3c, 0xb9, 0xfb, 0x89, 0x95, 0xef, 0x7e, 0xf9, 0x9a, 0x23, 0x2d, 0xcb, 0x21, 0x92, 0xaa,
    0x67, 0xa8, 0x62, 0x5c, 0xd8, 0xf2, 0x61, 0x33, 0xd1, 0x64, 0xd0, 0xeb, 0x2f, 0x04, 0x16, 0x93,
    0xf6, 0xb7, 0xa3, 0x0d, 0xe2, 0xc4, 0x16, 0xa9, 0x06, 0x8b, 0x40, 0x18, 0xab, 0x7a, 0x57, 0x2f,
    0x9f, 0xde, 0x6e, 0x4d, 0xdc, 0xf9, 0xe0, 0xf6, 0xde, 0xde, 0xd2, 0xa5, 0x17, 0x9d, 0xb7, 0xea,
    0xe5, 0x95, 0xef, 0x1f, 0x28, 0x17, 0x0a, 0x79, 0xcf, 0x93, 0xcc, 0x74, 0xd5, 0x39, 0x33, 0x16,
    0xce, 0xee, 0xa8, 0xd6, 0x1b, 0xc8, 0x12, 0x01, 0x99, 0x88, 0x59, 0x06, 0x6b, 0xab, 0x37, 0xbc,
    0xb9, 0x53, 0x33, 0x97, 0x9c, 0xd4, 0xe1, 0xf9, 0x2e, 0x11, 0xb7, 0x17, 0xf2, 0xbb, 0xf6, 0x1c,
    0x5c, 0xb9, 0xf2, 0x85, 0x8f, 0x5c, 0xfa, 0xa1, 0xfe, 0xfe, 0x9e, 0x3b, 0xef, 0x7f, 0xa7, 0x0d,
    0xc7, 0xaf, 0x5a, 0x3e, 0x63, 0xb4, 0xea, 0x89, 0x38, 0xd3, 0x8e, 0xc3, 0x35, 0xc7, 0x89, 0xbe,
    0x2a, 0x99, 0x58, 0x4f, 0xe5, 0x39, 0x28, 0x34, 0x27, 0x6b, 0x54, 0x69, 0x9d, 0x3a, 0xb5, 0x5b,
    0x1c, 0x27, 0xd5, 0x4d, 0x4f, 0x76, 0xb6, 0x67, 0xae, 0x38, 0xb9, 0xf0, 0xdd, 0x47, 0xb7, 0x56,
    0x5c, 0x7b, 0x6a, 0x5f, 0xf7, 0x73, 0xcf, 0xaf, 0x7c, 0x68, 0xc5, 0xd3, 0xa5, 0xce, 0x92, 0x00,
    0x60, 0x66, 0xe9, 0xfb, 0x5f, 0xb8, 0xe2, 0x88, 0x93, 0xe7, 0xb7, 0x4f, 0x54, 0x9b, 0x41, 0xf2,
    0x22, 0x49, 0x4a, 0x22, 0x62, 0x96, 0xbe, 0x44, 0xc4, 0x5a, 0xa3, 0x59, 0x1e, 0xab, 0x73, 0x90,
    0xc4, 0x10, 0x75, 0x74, 0x74, 0x3c, 0xf6, 0xbb, 0x17, 0x5f, 0x79, 0x75, 0xf5, 0x94, 0xee, 0x52,
    0xc5, 0xb5, 0xbe, 0xf3, 0x9b, 0x77, 0xaf, 0x3c, 0xb5, 0xa3, 0xb3, 0x3d, 0xd3, 0x74, 0x25, 0x68,
    0x2e, 0x01, 0x6c, 0x00, 0x64, 0x68, 0x90, 0x9c, 0xc8, 0x9c, 0xa2, 0x0a, 0x7a, 0x92, 0xb9, 0x03,
    0xc7, 0xe5, 0xa0, 0x7a, 0xa6, 0x72, 0x5d, 0x81, 0x30, 0x51, 0xf3, 0xae, 0x3a, 0xab, 0xaf, 0x56,
    0xad, 0xfe, 0xf6, 0xb5, 0xe1, 0x52, 0x47, 0x6e, 0x68, 0x78, 0x54, 0x8c, 0x6f, 0x3e, 0xe1, 0xa8,
    0xa2, 0xe7, 0xe3, 0x58, 0xc5, 0xf5, 0x7c, 0x02, 0xe0, 0x91, 0xd1, 0xea, 0x44, 0xa5, 0x1e, 0xb4,
    0xf1, 0x88, 0x99, 0x88, 0x48, 0x12, 0x10, 0x73, 0x20, 0x20, 0x49, 0x44, 0x46, 0x00, 0xd7, 0x93,
    0xe5, 0x8a, 0xeb, 0x91, 0x58, 0x3a, 0xaf, 0x93, 0x86, 0x37, 0xec, 0x1f, 0x1a, 0x29, 0xb6, 0xb7,
    0x3d, 0xf9, 0xfa, 0x48, 0x6d, 0x62, 0xe2, 0xaa, 0x33, 0xfb, 0x2b, 0x75, 0x4f, 0x24, 0x56, 0xa3,
    0x6f, 0x33, 0x03, 0x33, 0xc5, 0x85, 0x08, 0xb3, 0xea, 0xab, 0x8b, 0x49, 0x5b, 0xdb, 0xe1, 0xf7,
    0x29, 0x36, 0x46, 0xcd, 0xb8, 0x99, 0x89, 0x53, 0xb6, 0x58, 0xb5, 0x76, 0xcf, 0xcd, 0x3f, 0xde,
    0xd4, 0x51, 0x68, 0xef, 0x2d, 0x66, 0x00, 0xe0, 0x8e, 0x6b, 0x8e, 0x3d, 0x61, 0x4e, 0x3b, 0x33,
    0x7d, 0xe6, 0xb2, 0x59, 0x47, 0x4e, 0xcd, 0xd5, 0x1a, 0x1e, 0x48, 0xdf, 0x02, 0x60, 0x26, 0x92,
    0x12, 0x18, 0x58, 0xfa, 0x4c, 0x12, 0x00, 0x02, 0xcd, 0x01, 0x03, 0x4b, 0x6a, 0x34, 0xfd, 0x81,
    0x9e, 0xf4, 0xa7, 0x2f, 0x9d, 0x89, 0xc0, 0xc7, 0xcf, 0x6a, 0xbb, 0xe5, 0xef, 0x17, 0x20, 0x62,
    0x7f, 0x57, 0xa6, 0xd0, 0x9e, 0xff, 0xdc, 0x8f, 0x36, 0xae, 0x7a, 0xeb, 0xfd, 0xb4, 0x63, 0x45,
    0x80, 0x65, 0x34, 0x51, 0x80, 0xb5, 0x18, 0xd0, 0x8a, 0x0f, 0xe1, 0x74, 0x0a, 0xf4, 0x69, 0x4e,
    0x62, 0x84, 0x10, 0xa2, 0x45, 0x98, 0xc5, 0x31, 0x78, 0x92, 0xaa, 0xae, 0x1c, 0xe8, 0x4b, 0x5f,
    0xb0, 0xa4, 0x6f, 0xe7, 0x08, 0x5d, 0x77, 0x4e, 0xff, 0x1d, 0x1f, 0x9d, 0x59, 0x6f, 0xb8, 0xc3,
    0xa3, 0xb5, 0xf1, 0x9a, 0x97, 0x73, 0xe0, 0xba, 0xe5, 0xdd, 0xfd, 0x25, 0xd1, 0x70, 0xfd, 0x48,
    0x51, 0xdc, 0xf4, 0x3c, 0x60, 0xf6, 0x7d, 0x26, 0xc9, 0xcc, 0xdc, 0x74, 0xbd, 0xe8, 0xb9, 0xb2,
    0xe1, 0xc9, 0xa9, 0x5d, 0xf6, 0x27, 0xce, 0xef, 0xcf, 0xda, 0x54, 0x1e, 0x6f, 0x0c, 0x97, 0xab,
    0x0d, 0xd7, 0xbf, 0xfd, 0xca, 0x19, 0xd7, 0x2e, 0xeb, 0xdd, 0x7d, 0x08, 0xce, 0x5f, 0xd2, 0x33,
    0xd0, 0x93, 0xaa, 0x36, 0x7d, 0x5f, 0x12, 0xe8, 0x1a, 0x33, 0x1a, 0xc5, 0xa6, 0x6c, 0xd1, 0x7f,
    0x42, 0x43, 0x40, 0xd3, 0x47, 0xcd, 0x8c, 0x33, 0xb8, 0xde, 0xf4, 0xfc, 0x5b, 0xaf, 0x1c, 0xb8,
    0xf4, 0x6f, 0xba, 0x6c, 0x90, 0x1f, 0x3d, 0xb5, 0xb3, 0x94, 0xb7, 0x91, 0x1a, 0x82, 0xea, 0x3e,
    0x11, 0x32, 0x32, 0xb1, 0x27, 0xe5, 0xf0, 0x68, 0xa3, 0xde, 0xf0, 0x04, 0x62, 0xc6, 0x11, 0x02,
    0xd9, 0xb1, 0xad, 0x52, 0x3e, 0x25, 0x04, 0xb6, 0xb7, 0x39, 0xf9, 0xac, 0x2d, 0x04, 0x74, 0x16,
    0x52, 0x29, 0xdb, 0x42, 0x26, 0xc7, 0x46, 0x21, 0xb0, 0xde, 0xf4, 0x86, 0xca, 0x0d, 0xcf, 0x93,
    0xc4, 0x52, 0x20, 0x48, 0x29, 0xd9, 0x6b, 0x0a, 0xf2, 0x3b, 0x0b, 0xf6, 0xd5, 0xa7, 0x75, 0x5a,
    0xe0, 0x5f, 0xba, 0xb4, 0xf3, 0xf6, 0x2b, 0x06, 0x1a, 0x9e, 0xaf, 0xf5, 0x82, 0x38, 0xe1, 0x54,
    0x5a, 0x83, 0x0a, 0x51, 0x2f, 0x5b, 0x12, 0xd1, 0x4c, 0x6b, 0x78, 0xb1, 0x3e, 0xd6, 0x21, 0xa6,
    0x0e, 0xc7, 0xcd, 0xa2, 0xdb, 0x70, 0xfd, 0xe1, 0xb1, 0x86, 0x27, 0xc9, 0xf7, 0xd9, 0xf3, 0x09,
    0x88, 0x88, 0x19, 0x05, 0x22, 0x50, 0x57, 0xde, 0xc9, 0xa6, 0x84, 0x94, 0xfe, 0xc6, 0xed, 0x23,
    0x7b, 0x86, 0xc6, 0xb6, 0xec, 0x1a, 0xfd, 0xc6, 0x03, 0x6f, 0x1d, 0x38, 0x34, 0xf1, 0xa3, 0x47,
    0x37, 0x00, 0xc0, 0xd0, 0xa1, 0xea, 0xb7, 0x1f, 0x5a, 0xbf, 0x65, 0xd7, 0xb0, 0x0d, 0x1d, 0x9b,
    0x77, 0x94, 0xa5, 0xef, 0x65, 0x1c, 0xab, 0xab, 0xdd, 0x61, 0x20, 0x81, 0x82, 0x88, 0x89, 0xc8,
    0xf3, 0xa5, 0x2f, 0xc9, 0xf3, 0xe5, 0xc8, 0x58, 0xa3, 0xde, 0xf0, 0xdb, 0x6c, 0xaf, 0x98, 0x6a,
    0xc6, 0x35, 0x1b, 0xc7, 0x5d, 0x70, 0x48, 0x76, 0x03, 0xd1, 0xa8, 0xc7, 0x5a, 0xe7, 0x7d, 0x2a,
    0xf9, 0x88, 0x9b, 0xda, 0x00, 0x88, 0x60, 0x0b, 0xfc, 0xe2, 0xbd, 0xef, 0x56, 0x5d, 0x5c, 0x3c,
    0xbb, 0x28, 0xa5, 0x64, 0x66, 0x29, 0xa5, 0x60, 0xb6, 0x84, 0x10, 0xc0, 0x8d, 0x7a, 0xa3, 0x3c,
    0x5e, 0xff, 0xfc, 0x3d, 0x6f, 0xac, 0xde, 0xea, 0xb5, 0x15, 0x4a, 0x37, 0xdf, 0xf7, 0x7e, 0x4f,
    0x4f, 0xd7, 0xa2, 0xc5, 0xb3, 0x37, 0x96, 0xf9, 0xc6, 0xeb, 0x16, 0x79, 0xbe, 0x2f, 0x50, 0x1c,
    0xb7, 0xd4, 0x5a, 0xbf, 0xf3, 0xc0, 0xb1, 0xc7, 0xf5, 0xec, 0x3f, 0x78, 0xe8, 0xf3, 0xf7, 0xbd,
    0x9f, 0xcb, 0x97, 0x56, 0xbf, 0x3d, 0xf2, 0xf9, 0xbb, 0xdf, 0x18, 0x9d, 0xa8, 0xd7, 0x1b, 0xae,
    0x2d, 0xd0, 0x16, 0x42, 0x00, 0x13, 0x13, 0x03, 0x4b, 0x49, 0x85, 0xac, 0x75, 0xdf, 0x73, 0x7b,
    0x7f, 0xbd, 0x0a, 0x6d, 0x3b, 0x1b, 0xfa, 0x18, 0xaa, 0x7c, 0x81, 0x8d, 0x1e, 0x70, 0xdc, 0xa9,
    0x98, 0xac, 0xe7, 0x61, 0x36, 0xe8, 0xc2, 0x22, 0x01, 0xc3, 0x76, 0x0c, 0x23, 0xa2, 0x14, 0x59,
    0x10, 0x24, 0x89, 0x3c, 0xcf, 0x17, 0x08, 0x8e, 0x10, 0xc3, 0xa3, 0xf5, 0x6a, 0xbd, 0xf9, 0xc9,
    0xef, 0xad, 0x6d, 0x42, 0xee, 0x94, 0x25, 0xc7, 0x3a, 0xa5, 0xcc, 0xa7, 0x4e, 0x6c, 0x3f, 0x6e,
    0x76, 0x71, 0xf6, 0x94, 0x4c, 0x21, 0x4d, 0xb5, 0x46, 0x63, 0xe8, 0xd0, 0xc4, 0xe0, 0xbe, 0xa1,
    0xba, 0xeb, 0x23, 0x60, 0x26, 0x65, 0x5d, 0xbc, 0xb0, 0xd4, 0xdb, 0x55, 0xc8, 0xa6, 0xe7, 0x4e,
    0x34, 0xed, 0x1d, 0xfb, 0xeb, 0x6b, 0xb7, 0x97, 0x37, 0xee, 0x1c, 0x3b, 0x65, 0x49, 0xf3, 0x0f,
    0xeb, 0x06, 0x9f, 0x7f, 0xf3, 0xad, 0x4a, 0xd5, 0x1d, 0x1e, 0xab, 0x3b, 0x02, 0x05, 0xa0, 0xef,
    0x4b, 0x22, 0x02, 0x2b, 0x2d, 0x05, 0x5a, 0x91, 0xe1, 0xa8, 0xf8, 0xa5, 0x12, 0x09, 0xd5, 0xa0,
    0xd2, 0xdb, 0x54, 0x36, 0x1e, 0x26, 0x8e, 0x45, 0xdd, 0xe6, 0xa0, 0x01, 0xa0, 0x5a, 0x01, 0x90,
    0xb2, 0x2d, 0xd7, 0x87, 0x94, 0x63, 0x05, 0xe3, 0xc0, 0x9f, 0x3d, 0x3b, 0x98, 0xca, 0xe6, 0xce,
    0x3d, 0x6d, 0xe1, 0x59, 0xc7, 0x76, 0xcf, 0xef, 0xb7, 0x2c, 0xe4, 0x81, 0x29, 0xd9, 0x52, 0xaa,
    0x3a, 0xb8, 0x6f, 0xeb, 0x23, 0x8f, 0x1d, 0x78, 0x66, 0xed, 0xc8, 0x7b, 0x43, 0x7e, 0x3a, 0x5b,
    0xe8, 0xec, 0x2c, 0x65, 0xd2, 0x4e, 0x10, 0x9a, 0xcb, 0xe5, 0x2d, 0xcd, 0xfa, 0xc4, 0x9c, 0x3e,
    0xe7, 0xbc, 0xc5, 0x5d, 0xe7, 0x2e, 0xee, 0xfd, 0xd8, 0x89, 0x85, 0xe1, 0x85, 0x9d, 0x83, 0xc3,
    0x9e, 0xa4, 0x9e, 0xcd, 0x7b, 0xfd, 0x97, 0x37, 0x1e, 0xbc, 0xeb, 0xb1, 0x5d, 0xcd, 0x7a, 0xb5,
    0x2d, 0xe3, 0xb0, 0xa4, 0x94, 0x2d, 0x84, 0x25, 0x1c, 0xdb, 0x22, 0x6a, 0xcd, 0x1a, 0xa3, 0x09,
    0x93, 0x6a, 0x01, 0xe9, 0x43, 0xfd, 0x80, 0xe7, 0x11, 0x97, 0x63, 0xcc, 0x4c, 0x94, 0x4e, 0x67,
    0x44, 0x38, 0x7d, 0x52, 0x93, 0xe0, 0x50, 0xeb, 0x42, 0xa0, 0x4f, 0x50, 0x4c, 0xfb, 0x39, 0x87,
    0x2b, 0x50, 0xbc, 0xf0, 0xa4, 0xe9, 0xe7, 0x2d, 0xee, 0xca, 0xf0, 0xf8, 0xca, 0x3f, 0xef, 0xdc,
    0x7a, 0x10, 0x97, 0x9f, 0x38, 0x7d, 0x4e, 0x2f, 0x3c, 0xf2, 0xc2, 0x8e, 0x47, 0xff, 0x54, 0xee,
    0x9b, 0xd2, 0x77, 0xe5, 0xb9, 0x0b, 0xce, 0x58, 0xd4, 0xdd, 0x99, 0x95, 0x02, 0xc9, 0xf7, 0x3c,
    0x06, 0x70, 0x1c, 0x5b, 0xb2, 0x35, 0x52, 0x11, 0x2f, 0x6d, 0x18, 0x5a, 0xf1, 0xdc, 0xe6, 0x03,
    0x07, 0x0e, 0x5c, 0x76, 0x72, 0xe9, 0xa3, 0xcb, 0x8f, 0xdc, 0x36, 0xc4, 0x7f, 0x7c, 0x7d, 0xd7,
    0xd1, 0x53, 0xf0, 0xac, 0xe3, 0x07, 0x1a, 0xd8, 0xfe, 0xc7, 0xb5, 0x23, 0x4f, 0xbd, 0xb6, 0x3b,
    0x0f, 0xe3, 0x75, 0x0f, 0x47, 0x5d, 0xdb, 0x16, 0x18, 0x26, 0xfb, 0x2d, 0x4d, 0x3b, 0x62, 0x6a,
    0x34, 0x1a, 0xc1, 0x7c, 0x0b, 0xf5, 0xc6, 0xb6, 0x4e, 0x60, 0x09, 0x23, 0x17, 0xc9, 0x74, 0x2a,
    0x63, 0x59, 0x56, 0x98, 0xd9, 0xc7, 0x33, 0x4a, 0x10, 0x02, 0xa5, 0xa4, 0x5a, 0x93, 0x7a, 0x3a,
    0x3b, 0x2e, 0x5a, 0xda, 0x7f, 0xf1, 0x09, 0xf9, 0xc1, 0x3d, 0x43, 0x8f, 0xae, 0xda, 0xf1, 0xc2,
    0xa6, 0xea, 0xb2, 0x93, 0x8f, 0xbd, 0xe9, 0x92, 0xe9, 0xeb, 0xde, 0xde, 0xfa, 0xb5, 0x47, 0xb6,
    0xf6, 0x4d, 0x9f, 0x7d, 0xfb, 0x75, 0x4b, 0x17, 0x4c, 0xf1, 0xdf, 0x7c, 0x7b, 0xe7, 0x4b, 0xeb,
    0xf7, 0x6f, 0xd8, 0x31, 0xba, 0x6f, 0xa4, 0xde, 0xf0, 0x18, 0x00, 0xd2, 0x0e, 0xf6, 0x77, 0x66,
    0x8f, 0x9d, 0x55, 0x3c, 0x73, 0x51, 0xdf, 0xe2, 0xf9, 0x33, 0x37, 0x1d, 0x74, 0xee, 0xfa, 0xe5,
    0x5b, 0x07, 0x06, 0xb7, 0xdf, 0x72, 0xd5, 0x51, 0x0b, 0x8f, 0x39, 0xfa, 0xbb, 0x4f, 0xec, 0x7e,
    0x71, 0xf5, 0xfa, 0xb3, 0x8f, 0x69, 0xbb, 0xec, 0xb4, 0x81, 0x19, 0x53, 0xbb, 0x9f, 0x58, 0x5b,
    0x7d, 0xea, 0xf5, 0x7d, 0x07, 0x47, 0x26, 0x72, 0x19, 0x61, 0x59, 0x82, 0xc8, 0x28, 0x3a, 0x02,
    0xf0, 0x20, 0xe2, 0x66, 0xd3, 0x10, 0x0c, 0x74, 0x8d, 0x45, 0xbd, 0x3d, 0x25, 0x58, 0x1a, 0x85,
    0x05, 0xd1, 0x04, 0x30, 0xbc, 0x5b, 0x60, 0xd3, 0x93, 0x99, 0x5c, 0xfe, 0x23, 0xa7, 0x4c, 0xff,
    0xf0, 0x02, 0x27, 0x85, 0xf5, 0xaf, 0xaf, 0x78, 0xef, 0xc5, 0xf5, 0xc3, 0x99, 0x7c, 0xd7, 0x2d,
    0x1f, 0x3b, 0xee, 0xcc, 0xd9, 0xfc, 0xcd, 0x87, 0xdf, 0x7a, 0xf2, 0xcd, 0xc6, 0x8d, 0x57, 0x9f,
    0xf2, 0x8f, 0xcb, 0x3a, 0x7e, 0xff, 0xea, 0x3b, 0xf7, 0x3e, 0xb3, 0x7b, 0xeb, 0x01, 0x57, 0x58,
    0x4e, 0x36, 0x9d, 0x4a, 0xa5, 0x6c, 0x21, 0x30, 0x58, 0x87, 0xeb, 0xf9, 0xf5, 0x86, 0x4b, 0xd2,
    0x3b, 0xb2, 0x2f, 0x7d, 0xfd, 0x05, 0x03, 0x17, 0x9c, 0x3a, 0xef, 0x27, 0xcf, 0x97, 0x7f, 0xf8,
    0xab, 0xd5, 0x97, 0x2c, 0xc9, 0x7f, 0xe1, 0xaa, 0xe3, 0x57, 0x6e, 0xe3, 0xaf, 0xfe, 0xf2, 0xcd,
    0x66, 0xe5, 0xd0, 0xb2, 0xe3, 0xba, 0x6e, 0xbd, 0x7c, 0x4e, 0x83, 0x32, 0x4f, 0xbd, 0xed, 0x3f,
    0xf6, 0xea, 0x60, 0xbd, 0x5e, 0xcd, 0x38, 0x96, 0xa6, 0x37, 0x0e, 0xe6, 0xfa, 0x44, 0xd4, 0x74,
    0x1b, 0x42, 0x58, 0xba, 0x60, 0xa0, 0x0a, 0x4d, 0xad, 0xe7, 0x07, 0xc8, 0x6c, 0x09, 0x3b, 0x9c,
    0xc7, 0x86, 0xa3, 0x70, 0x44, 0x01, 0xae, 0x4f, 0x73, 0xa7, 0x95, 0xfe, 0xfd, 0xf2, 0x59, 0x25,
    0xde, 0xff, 0xd8, 0x9f, 0xf6, 0x4d, 0x99, 0xd2, 0x7b, 0xdf, 0xf3, 0xfb, 0xa7, 0x4e, 0xed, 0xff,
    0xf1, 0xbf, 0x9e, 0x90, 0xae, 0xbf, 0xff, 0x4f, 0x3f, 0xf8, 0xf3, 0xba, 0x3d, 0xce, 0x0f, 0x6e,
    0x3e, 0xf7, 0xec, 0x23, 0x6a, 0x9f, 0xf9, 0xfe, 0x2b, 0xbf, 0x78, 0xe1, 0xa0, 0x8b, 0x99, 0xce,
    0x62, 0xbe, 0xbd, 0x2d, 0x9b, 0x4e, 0x3b, 0xb6, 0x6d, 0x59, 0x96, 0x65, 0x09, 0xe1, 0xd8, 0x76,
    0x26, 0x65, 0xe7, 0x73, 0x99, 0xb6, 0x5c, 0xa6, 0x5c, 0x83, 0xa7, 0x5e, 0xdb, 0xbf, 0x76, 0xf3,
    0xee, 0x9b, 0x2e, 0x9e, 0x7a, 0xe2, 0x09, 0x0b, 0xbf, 0xff, 0xf8, 0xb6, 0xa7, 0x5f, 0xd9, 0x72,
    0xd9, 0x89, 0xf9, 0xab, 0x2f, 0x5c, 0xb4, 0x66, 0x47, 0x73, 0xdb, 0xde, 0xca, 0xb2, 0xe3, 0xfa,
    0x7f, 0xfd, 0xd2, 0xce, 0xa5, 0xd3, 0xfd, 0xbf, 0x3d, 0x79, 0xc6, 0xf6, 0x03, 0xde, 0x50, 0xb9,
    0x66, 0x5b, 0xc1, 0xd4, 0x0c, 0xa2, 0xa9, 0x1c, 0x32, 0x93, 0x94, 0x12, 0x51, 0xa0, 0x9a, 0x80,
    0x07, 0x82, 0x65, 0x75, 0xc1, 0xa2, 0x48, 0x21, 0x2c, 0x0b, 0x51, 0x18, 0x23, 0x64, 0xc4, 0x5a,
    0x93, 0xce, 0x9f, 0x9f, 0xde, 0xbb, 0x77, 0xef, 0xbf, 0xff, 0x66, 0x77, 0x03, 0x73, 0xa7, 0xcf,
    0xef, 0x2c, 0xcb, 0xf6, 0x5b, 0x2f, 0x9d, 0xb2, 0x6e, 0xfd, 0xa6, 0xdb, 0x7e, 0xb5, 0xab, 0x0a,
    0x85, 0x6f, 0xdc, 0x70, 0xd2, 0x0c, 0x67, 0xef, 0xf5, 0xdf, 0x7b, 0xeb, 0xbd, 0xb2, 0xe8, 0xed,
    0x2a, 0xa4, 0x1c, 0x07, 0x01, 0xa3, 0x76, 0x70, 0xdc, 0xd6, 0x8f, 0x92, 0x74, 0x4c, 0x3b, 0x76,
    0x21, 0x9f, 0x7e, 0xef, 0xa0, 0xfb, 0xf4, 0x6b, 0x83, 0x57, 0x2e, 0xc9, 0x2e, 0x5d, 0x34, 0xf7,
    0xc9, 0x37, 0x86, 0x7f, 0xff, 0xc6, 0xde, 0x39, 0xa5, 0xc6, 0xb5, 0xe7, 0xcc, 0xd9, 0x33, 0x91,
    0x5a, 0x34, 0xdd, 0x79, 0x78, 0xf5, 0xc8, 0xfd, 0xcf, 0xed, 0xea, 0x6f, 0x6b, 0x76, 0xe7, 0xed,
    0xb5, 0xbb, 0x1b, 0x29, 0x07, 0x89, 0x13, 0x3d, 0x72, 0x26, 0x22, 0x44, 0x0c, 0x27, 0x20, 0x91,
    0x6c, 0xa1, 0x60, 0x86, 0xe1, 0xaa, 0xc1, 0xac, 0xc9, 0x48, 0x70, 0x2c, 0x78, 0x77, 0x4f, 0x65,
    0xf5, 0xf6, 0x7a, 0x2e, 0x97, 0x2d, 0xe6, 0xb3, 0xcb, 0xe6, 0xb5, 0x9f, 0x3f, 0x3f, 0xf5, 0xf4,
    0xab, 0x9b, 0xbf, 0xfd, 0xfb, 0x61, 0xb4, 0xb3, 0x9f, 0xbe, 0x6c, 0xd1, 0xd2, 0xbe, 0xf1, 0x1b,
    0x7e, 0xb8, 0x69, 0xdc, 0x4f, 0x77, 0x76, 0xe4, 0x18, 0x44, 0x5c, 0xd0, 0xc6, 0x93, 0x5b, 0x36,
    0xa7, 0xf8, 0xcc, 0x8c, 0xf9, 0x6c, 0x6a, 0xac, 0xce, 0xcf, 0xbe, 0xb1, 0xf7, 0xfa, 0xb3, 0x8a,
    0xbd, 0x53, 0x67, 0xac, 0x79, 0x77, 0xf8, 0x85, 0xf5, 0x87, 0x4a, 0x4e, 0xf5, 0x1f, 0xce, 0x9d,
    0x56, 0xab, 0xfb, 0xaf, 0x6e, 0x9d, 0x70, 0x25, 0xbe, 0xfe, 0x5e, 0x6d, 0xc7, 0x50, 0xdd, 0x76,
    0xec, 0xa8, 0x7d, 0x69, 0x4c, 0xe7, 0x25, 0x51, 0xd0, 0x94, 0xd1, 0x78, 0x30, 0x5a, 0xcf, 0x83,
    0xb5, 0x64, 0xd7, 0x12, 0x56, 0xd8, 0x1b, 0xc1, 0x88, 0x1d, 0xc3, 0x00, 0x00, 0x12, 0x30, 0x9f,
    0x4d, 0xd7, 0x5d, 0x3e, 0x66, 0xa0, 0x78, 0xc1, 0x5c, 0xbe, 0xf7, 0xd9, 0x6d, 0x0f, 0xbc, 0x56,
    0x6b, 0xcb, 0x65, 0x17, 0xcc, 0xe9, 0xbb, 0xe1, 0xf4, 0xf4, 0x9d, 0x0f, 0xbd, 0xb3, 0x63, 0xd4,
    0xea, 0x6c, 0xcf, 0x48, 0xd2, 0x95, 0xdd, 0x4a, 0xea, 0x31, 0x18, 0x2f, 0xc4, 0x9c, 0x4d, 0xd9,
    0xe5, 0x3a, 0xbf, 0xb3, 0x7b, 0xe4, 0x86, 0x73, 0x7b, 0x37, 0xee, 0xc3, 0x4a, 0xad, 0xb9, 0x7a,
    0x6b, 0xa5, 0x51, 0x19, 0x3d, 0x6b, 0x5e, 0x7e, 0xfd, 0x5e, 0xda, 0x3d, 0x54, 0x2f, 0xe6, 0x53,
    0x1e, 0x61, 0xe0, 0xa5, 0xc9, 0xdc, 0x90, 0x98, 0x48, 0x22, 0x0a, 0xd5, 0x4b, 0x0b, 0x94, 0xa6,
    0x04, 0x33, 0xc0, 0xd4, 0xc2, 0x88, 0xcc, 0xa1, 0xf5, 0x56, 0x11, 0xd0, 0xb1, 0xc5, 0x44, 0xcd,
    0x9b, 0x37, 0xbd, 0xfd, 0x8e, 0x8b, 0x3b, 0x1e, 0x78, 0x71, 0xf0, 0xa1, 0x35, 0x95, 0x9e, 0x62,
    0x96, 0x44, 0xfa, 0x73, 0x17, 0xcf, 0x5c, 0xb3, 0x71, 0xe7, 0x8a, 0x37, 0x6b, 0xbd, 0xc5, 0x9c,
    0x24, 0x48, 0x50, 0x59, 0xf4, 0x39, 0x8e, 0xa6, 0xb3, 0xb8, 0x8a, 0x22, 0x86, 0xb6, 0x8c, 0xbd,
    0x65, 0x5f, 0xa3, 0x27, 0xdd, 0x5c, 0x76, 0xfc, 0xb4, 0xe7, 0x37, 0x8e, 0xb6, 0x67, 0xc5, 0x9a,
    0xed, 0x15, 0xdf, 0x6d, 0x7e, 0xea, 0xdc, 0xde, 0xb5, 0x83, 0xee, 0xbe, 0x72, 0x33, 0x9b, 0xb2,
    0x88, 0xa1, 0xa5, 0xf3, 0x11, 0x40, 0x39, 0x05, 0x82, 0x69, 0x51, 0x09, 0xac, 0x6c, 0x2e, 0x8f,
    0x26, 0xd3, 0x0d, 0x99, 0x31, 0x62, 0xa9, 0xa0, 0xb6, 0x48, 0x21, 0xb0, 0xe1, 0x52, 0x57, 0xbb,
    0xf3, 0xc5, 0x0f, 0x75, 0xfe, 0xee, 0x8d, 0x83, 0xf7, 0xbf, 0x56, 0xef, 0xea, 0x2c, 0x56, 0x5c,
    0x9c, 0x3f, 0x50, 0xba, 0x68, 0x3e, 0x7c, 0xe7, 0xa9, 0xbd, 0x2c, 0x32, 0xb6, 0x10, 0xcc, 0xac,
    0x13, 0x89, 0x10, 0x3e, 0x88, 0x33, 0xa8, 0x11, 0x8e, 0xd8, 0xb2, 0xc4, 0xce, 0x03, 0xb5, 0x2b,
    0x4e, 0x6a, 0xdf, 0x34, 0x64, 0xed, 0x1e, 0x6e, 0x74, 0x14, 0xda, 0x5e, 0xdf, 0x5e, 0x43, 0xe9,
    0x5e, 0x7d, 0x6a, 0xe7, 0xeb, 0x3b, 0xeb, 0x13, 0x75, 0xe9, 0x58, 0x89, 0x6c, 0x3d, 0xcc, 0x63,
    0x89, 0x09, 0x34, 0xc1, 0xe2, 0x00, 0x8d, 0x5a, 0x75, 0x43, 0xc0, 0x4c, 0xd2, 0xb6, 0x6c, 0x21,
    0x2c, 0x33, 0xb7, 0x44, 0x22, 0x2e, 0x64, 0xed, 0x5b, 0x2e, 0x2e, 0xf5, 0xe7, 0x79, 0xfd, 0x70,
    0x2e, 0x93, 0x4e, 0xa5, 0x6c, 0xdb, 0x27, 0x98, 0x51, 0xe4, 0x57, 0x37, 0x0c, 0xde, 0xfd, 0xc2,
    0x58, 0x57, 0x7b, 0x96, 0x88, 0x19, 0x5b, 0x69, 0x82, 0x49, 0x5a, 0x51, 0x30, 0x4d, 0x43, 0x6d,
    0xfe, 0x87, 0x80, 0x02, 0xe1, 0xd0, 0x78, 0xfd, 0xc6, 0x73, 0x4a, 0x27, 0x2f, 0x9c, 0xb6, 0xfb,
    0x10, 0xa4, 0x6d, 0xf4, 0x7c, 0xd9, 0x68, 0xba, 0x8b, 0x7a, 0x9b, 0x7b, 0xc6, 0xe4, 0x57, 0x9f,
    0x38, 0x54, 0x69, 0x48, 0x4b, 0x00, 0xe9, 0x23, 0x25, 0x04, 0x22, 0xf6, 0xa5, 0x27, 0xd0, 0x12,
    0x81, 0x9b, 0x29, 0x32, 0x60, 0x8b, 0x60, 0xc4, 0x44, 0xb6, 0x15, 0xe4, 0xa2, 0x1a, 0xcc, 0x20,
    0xf8, 0x12, 0xfa, 0x0a, 0x38, 0xb7, 0x9b, 0xea, 0x2e, 0x65, 0x9c, 0x68, 0x48, 0x24, 0x50, 0x08,
    0xb1, 0x6e, 0x8f, 0x3f, 0xda, 0xb0, 0xd2, 0x8e, 0xcd, 0x1a, 0x6d, 0x2b, 0xea, 0xdb, 0xe9, 0x8e,
    0xc5, 0x31, 0x7f, 0x63, 0x92, 0x12, 0x11, 0x5c, 0xcf, 0x2f, 0x66, 0xe4, 0xe2, 0xe9, 0x76, 0xd8,
    0x0c, 0x06, 0x00, 0xc0, 0xba, 0xc7, 0x99, 0x94, 0xb5, 0x6d, 0x18, 0x0e, 0x4c, 0x80, 0x6d, 0xe9,
    0x25, 0x0b, 0x00, 0x00, 0x11, 0xf9, 0xd2, 0x17, 0xc2, 0x0a, 0xe0, 0x9e, 0x15, 0xd1, 0x51, 0x17,
    0x2c, 0x2c, 0x8f, 0x03, 0xc1, 0x50, 0xa8, 0x41, 0xa6, 0x1a, 0x83, 0x35, 0x7d, 0xbf, 0xda, 0xf0,
    0x50, 0x15, 0x6a, 0x21, 0xbb, 0x01, 0xf3, 0xb9, 0x54, 0xc6, 0x71, 0x26, 0xa1, 0xa0, 0x44, 0x69,
    0x66, 0xa2, 0x40, 0x4f, 0xf0, 0x2f, 0x82, 0x79, 0x55, 0x70, 0xb5, 0xe9, 0x7a, 0x95, 0x9a, 0xab,
    0x7c, 0x1e, 0x01, 0x04, 0x02, 0x33, 0xe4, 0xb2, 0xa9, 0xb4, 0x63, 0xb3, 0xde, 0x35, 0x0d, 0xb0,
    0x87, 0x48, 0x06, 0x82, 0x45, 0x05, 0x33, 0x2a, 0x5a, 0x9f, 0xce, 0x8c, 0x8c, 0xa3, 0x03, 0xb2,
    0x36, 0xc1, 0x03, 0x04, 0x66, 0x84, 0x94, 0x6d, 0xa5, 0x0b, 0x16, 0x44, 0xaa, 0x88, 0x20, 0x08,
    0x83, 0x96, 0x16, 0x8a, 0x70, 0x72, 0xae, 0x14, 0x15, 0xa7, 0xe0, 0x98, 0xe0, 0x77, 0xb2, 0xae,
    0x51, 0xd6, 0x6e, 0x4f, 0xdb, 0x76, 0xba, 0xc3, 0x32, 0xb0, 0x2f, 0x9a, 0x5d, 0x13, 0x73, 0x62,
    0x7a, 0x1f, 0x47, 0xc9, 0xe8, 0x71, 0xaa, 0x6b, 0x6d, 0x9b, 0xe8, 0xab, 0x18, 0x31, 0xf1, 0x38,
    0x36, 0x90, 0x96, 0xa3, 0x1f, 0x60, 0x0a, 0x49, 0x32, 0xaa, 0x02, 0x52, 0x6f, 0x03, 0x86, 0x17,
    0x22, 0x92, 0xd6, 0xa3, 0x8d, 0x92, 0x35, 0x4c, 0x50, 0x67, 0x8d, 0x2a, 0x56, 0x59, 0x6c, 0x3c,
    0x7a, 0x44, 0xd4, 0xa6, 0xd5, 0x5a, 0x8b, 0xcd, 0x2c, 0x1a, 0xb5, 0xc6, 0x7b, 0xc2, 0xad, 0xed,
    0x98, 0xe8, 0x15, 0x0e, 0xbb, 0x12, 0xf7, 0x07, 0xa3, 0xff, 0x04, 0x95, 0x93, 0x63, 0x72, 0xa4,
    0x86, 0xbb, 0xfa, 0xcc, 0x56, 0x27, 0x8e, 0x80, 0xa1, 0xb6, 0x24, 0x09, 0x4e, 0xc5, 0x6d, 0x34,
    0x2a, 0x77, 0xb3, 0x83, 0xa1, 0xd3, 0xb7, 0x50, 0xb7, 0xd3, 0x44, 0x50, 0x54, 0xd5, 0x66, 0xc4,
    0x7e, 0x0b, 0x07, 0x27, 0x4c, 0xa8, 0xd1, 0x9b, 0x62, 0x17, 0x53, 0x43, 0x5e, 0x35, 0x93, 0xc5,
    0x68, 0x2c, 0xa8, 0xc5, 0xab, 0x70, 0xeb, 0x51, 0xcb, 0xcf, 0x30, 0xb1, 0xc5, 0x26, 0x4f, 0x98,
    0xa3, 0xdf, 0x8a, 0xd8, 0x01, 0x6c, 0xaa, 0x93, 0x15, 0xdd, 0x8a, 0x4d, 0xe6, 0xaa, 0x42, 0x7a,
    0x40, 0x83, 0x06, 0xa9, 0xf1, 0xbb, 0xec, 0x44, 0x68, 0x51, 0x13, 0x50, 0xcb, 0xb0, 0xfe, 0x88,
    0xc0, 0x8b, 0x3a, 0x6d, 0x57, 0xf7, 0x1c, 0x8d, 0x17, 0x61, 0x68, 0x5b, 0x6b, 0x2d, 0x84, 0xbb,
    0xc0, 0x66, 0x12, 0xc2, 0x26, 0x4d, 0x5d, 0x53, 0x0f, 0xc6, 0x44, 0x90, 0xc8, 0xf2, 0x30, 0x49,
    0x97, 0x53, 0x3a, 0xd6, 0x28, 0xdb, 0x46, 0x33, 0x27, 0x26, 0x00, 0x70, 0x34, 0x58, 0x36, 0xd8,
    0x6c, 0x4a, 0x39, 0x68, 0x0e, 0x9e, 0xf5, 0xd5, 0x45, 0x59, 0x6e, 0x4c, 0xce, 0x68, 0x95, 0x51,
    0xb1, 0x74, 0x34, 0x8d, 0x6a, 0x54, 0x39, 0x84, 0x24, 0x9a, 0x83, 0xd1, 0x93, 0x62, 0x93, 0xf6,
    0xc0, 0xc0, 0xa8, 0xf1, 0x95, 0x23, 0x92, 0x18, 0x62, 0xd8, 0x1a, 0xe0, 0x84, 0xdb, 0x60, 0xd0,
    0x4c, 0x61, 0x11, 0x86, 0xd1, 0x16, 0x1e, 0x35, 0x9b, 0x18, 0x17, 0x5e, 0xe3, 0x90, 0x46, 0x00,
    0x40, 0x6a, 0x07, 0x95, 0xc9, 0xc7, 0xa4, 0x84, 0xd8, 0x80, 0x0d, 0xf9, 0x94, 0x82, 0x38, 0x61,
    0x17, 0x6c, 0x50, 0xb9, 0x4c, 0xdb, 0x0a, 0x15, 0x20, 0x84, 0xce, 0x03, 0x37, 0xb8, 0x54, 0x6c,
    0xa4, 0xa8, 0xc8, 0x08, 0x92, 0x48, 0x58, 0x56, 0xac, 0x82, 0xf0, 0x6f, 0x04, 0x2d, 0xf1, 0xca,
    0x30, 0x99, 0xe3, 0x84, 0xde, 0x14, 0x5b, 0x3f, 0xb7, 0x40, 0x46, 0xd2, 0xfb, 0xc0, 0x40, 0x21,
    0x8d, 0x9b, 0xc6, 0xb1, 0x8f, 0x19, 0x74, 0xc7, 0x70, 0x09, 0x32, 0x1c, 0xc7, 0x68, 0x2a, 0x8b,
    0x3e, 0xb6, 0x41, 0xe3, 0x4f, 0xe8, 0x29, 0x8f, 0x24, 0x92, 0x12, 0x85, 0x10, 0x0c, 0x3a, 0xd4,
    0x2a, 0x26, 0x91, 0x96, 0xc6, 0xa2, 0x5e, 0x6b, 0xb1, 0x6e, 0xbc, 0x81, 0xd3, 0x45, 0xa4, 0xaa,
    0x49, 0x37, 0xdd, 0xa0, 0x6e, 0x9a, 0xb4, 0x5e, 0x30, 0x31, 0x50, 0x23, 0xb7, 0x05, 0x91, 0x8d,
    0x98, 0x88, 0x2c, 0xcb, 0x42, 0xd0, 0xb8, 0xc1, 0xd1, 0xd6, 0xda, 0x49, 0x58, 0x0d, 0xd7, 0x2d,
    0x04, 0xb0, 0x24, 0x09, 0x41, 0x2b, 0x21, 0xe6, 0x41, 0xa0, 0xd9, 0x09, 0x47, 0x8d, 0x42, 0xaf,
    0x51, 0xe8, 0x78, 0x92, 0xe9, 0x6e, 0xf2, 0xe4, 0x44, 0x34, 0xf2, 0x06, 0x25, 0xba, 0xbe, 0xbf,
    0xac, 0x73, 0xdc, 0x5b, 0x78, 0x4b, 0x08, 0xc4, 0xec, 0x4b, 0x1f, 0x45, 0x40, 0x77, 0xc7, 0x04,
    0xa5, 0x1e, 0x30, 0x66, 0x98, 0x32, 0xc6, 0x17, 0x11, 0x10, 0x51, 0x08, 0x40, 0xf0, 0x7d, 0x4f,
    0x12, 0xe9, 0x2b, 0x62, 0x7d, 0x50, 0x85, 0x3a, 0x21, 0x43, 0x1b, 0x83, 0x2b, 0xd3, 0x41, 0xc5,
    0xaa, 0x65, 0x8d, 0x87, 0x19, 0x8f, 0x49, 0x55, 0x47, 0x1e, 0x4d, 0xce, 0x1b, 0xe8, 0x37, 0x18,
    0x45, 0x4a, 0x98, 0x46, 0x79, 0xbe, 0xc7, 0x08, 0x02, 0x45, 0x48, 0x26, 0x4c, 0x94, 0xc5, 0x60,
    0x9e, 0x94, 0x50, 0x5c, 0x7f, 0x11, 0x4c, 0x3b, 0x85, 0x90, 0x52, 0x4a, 0xdf, 0x23, 0x14, 0x96,
    0x65, 0x09, 0x44, 0x50, 0x23, 0x50, 0x34, 0x8f, 0x18, 0xa1, 0x1e, 0x1c, 0x93, 0x89, 0x80, 0x8a,
    0x7c, 0x18, 0x99, 0xa6, 0x82, 0x42, 0xd4, 0xcd, 0x3b, 0xe4, 0x17, 0x47, 0x91, 0x45, 0x87, 0xc7,
    0xe8, 0x46, 0x66, 0x92, 0xbe, 0x24, 0x26, 0x40, 0xb4, 0x50, 0x80, 0xce, 0xca, 0xd0, 0x4f, 0x6f,
    0x25, 0x68, 0x7d, 0x1a, 0xfd, 0x23, 0x78, 0xac, 0xb0, 0x04, 0x48, 0x22, 0x26, 0xf2, 0x89, 0x20,
    0x48, 0xe6, 0x93, 0x54, 0x7a, 0x6c, 0x39, 0x90, 0x71, 0xd8, 0x83, 0x59, 0xa8, 0x65, 0x76, 0xad,
    0x8c, 0x67, 0x15, 0xed, 0x79, 0xf2, 0x23, 0x1b, 0x11, 0xe3, 0x03, 0x01, 0xc2, 0xa6, 0x14, 0xea,
    0x93, 0x22, 0xbd, 0x1b, 0x1f, 0xc5, 0x31, 0x36, 0x3d, 0x19, 0x51, 0x6b, 0x8b, 0x0b, 0x4b, 0x00,
    0x61, 0x34, 0x15, 0x25, 0xa9, 0x31, 0x28, 0xd1, 0xa4, 0x9c, 0x85, 0xd6, 0xc9, 0x0a, 0x2b, 0x63,
    0xc2, 0x9c, 0x41, 0xed, 0x4e, 0xc2, 0x85, 0xee, 0xb6, 0xa8, 0x05, 0xe3, 0x44, 0x22, 0xa3, 0x98,
    0x67, 0x88, 0x01, 0xab, 0x23, 0xa6, 0xd1, 0x20, 0xea, 0x85, 0xba, 0x39, 0x6d, 0x41, 0xd4, 0x6d,
    0x39, 0xa0, 0x85, 0x86, 0x54, 0x8f, 0xc0, 0xdb, 0x48, 0x1f, 0xbc, 0x31, 0xc6, 0x12, 0x70, 0xa2,
    0xb8, 0x4a, 0x94, 0x2a, 0xd0, 0x7a, 0x00, 0x83, 0x5b, 0xa8, 0xf5, 0x9c, 0x3c, 0xfc, 0x14, 0x51,
    0x65, 0x82, 0x80, 0xc1, 0x91, 0x31, 0x8a, 0xc8, 0x6a, 0xe2, 0x9a, 0x52, 0xe3, 0xa1, 0xb0, 0x1e,
    0x7d, 0x6c, 0xbd, 0x2d, 0x60, 0xfc, 0x6a, 0xb8, 0xc0, 0x50, 0xd9, 0x41, 0xb4, 0xd6, 0x7a, 0x8f,
    0xc6, 0x79, 0x2f, 0x56, 0xb0, 0x64, 0x88, 0x85, 0x93, 0x9f, 0xd6, 0x4a, 0x66, 0x3f, 0xdc, 0x72,
    0x42, 0x27, 0xe1, 0xa3, 0xca, 0x1f, 0x51, 0x3b, 0x3e, 0xa3, 0x9f, 0x9f, 0xc1, 0x96, 0x1e, 0x0f,
    0xd8, 0xa0, 0xe3, 0x8e, 0x59, 0xd3, 0x33, 0x46, 0xcc, 0x95, 0x18, 0xe2, 0xd8, 0x3c, 0x76, 0x04,
    0xd0, 0xf2, 0x2d, 0x88, 0x88, 0x2e, 0x64, 0x54, 0x78, 0xf0, 0x17, 0x4f, 0x82, 0xfe, 0x3f, 0x8e,
    0x50, 0xa2, 0xd6, 0xe6, 0x44, 0xfd, 0x8c, 0x55, 0xa4, 0x38, 0x36, 0xc1, 0x83, 0xcd, 0xd4, 0x56,
    0x2f, 0x44, 0x59, 0x3b, 0x12, 0x95, 0x88, 0x63, 0x7c, 0xd8, 0xe3, 0xa7, 0x2c, 0xe2, 0x24, 0x46,
    0xe9, 0x07, 0x61, 0x12, 0x21, 0x63, 0x8e, 0x6a, 0xb2, 0xd0, 0x46, 0xd4, 0xa2, 0x8f, 0x29, 0xb0,
    0x92, 0x0a, 0xcd, 0xa0, 0x6f, 0x44, 0x32, 0x5b, 0x23, 0xb5, 0x2a, 0x30, 0xc0, 0xc4, 0x71, 0xbd,
    0x08, 0x19, 0x04, 0xea, 0x34, 0x46, 0x84, 0xc3, 0xba, 0x92, 0xd2, 0xb1, 0x89, 0x73, 0x31, 0x95,
    0x13, 0x14, 0x5d, 0x3d, 0x06, 0xd7, 0xc9, 0x0e, 0x1b, 0xa2, 0x79, 0xfc, 0x8d, 0x35, 0x25, 0x21,
    0xea, 0x7d, 0x38, 0x34, 0x52, 0x48, 0x9d, 0xc5, 0x6d, 0x4a, 0x67, 0x9e, 0x21, 0x65, 0x23, 0x69,
    0x8a, 0x42, 0x0d, 0x22, 0x02, 0x4c, 0xd2, 0x93, 0xd1, 0x7b, 0x35, 0x88, 0xad, 0x81, 0x01, 0x4d,
    0x90, 0x6f, 0xb9, 0x84, 0xda, 0x47, 0x88, 0x9c, 0xac, 0x25, 0x93, 0x86, 0x8f, 0x31, 0xa3, 0x5a,
    0xff, 0x99, 0xff, 0x03, 0x87, 0x16, 0xbd, 0x6b, 0xc7, 0x08, 0x00, 0xf6, 0x00, 0x00, 0x00, 0x00,
    0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82
};
static constexpr size_t kLogoPngSize = sizeof(kLogoPng);

} // namespace assets
} // namespace lanbridge
`;

  const editorHeader = `#pragma once
#include <juce_audio_processors/juce_audio_processors.h>
#include "PluginProcessor.h"
#include <array>

class ${targetName}AudioProcessorEditor : public juce::AudioProcessorEditor,
                                      private juce::Timer {
public:
    explicit ${targetName}AudioProcessorEditor(${targetName}AudioProcessor&);
    ~${targetName}AudioProcessorEditor() override = default;

    void paint(juce::Graphics&) override;
    void resized() override;

private:
    void timerCallback() override;
    void applyNetworkFromUi();
    void setMode(bool isTx);
    void setTransportMode(int transportIdx);
    void handlePresetClick(int presetIndex);
    void refreshDiscoveredStreams();
    void styleDarkEditor(juce::TextEditor& ed, const juce::String& placeholder);
    void styleDarkCombo(juce::ComboBox& box);
    void styleToggle(juce::ToggleButton& btn);
    void styleSlider(juce::Slider& slider, const juce::String& suffix, int textBoxWidth);
    static juce::String tr(const char* utf8Text);

    ${targetName}AudioProcessor& processor_;

    // Header actions
    juce::TextButton txButton_;
    juce::TextButton rxButton_;
    juce::TextButton startStopButton_;

    // One-click scenario presets
    std::array<juce::TextButton, 4> presetButtons_;

    // Transport mode selector
    std::array<juce::TextButton, 3> transportButtons_;

    // Network routing controls
    juce::TextEditor hostEditor_;
    juce::TextEditor portEditor_;
    juce::TextEditor nameEditor_;
    juce::TextEditor pskEditor_;
    juce::TextButton applyButton_;
    juce::ComboBox discoveredBox_;

    // Audio, codec & test signal controls
    juce::ComboBox codecBox_;
    juce::ComboBox bufferBox_;
    juce::ComboBox jitterBox_;
    juce::ComboBox channelsBox_;
    juce::ComboBox testSignalBox_;
    juce::Slider bitrateSlider_;
    juce::Slider flacLevelSlider_;
    juce::Slider gainSlider_;
    juce::ToggleButton muteButton_;
    juce::ToggleButton fecButton_;
    juce::ToggleButton asrcButton_;
    juce::ToggleButton dscpButton_;
    juce::ToggleButton discoveryButton_;
    juce::ToggleButton systemAudioButton_;
    juce::ToggleButton multiCaptureButton_;
    juce::TextButton xr18SetupButton_;

    // APVTS attachments (declared AFTER controls so they destruct first)
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> codecAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> bufferAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> jitterAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> channelsAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> testSignalAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> bitrateAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> flacLevelAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> gainAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> muteAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> fecAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> asrcAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> dscpAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> discoveryAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> systemAudioAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> multiCaptureAttach_;

    // Meter & telemetry state
    float displayPeakL_ = 0.0f;
    float displayPeakR_ = 0.0f;
    float holdPeakL_ = 0.0f;
    float holdPeakR_ = 0.0f;
    int holdDecayL_ = 0;
    int holdDecayR_ = 0;
    float displayCorr_ = 1.0f;

    juce::String localIpText_;
    juce::String feedbackText_;
    int feedbackTimer_ = 0;
    int discoveryTick_ = 0;
    uint64_t prevBytes_ = 0;
    int64_t prevRateMs_ = 0;
    float liveKbps_ = 0.0f;
    bool uiReady_ = false;
    juce::Image logoImage_;
    std::vector<lanbridge::DiscoveredStream> lastStreams_;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(${targetName}AudioProcessorEditor)
};
`;

  const editorCpp = `#include "PluginEditor.h"
#include "Assets/LanBridgeLogo.h"
#include <juce_audio_utils/juce_audio_utils.h>
#include <cmath>

namespace {
const juce::Colour kBgCanvas   { 0xff0f1115 };
const juce::Colour kBgPanel    { 0xff171a21 };
const juce::Colour kBgRecess   { 0xff0d0f13 };
const juce::Colour kBorder     { 0xff262b36 };
const juce::Colour kTextMain   { 0xffe6e9ef };
const juce::Colour kTextMuted  { 0xff9aa3b2 };
const juce::Colour kTextDim    { 0xff6c7587 };
const juce::Colour kAccent     { 0xffe5a93b };
const juce::Colour kBlue       { 0xff60a5fa };
const juce::Colour kSlate      { 0xff94a3b8 };
const juce::Colour kGreen      { 0xff22c55e };
const juce::Colour kRed        { 0xffef4444 };
}

juce::String ${targetName}AudioProcessorEditor::tr(const char* utf8Text) {
    return juce::String::fromUTF8(utf8Text);
}

${targetName}AudioProcessorEditor::${targetName}AudioProcessorEditor(${targetName}AudioProcessor& p)
    : AudioProcessorEditor(&p), processor_(p) {
    setSize(860, 700);

    localIpText_ = ${targetName}AudioProcessor::getLocalIpSummary();
    prevRateMs_ = juce::Time::currentTimeMillis();
    logoImage_ = juce::ImageCache::getFromMemory(
        lanbridge::assets::kLogoPng,
        static_cast<int>(lanbridge::assets::kLogoPngSize)
    );

    // Header buttons
    txButton_.setButtonText(tr("TX Передавач"));
    rxButton_.setButtonText(tr("RX Приймач"));
    startStopButton_.setButtonText(tr("СТОП"));
    addAndMakeVisible(txButton_);
    addAndMakeVisible(rxButton_);
    addAndMakeVisible(startStopButton_);

    txButton_.onClick = [this] { setMode(true); };
    rxButton_.onClick = [this] { setMode(false); };
    startStopButton_.onClick = [this] {
        if (processor_.isStreamRunning()) {
            processor_.stopStream();
            feedbackText_ = tr("Потік зупинено");
        } else {
            applyNetworkFromUi();
            processor_.startStream();
            feedbackText_ = tr("Потік запущено");
        }
        feedbackTimer_ = 75;
    };

    // Scenario preset buttons
    const char* presetLabels[4] = {
        "Кабель 1 Gbps (PCM24)",
        "Wi-Fi Економ (ADPCM)",
        "Wi-Fi 48к (Opus 128)",
        "XR18 18 кан. (MixToPC)"
    };
    for (size_t i = 0; i < presetButtons_.size(); ++i) {
        presetButtons_[i].setButtonText(tr(presetLabels[i]));
        presetButtons_[i].onClick = [this, i] { handlePresetClick(static_cast<int>(i)); };
        addAndMakeVisible(presetButtons_[i]);
    }

    // Transport selector buttons
    const char* transportLabels[3] = { "Multicast", "Unicast", "RTP / AES67" };
    for (size_t i = 0; i < transportButtons_.size(); ++i) {
        transportButtons_[i].setButtonText(tr(transportLabels[i]));
        transportButtons_[i].onClick = [this, i] { setTransportMode(static_cast<int>(i)); };
        addAndMakeVisible(transportButtons_[i]);
    }

    // Network editors
    styleDarkEditor(hostEditor_, tr("239.255.10.10 або IP ПК"));
    hostEditor_.setText(processor_.getTargetHost(), juce::dontSendNotification);
    addAndMakeVisible(hostEditor_);

    styleDarkEditor(portEditor_, "49160");
    portEditor_.setInputRestrictions(5, "0123456789");
    portEditor_.setText(juce::String(processor_.getTargetPort()), juce::dontSendNotification);
    addAndMakeVisible(portEditor_);

    styleDarkEditor(nameEditor_, tr("Імʼя (* = будь-який RX)"));
    nameEditor_.setText(processor_.getStreamName(), juce::dontSendNotification);
    addAndMakeVisible(nameEditor_);

    styleDarkEditor(pskEditor_, tr("Ключ PSK (необовʼязково)"));
    pskEditor_.setPasswordCharacter(0x2022);
    pskEditor_.setText(processor_.getPskKey(), juce::dontSendNotification);
    addAndMakeVisible(pskEditor_);

    applyButton_.setButtonText(tr("Застосувати"));
    applyButton_.setColour(juce::TextButton::buttonColourId, kAccent);
    applyButton_.setColour(juce::TextButton::textColourOffId, kBgCanvas);
    applyButton_.onClick = [this] { applyNetworkFromUi(); };
    addAndMakeVisible(applyButton_);

    styleDarkCombo(discoveredBox_);
    discoveredBox_.setTextWhenNothingSelected(tr("Поки що не знайдено жодного потоку в LAN..."));
    discoveredBox_.onChange = [this] {
        const int idx = discoveredBox_.getSelectedItemIndex();
        if (idx >= 0 && idx < static_cast<int>(lastStreams_.size())) {
            const auto& s = lastStreams_[static_cast<size_t>(idx)];
            hostEditor_.setText(s.hostIp, juce::dontSendNotification);
            hostEditor_.setCaretPosition(0);
            portEditor_.setText(juce::String(s.port), juce::dontSendNotification);
            nameEditor_.setText(s.name, juce::dontSendNotification);
            hostEditor_.repaint();
            portEditor_.repaint();
            nameEditor_.repaint();

            const bool isMulti = s.hostIp.startsWith("224.") || s.hostIp.startsWith("239.");
            if (auto* tParam = dynamic_cast<juce::RangedAudioParameter*>(processor_.apvts.getParameter("transport"))) {
                tParam->beginChangeGesture();
                tParam->setValueNotifyingHost(tParam->convertTo0to1(isMulti ? 0.0f : 1.0f));
                tParam->endChangeGesture();
            }
            if (auto* param = processor_.apvts.getParameter("mode")) {
                param->beginChangeGesture();
                param->setValueNotifyingHost(1.0f); // RX without double restart
                param->endChangeGesture();
            }
            applyNetworkFromUi();
        }
    };
    addAndMakeVisible(discoveredBox_);

    // Audio & Codec controls
    styleDarkCombo(codecBox_);
    codecBox_.addItemList({
        tr("PCM 24-біт"),
        tr("PCM 16-біт"),
        tr("FLAC (-> PCM24)"),
        tr("Opus Low-Delay"),
        tr("ADPCM 4:1 (Wi-Fi)"),
        tr("µ-law 8-біт (швидк.)")
    }, 1);
    codecBox_.onChange = [this] {
        if (uiReady_ && processor_.isStreamRunning()) processor_.startStream();
    };
    addAndMakeVisible(codecBox_);

    styleDarkCombo(bufferBox_);
    bufferBox_.addItemList({
        tr("32 семпл."),
        tr("64 семпл."),
        tr("128 семпл."),
        tr("256 семпл."),
        tr("512 семпл."),
        tr("1024 семпл.")
    }, 1);
    bufferBox_.onChange = [this] {
        if (uiReady_ && processor_.isStreamRunning()) processor_.startStream();
    };
    addAndMakeVisible(bufferBox_);

    styleDarkCombo(jitterBox_);
    jitterBox_.addItemList({
        tr("0 пак."),
        tr("1 пак."),
        tr("2 пак."),
        tr("3 пак."),
        tr("4 пак."),
        tr("6 пак."),
        tr("8 пак."),
        tr("12 пак.")
    }, 1);
    jitterBox_.onChange = [this] {
        if (uiReady_ && processor_.isStreamRunning()) processor_.startStream();
    };
    addAndMakeVisible(jitterBox_);

    styleDarkCombo(channelsBox_);
    channelsBox_.addItemList({
        tr("1 кан."),
        tr("2 кан."),
        tr("4 кан."),
        tr("8 кан."),
        tr("18 кан. (XR18)"),
        tr("24 кан."),
        tr("32 кан.")
    }, 1);
    channelsBox_.onChange = [this] {
        if (uiReady_ && processor_.isStreamRunning()) processor_.startStream();
    };
    addAndMakeVisible(channelsBox_);

    styleDarkCombo(testSignalBox_);
    testSignalBox_.addItemList({
        tr("Вимкнено (робочий звук)"),
        tr("Тон 1 кГц (-12 dB)"),
        tr("Студійний акорд Cmaj7")
    }, 1);
    addAndMakeVisible(testSignalBox_);

    styleSlider(bitrateSlider_, tr(" кбіт/с"), 82);
    bitrateSlider_.onDragEnd = [this] {
        if (uiReady_ && processor_.isStreamRunning()) processor_.startStream();
    };
    addAndMakeVisible(bitrateSlider_);

    styleSlider(flacLevelSlider_, tr(" рів."), 68);
    flacLevelSlider_.onDragEnd = [this] {
        if (uiReady_ && processor_.isStreamRunning()) processor_.startStream();
    };
    addAndMakeVisible(flacLevelSlider_);

    styleSlider(gainSlider_, " dB", 72);
    addAndMakeVisible(gainSlider_);

    muteButton_.setButtonText(tr("Тиша"));
    fecButton_.setButtonText(tr("FEC / PLC"));
    asrcButton_.setButtonText(tr("ASRC"));
    dscpButton_.setButtonText(tr("DSCP QoS"));
    discoveryButton_.setButtonText(tr("Автопошук LAN"));

    styleToggle(muteButton_);
    styleToggle(fecButton_);
    styleToggle(asrcButton_);
    styleToggle(dscpButton_);
    styleToggle(discoveryButton_);

    fecButton_.onClick = [this] { if (uiReady_ && processor_.isStreamRunning()) processor_.startStream(); };
    asrcButton_.onClick = [this] { if (uiReady_ && processor_.isStreamRunning()) processor_.startStream(); };
    dscpButton_.onClick = [this] { if (uiReady_ && processor_.isStreamRunning()) processor_.startStream(); };
    discoveryButton_.onClick = [this] { if (uiReady_ && processor_.isStreamRunning()) processor_.startStream(); };

    systemAudioButton_.setButtonText(tr("Звук ПК"));
    styleToggle(systemAudioButton_);
    const bool canCapturePc = processor_.isStandaloneApp() && processor_.isSystemAudioSupported();
    systemAudioButton_.setEnabled(canCapturePc);
    systemAudioButton_.setTooltip(
        canCapturePc
            ? tr("Захоплювати весь звук ПК (браузер, плеєр, ігри) без віртуального кабелю — у режимі TX")
            : (processor_.isStandaloneApp()
                ? tr("На цій ОС системне захоплення недоступне (використовуйте Windows або BlackHole)")
                : tr("Доступно в окремій десктопній програмі LanBridge Standalone"))
    );
    systemAudioButton_.onClick = [this] {
        if (uiReady_ && processor_.isStreamRunning()) processor_.startStream();
    };

    multiCaptureButton_.setButtonText(tr("XR18 / 18 кан."));
    styleToggle(multiCaptureButton_);
    const bool canMultiCapture = processor_.isStandaloneApp();
    multiCaptureButton_.setEnabled(canMultiCapture);
    multiCaptureButton_.setTooltip(
        canMultiCapture
            ? tr("Захоплювати 18/32 каналів напряму з Behringer X AIR XR18 (без Reaper) — потік MixToPC")
            : tr("Доступно в окремій десктопній програмі LanBridge Standalone")
    );
    multiCaptureButton_.onClick = [this] {
        if (uiReady_ && processor_.isStreamRunning()) processor_.startStream();
    };

    xr18SetupButton_.setButtonText(tr("Входи..."));
    xr18SetupButton_.setColour(juce::TextButton::buttonColourId, kBgRecess);
    xr18SetupButton_.setColour(juce::TextButton::textColourOffId, kTextMain);
    xr18SetupButton_.setEnabled(canMultiCapture);
    xr18SetupButton_.onClick = [this] {
        auto* sel = new juce::AudioDeviceSelectorComponent(
            processor_.getMultiCaptureManager(),
            1, 32, 0, 0, false, false, true, false);
        sel->setSize(520, 420);
        juce::DialogWindow::LaunchOptions opts;
        opts.content.setOwned(sel);
        opts.dialogTitle = tr("Входи аудіо (Behringer X AIR XR18 / 18 кан.)");
        opts.dialogBackgroundColour = kBgPanel;
        opts.escapeKeyTriggersCloseButton = true;
        opts.useNativeTitleBar = true;
        opts.resizable = false;
        opts.launchAsync();
    };

    addAndMakeVisible(muteButton_);
    addAndMakeVisible(fecButton_);
    addAndMakeVisible(asrcButton_);
    addAndMakeVisible(dscpButton_);
    addAndMakeVisible(discoveryButton_);
    addAndMakeVisible(systemAudioButton_);
    addAndMakeVisible(multiCaptureButton_);
    addAndMakeVisible(xr18SetupButton_);

    // Wire APVTS attachments so EVERY control drives real DSP parameters
    codecAttach_        = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(processor_.apvts, "codec", codecBox_);
    bufferAttach_       = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(processor_.apvts, "buffer", bufferBox_);
    jitterAttach_       = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(processor_.apvts, "jitter", jitterBox_);
    channelsAttach_     = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(processor_.apvts, "channels", channelsBox_);
    testSignalAttach_   = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(processor_.apvts, "testSignal", testSignalBox_);
    bitrateAttach_      = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(processor_.apvts, "bitrate", bitrateSlider_);
    flacLevelAttach_    = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(processor_.apvts, "flacLevel", flacLevelSlider_);
    gainAttach_         = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(processor_.apvts, "gain", gainSlider_);
    muteAttach_         = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "mute", muteButton_);
    fecAttach_          = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "fec", fecButton_);
    asrcAttach_         = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "asrc", asrcButton_);
    dscpAttach_         = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "dscp", dscpButton_);
    discoveryAttach_    = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "discovery", discoveryButton_);
    systemAudioAttach_  = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "systemAudio", systemAudioButton_);
    multiCaptureAttach_ = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "multiCapture", multiCaptureButton_);

    uiReady_ = true;
    startTimerHz(30);
}

void ${targetName}AudioProcessorEditor::styleDarkEditor(juce::TextEditor& ed, const juce::String& placeholder) {
    ed.setColour(juce::TextEditor::backgroundColourId, kBgRecess);
    ed.setColour(juce::TextEditor::textColourId, kTextMain);
    ed.setColour(juce::TextEditor::outlineColourId, kBorder);
    ed.setColour(juce::TextEditor::focusedOutlineColourId, kAccent);
    ed.setTextToShowWhenEmpty(placeholder, kTextDim);
    ed.setFont(juce::FontOptions(12.5f));
}

void ${targetName}AudioProcessorEditor::styleDarkCombo(juce::ComboBox& box) {
    box.setColour(juce::ComboBox::backgroundColourId, kBgRecess);
    box.setColour(juce::ComboBox::textColourId, kTextMain);
    box.setColour(juce::ComboBox::outlineColourId, kBorder);
    box.setColour(juce::ComboBox::arrowColourId, kTextMuted);
}

void ${targetName}AudioProcessorEditor::styleToggle(juce::ToggleButton& btn) {
    btn.setColour(juce::ToggleButton::textColourId, kTextMain);
    btn.setColour(juce::ToggleButton::tickColourId, kAccent);
    btn.setColour(juce::ToggleButton::tickDisabledColourId, kTextDim);
}

void ${targetName}AudioProcessorEditor::styleSlider(juce::Slider& slider, const juce::String& suffix, int textBoxWidth) {
    slider.setSliderStyle(juce::Slider::LinearHorizontal);
    slider.setTextBoxStyle(juce::Slider::TextBoxRight, false, textBoxWidth, 22);
    slider.setTextValueSuffix(suffix);
    slider.setColour(juce::Slider::trackColourId, kAccent);
    slider.setColour(juce::Slider::thumbColourId, kAccent);
    slider.setColour(juce::Slider::backgroundColourId, kBorder);
    slider.setColour(juce::Slider::textBoxTextColourId, kTextMain);
    slider.setColour(juce::Slider::textBoxOutlineColourId, kBorder);
}

void ${targetName}AudioProcessorEditor::setMode(bool isTx) {
    if (auto* param = processor_.apvts.getParameter("mode")) {
        param->beginChangeGesture();
        param->setValueNotifyingHost(isTx ? 0.0f : 1.0f);
        param->endChangeGesture();
    }
    processor_.applyNetworkSettings(
        hostEditor_.getText(),
        portEditor_.getText().getIntValue(),
        nameEditor_.getText(),
        pskEditor_.getText()
    );
    feedbackText_ = tr(isTx ? "Режим: TX Передавач" : "Режим: RX Приймач");
    feedbackTimer_ = 75;
    repaint();
}

void ${targetName}AudioProcessorEditor::setTransportMode(int transportIdx) {
    if (auto* param = dynamic_cast<juce::RangedAudioParameter*>(processor_.apvts.getParameter("transport"))) {
        param->beginChangeGesture();
        param->setValueNotifyingHost(param->convertTo0to1(static_cast<float>(transportIdx)));
        param->endChangeGesture();
    }
    const juce::String curHost = hostEditor_.getText().trim();
    const bool isCurMulti = curHost.startsWith("239.") || curHost.startsWith("224.");
    if (transportIdx == 1 && isCurMulti) {
        juce::String suggested = "192.168.1.50";
        const auto firstIp = localIpText_.upToFirstOccurrenceOf(",", false, false).trim();
        const auto parts = juce::StringArray::fromTokens(firstIp, ".", "");
        if (parts.size() == 4)
            suggested = parts[0] + "." + parts[1] + "." + parts[2] + ".50";
        if (!lastStreams_.empty() && lastStreams_[0].senderIp.isNotEmpty())
            suggested = lastStreams_[0].senderIp;
        hostEditor_.setText(suggested, juce::dontSendNotification);
        hostEditor_.repaint();
    } else if (transportIdx != 1 && !isCurMulti) {
        hostEditor_.setText("239.255.10.10", juce::dontSendNotification);
        hostEditor_.repaint();
    }
    applyNetworkFromUi();
}

void ${targetName}AudioProcessorEditor::handlePresetClick(int presetIndex) {
    const juce::String curHost = hostEditor_.getText().trim();
    const bool isCurMulti = curHost.startsWith("239.") || curHost.startsWith("224.");
    const bool wantsUnicast = (presetIndex == 1 || presetIndex == 2);
    if (wantsUnicast && isCurMulti) {
        juce::String suggested = "192.168.1.50";
        const auto firstIp = localIpText_.upToFirstOccurrenceOf(",", false, false).trim();
        const auto parts = juce::StringArray::fromTokens(firstIp, ".", "");
        if (parts.size() == 4)
            suggested = parts[0] + "." + parts[1] + "." + parts[2] + ".50";
        if (!lastStreams_.empty() && lastStreams_[0].senderIp.isNotEmpty())
            suggested = lastStreams_[0].senderIp;
        hostEditor_.setText(suggested, juce::dontSendNotification);
        hostEditor_.repaint();
    } else if (!wantsUnicast && !isCurMulti) {
        hostEditor_.setText("239.255.10.10", juce::dontSendNotification);
        hostEditor_.repaint();
    }

    if (presetIndex == 3) {
        nameEditor_.setText("MixToPC", juce::dontSendNotification);
        nameEditor_.repaint();
    } else if (presetIndex == 0 && nameEditor_.getText().trim().equalsIgnoreCase("MixToPC")) {
        nameEditor_.setText("PCToOBS", juce::dontSendNotification);
        nameEditor_.repaint();
    }

    // Suppress attachment-driven onChange restarts so transport restarts only once
    uiReady_ = false;
    processor_.applyPreset(presetIndex, false);
    uiReady_ = true;

    processor_.applyNetworkSettings(
        hostEditor_.getText(),
        portEditor_.getText().getIntValue() > 0 ? portEditor_.getText().getIntValue() : 49160,
        nameEditor_.getText(),
        pskEditor_.getText()
    );

    const char* names[4] = {
        "Пресет: Кабель 1 Gbps (v3 OBS-сумісний)",
        "Пресет: Wi-Fi Економ (ADPCM + Unicast)",
        "Пресет: Opus 128 кбіт/с (Unicast)",
        "Пресет: XR18 18 кан. (MixToPC, v4 синхр.)"
    };
    feedbackText_ = tr(names[juce::jlimit(0, 3, presetIndex)]);
    feedbackTimer_ = 90;
    repaint();
}

void ${targetName}AudioProcessorEditor::applyNetworkFromUi() {
    localIpText_ = ${targetName}AudioProcessor::getLocalIpSummary();
    const int port = juce::jlimit(1024, 65535, portEditor_.getText().getIntValue() > 0
                                               ? portEditor_.getText().getIntValue()
                                               : 49160);
    portEditor_.setText(juce::String(port), juce::dontSendNotification);

    processor_.applyNetworkSettings(
        hostEditor_.getText(),
        port,
        nameEditor_.getText(),
        pskEditor_.getText()
    );
    const uint32_t sid = processor_.transport.getActiveStreamId();
    const juce::String idTag = sid == 0
        ? tr("БУДЬ-ЯКИЙ *")
        : "#" + juce::String::toHexString(static_cast<juce::int64>(sid)).paddedLeft('0', 8).toUpperCase();
    const juce::String encTag = processor_.transport.isEncryptionEnabled() ? tr(" ШИФР.") : tr(" ВІДКР.");
    feedbackText_ = tr("Застосовано: ") + processor_.transport.getActiveHost() + ":"
        + juce::String(processor_.transport.getActivePort()) + " [" + idTag + encTag + "]";
    feedbackTimer_ = 90;
    repaint();
}

void ${targetName}AudioProcessorEditor::refreshDiscoveredStreams() {
    auto streams = processor_.transport.getDiscoveredStreams();
    const int prevIdx = discoveredBox_.getSelectedItemIndex();
    juce::String prevKey;
    if (prevIdx >= 0 && prevIdx < static_cast<int>(lastStreams_.size())) {
        const auto& prev = lastStreams_[static_cast<size_t>(prevIdx)];
        prevKey = prev.senderIp + "|" + prev.hostIp + "|" + juce::String(prev.port) + "|" + prev.name;
    }

    lastStreams_ = streams;
    discoveredBox_.clear(juce::dontSendNotification);
    int matchedId = 0;
    for (int i = 0; i < static_cast<int>(streams.size()); ++i) {
        const auto& s = streams[static_cast<size_t>(i)];
        const juce::String label = (s.senderIp.isNotEmpty() && s.senderIp != s.hostIp)
            ? (s.name + " (" + s.senderIp + " -> " + s.hostIp + ":" + juce::String(s.port) + ")")
            : (s.name + " (" + s.hostIp + ":" + juce::String(s.port) + ")");
        discoveredBox_.addItem(label, i + 1);
        const juce::String key = s.senderIp + "|" + s.hostIp + "|" + juce::String(s.port) + "|" + s.name;
        if (prevKey.isNotEmpty() && key == prevKey)
            matchedId = i + 1;
    }
    if (matchedId > 0)
        discoveredBox_.setSelectedId(matchedId, juce::dontSendNotification);
}

void ${targetName}AudioProcessorEditor::timerCallback() {
    const float rawL = processor_.meterPeakL.load(std::memory_order_relaxed);
    const float rawR = processor_.meterPeakR.load(std::memory_order_relaxed);
    displayPeakL_ = juce::jmax(displayPeakL_ * 0.84f, rawL);
    displayPeakR_ = juce::jmax(displayPeakR_ * 0.84f, rawR);
    displayCorr_ = displayCorr_ * 0.82f + processor_.meterCorrelation.load(std::memory_order_relaxed) * 0.18f;

    if (rawL >= holdPeakL_) { holdPeakL_ = rawL; holdDecayL_ = 30; }
    else if (holdDecayL_ > 0) --holdDecayL_;
    else holdPeakL_ *= 0.92f;

    if (rawR >= holdPeakR_) { holdPeakR_ = rawR; holdDecayR_ = 30; }
    else if (holdDecayR_ > 0) --holdDecayR_;
    else holdPeakR_ *= 0.92f;

    // Header button state sync
    const bool isTx = processor_.apvts.getRawParameterValue("mode")->load() < 0.5f;
    txButton_.setColour(juce::TextButton::buttonColourId, isTx ? kAccent : kBgRecess);
    txButton_.setColour(juce::TextButton::textColourOffId, isTx ? kBgCanvas : kTextMuted);
    rxButton_.setColour(juce::TextButton::buttonColourId, !isTx ? kAccent : kBgRecess);
    rxButton_.setColour(juce::TextButton::textColourOffId, !isTx ? kBgCanvas : kTextMuted);

    const bool running = processor_.isStreamRunning();
    startStopButton_.setButtonText(tr(running ? "СТОП" : "СТАРТ"));
    startStopButton_.setColour(juce::TextButton::buttonColourId, running ? juce::Colour(0xff3a1d20) : juce::Colour(0xff183524));
    startStopButton_.setColour(juce::TextButton::textColourOffId, running ? juce::Colour(0xfffca5a5) : kGreen);

    // Preset highlight sync (include transport mode so Multicast doesn't masquerade as Wi-Fi Unicast preset)
    const int codecIdx = static_cast<int>(processor_.apvts.getRawParameterValue("codec")->load());
    const int bufIdx = static_cast<int>(processor_.apvts.getRawParameterValue("buffer")->load());
    const int chIdx = static_cast<int>(processor_.apvts.getRawParameterValue("channels")->load());
    const int trIdx = processor_.getSelectedTransportMode();
    const bool presetActive[4] = {
        codecIdx == 0 && bufIdx == 1 && chIdx == 1 && trIdx == 0,
        codecIdx == 4 && bufIdx == 4 && chIdx == 1 && trIdx == 1,
        codecIdx == 3 && bufIdx == 3 && chIdx == 1 && trIdx == 1,
        codecIdx == 0 && bufIdx == 2 && chIdx == 4 && trIdx == 0
    };
    for (size_t i = 0; i < presetButtons_.size(); ++i) {
        presetButtons_[i].setColour(juce::TextButton::buttonColourId, presetActive[i] ? juce::Colour(0xff2c2416) : kBgRecess);
        presetButtons_[i].setColour(juce::TextButton::textColourOffId, presetActive[i] ? kAccent : kTextMuted);
    }

    // Transport button highlight sync
    const int tMode = processor_.getSelectedTransportMode();
    for (size_t i = 0; i < transportButtons_.size(); ++i) {
        const bool active = (static_cast<int>(i) == tMode);
        transportButtons_[i].setColour(juce::TextButton::buttonColourId, active ? juce::Colour(0xff2c2416) : kBgRecess);
        transportButtons_[i].setColour(juce::TextButton::textColourOffId, active ? kAccent : kTextMuted);
    }

    // Live bitrate calculation every ~500 ms
    const int64_t now = juce::Time::currentTimeMillis();
    const uint64_t curBytes = processor_.transport.getBytesTransferred();
    if (now - prevRateMs_ >= 500) {
        const double dtSec = static_cast<double>(now - prevRateMs_) / 1000.0;
        const double deltaBytes = curBytes >= prevBytes_ ? static_cast<double>(curBytes - prevBytes_) : 0.0;
        liveKbps_ = static_cast<float>((deltaBytes * 8.0 / 1000.0) / (std::max)(0.1, dtSec));
        prevBytes_ = curBytes;
        prevRateMs_ = now;
    }

    if (++discoveryTick_ >= 60) {
        discoveryTick_ = 0;
        refreshDiscoveredStreams();
    }

    if (feedbackTimer_ > 0) --feedbackTimer_;

    repaint();
}

void ${targetName}AudioProcessorEditor::paint(juce::Graphics& g) {
    g.fillAll(kBgCanvas);

    auto drawCard = [&](float x, float y, float w, float h) {
        g.setColour(kBgPanel);
        g.fillRoundedRectangle(x, y, w, h, 10.0f);
        g.setColour(kBorder);
        g.drawRoundedRectangle(x, y, w, h, 10.0f, 1.0f);
    };

    // Top Header Bar
    g.setColour(kBgPanel);
    g.fillRect(0, 0, getWidth(), 56);
    g.setColour(kBorder);
    g.drawHorizontalLine(56, 0.0f, static_cast<float>(getWidth()));

    int titleX = 20;
    if (logoImage_.isValid()) {
        juce::Graphics::ScopedSaveState ss(g);
        juce::Path clip;
        clip.addRoundedRectangle(20.0f, 10.0f, 36.0f, 36.0f, 7.0f);
        g.reduceClipRegion(clip);
        g.drawImage(logoImage_, 20.0f, 10.0f, 36.0f, 36.0f,
                    0, 0, logoImage_.getWidth(), logoImage_.getHeight());
        g.setColour(kBorder);
        g.drawRoundedRectangle(20.0f, 10.0f, 36.0f, 36.0f, 7.0f, 1.0f);
        titleX = 64;
    }

    const auto titleFont = juce::FontOptions(20.0f, juce::Font::bold);
    const juce::String titleStr = "${config.pluginName}";
    g.setColour(kTextMain);
    g.setFont(titleFont);
    g.drawText(titleStr, titleX, 9, 260, 24, juce::Justification::left);
    const int brandX = titleX + static_cast<int>(juce::GlyphArrangement::getStringWidth(juce::Font(titleFont), titleStr)) + 10;
    if (brandX < 420) {
        g.setColour(kTextMuted);
        g.setFont(juce::FontOptions(11.0f, juce::Font::bold));
        g.drawText("${config.manufacturer}", brandX, 14, 490 - brandX, 16, juce::Justification::left);
    }

    const bool running = processor_.isStreamRunning();
    const bool isTx = processor_.apvts.getRawParameterValue("mode")->load() < 0.5f;
    const uint32_t activeId = processor_.transport.getActiveStreamId();
    const juce::String idBadge = activeId == 0
        ? tr("БУДЬ-ЯКИЙ *")
        : processor_.getStreamName() + " #"
            + juce::String::toHexString(static_cast<juce::int64>(activeId)).paddedLeft('0', 8).toUpperCase();
    g.setColour(running ? (isTx ? kAccent : kGreen) : kRed);
    g.setFont(juce::FontOptions(11.0f, juce::Font::bold));
    const juce::String encBadge = processor_.transport.isEncryptionEnabled() ? tr(" ШИФР.") : tr(" ВІДКР.");
    const juce::String modePrefix = isTx
        ? (processor_.isMultiCaptureActive() ? tr("TX XR18 [")
            : (processor_.isSystemAudioActive() ? tr("TX ПК [") : "TX ["))
        : (processor_.transport.getActiveProtocolVersion() == 4 ? "RX v4 [" : "RX [");
    const juce::String statusText = running
        ? modePrefix + idBadge + encBadge + (isTx ? "] -> " : "] <- ")
            + processor_.transport.getActiveHost() + ":" + juce::String(processor_.transport.getActivePort())
        : tr("ЗУПИНЕНО");
    g.drawText(statusText, titleX, 33, 506 - titleX, 16, juce::Justification::left);

    // Card 1: Scenario Presets
    drawCard(20.0f, 68.0f, 820.0f, 52.0f);

    // Card 2: Network Routing
    drawCard(20.0f, 130.0f, 820.0f, 156.0f);
    g.setColour(kTextMain);
    g.setFont(juce::FontOptions(13.0f, juce::Font::bold));
    g.drawText(tr("Мережева маршрутизація"), 36, 138, 250, 20, juce::Justification::left);

    g.setColour(kTextMuted);
    g.setFont(juce::FontOptions(11.0f));
    g.drawText(tr("IP цього ПК: ") + localIpText_, 300, 138, 524, 20, juce::Justification::right);

    g.setColour(kTextDim);
    g.drawText(tr("Для Wi-Fi краще Unicast"), 648, 166, 176, 16, juce::Justification::right);
    g.drawText(tr("IP / Multicast адреса"), 36, 192, 196, 14, juce::Justification::left);
    g.drawText(tr("UDP Порт"), 240, 192, 76, 14, juce::Justification::left);
    g.drawText(tr("Імʼя / фільтр (* = будь-який)"), 324, 192, 206, 14, juce::Justification::left);
    g.drawText(tr("Ключ PSK (необовʼязково)"), 538, 192, 182, 14, juce::Justification::left);
    g.drawText(tr("Знайдені потоки у LAN"), 36, 238, 260, 14, juce::Justification::left);

    if (feedbackTimer_ > 0 && feedbackText_.isNotEmpty()) {
        g.setColour(kGreen);
        g.setFont(juce::FontOptions(11.0f, juce::Font::bold));
        g.drawText(feedbackText_, 320, 238, 504, 15, juce::Justification::right);
    }

    // Card 3: Codec, Buffer & Test Signal
    drawCard(20.0f, 296.0f, 820.0f, 148.0f);
    g.setColour(kTextMain);
    g.setFont(juce::FontOptions(13.0f, juce::Font::bold));
    g.drawText(tr("Кодек, буфер і тестовий сигнал"), 36, 304, 300, 20, juce::Justification::left);

    g.setColour(kTextDim);
    g.setFont(juce::FontOptions(11.0f));
    g.drawText(tr("Кодек"), 36, 326, 172, 14, juce::Justification::left);
    g.drawText(tr("Буфер / пакет"), 214, 326, 106, 14, juce::Justification::left);
    g.drawText(tr("Jitter-буфер"), 326, 326, 98, 14, juce::Justification::left);
    g.drawText(tr("Канали"), 430, 326, 134, 14, juce::Justification::left);
    g.drawText(tr("Тестовий сигнал"), 570, 326, 254, 14, juce::Justification::left);

    g.drawText(tr("Бітрейт Opus"), 36, 376, 104, 16, juce::Justification::left);
    g.drawText(tr("Рівень FLAC"), 440, 376, 94, 16, juce::Justification::left);
    g.drawText(tr("Trim"), 36, 412, 38, 16, juce::Justification::left);

    // Card 4: Meters, Latency Breakdown & Live Diagnostics
    drawCard(20.0f, 454.0f, 820.0f, 232.0f);

    auto drawMeter = [&](int y, float peak, float hold, const juce::String& label) {
        const float x = 58.0f;
        const float mw = 688.0f;
        g.setColour(kTextMuted);
        g.setFont(juce::FontOptions(11.0f, juce::Font::bold));
        g.drawText(label, 36, y - 2, 18, 16, juce::Justification::left);

        g.setColour(kBgRecess);
        g.fillRoundedRectangle(x, static_cast<float>(y), mw, 11.0f, 3.0f);

        const float db = peak > 0.0001f ? juce::jlimit(-60.0f, 6.0f, 20.0f * std::log10(peak)) : -60.0f;
        const float norm = juce::jlimit(0.0f, 1.0f, (db + 60.0f) / 60.0f);
        const int segs = 60;
        const float segW = mw / static_cast<float>(segs);
        const int activeSegs = static_cast<int>(std::round(norm * static_cast<float>(segs)));

        for (int i = 0; i < activeSegs; ++i) {
            const float ratio = static_cast<float>(i) / static_cast<float>(segs);
            g.setColour(ratio > 0.92f ? kRed : (ratio > 0.78f ? kAccent : kGreen));
            g.fillRect(x + i * segW + 1.0f, static_cast<float>(y) + 1.0f, segW - 2.0f, 9.0f);
        }

        if (hold > 0.001f) {
            const float hDb = juce::jlimit(-60.0f, 6.0f, 20.0f * std::log10(hold));
            const float hNorm = juce::jlimit(0.0f, 1.0f, (hDb + 60.0f) / 60.0f);
            g.setColour(hDb > -1.0f ? kRed : kTextMain);
            g.fillRect(x + hNorm * mw - 1.0f, static_cast<float>(y), 2.0f, 11.0f);
        }

        g.setColour(peak >= 0.99f ? kRed : kTextMain);
        g.setFont(juce::FontOptions(11.0f));
        g.drawText(db <= -59.0f ? "-inf dB" : juce::String(db, 1) + " dB",
                   752, y - 2, 72, 16, juce::Justification::right);
    };

    drawMeter(470, displayPeakL_, holdPeakL_, "L");
    drawMeter(490, displayPeakR_, holdPeakR_, "R");

    // Phase Correlation bar
    g.setColour(kTextMuted);
    g.setFont(juce::FontOptions(10.5f));
    g.drawText(tr("Фаза"), 36, 509, 38, 12, juce::Justification::left);
    g.setColour(kBgRecess);
    g.fillRoundedRectangle(76.0f, 512.0f, 670.0f, 6.0f, 2.0f);
    g.setColour(kBorder);
    g.fillRect(76.0f + 335.0f, 510.0f, 1.0f, 10.0f);
    const float cx = 76.0f + ((juce::jlimit(-1.0f, 1.0f, displayCorr_) + 1.0f) * 0.5f) * 670.0f;
    g.setColour(displayCorr_ < 0.0f ? kRed : kGreen);
    g.fillRect(cx - 3.0f, 510.0f, 6.0f, 10.0f);
    g.setColour(kTextMain);
    g.drawText(juce::String(displayCorr_, 2), 752, 508, 72, 14, juce::Justification::right);

    // Latency Budget Stacked Bar
    const auto m = processor_.getStreamMetrics();
    g.setColour(kTextMain);
    g.setFont(juce::FontOptions(11.5f, juce::Font::bold));
    g.drawText(tr("Структура повної затримки"), 36, 531, 300, 16, juce::Justification::left);
    g.setColour(kAccent);
    g.drawText(juce::String(m.totalMs, 2) + tr(" мс"), 680, 531, 144, 16, juce::Justification::right);

    const float barX = 36.0f;
    const float barY = 550.0f;
    const float barW = 788.0f;
    const float barH = 10.0f;
    g.setColour(kBgRecess);
    g.fillRoundedRectangle(barX, barY, barW, barH, 4.0f);

    const float denom = (std::max)(0.5f, m.totalMs);
    const float wBuf = barW * (m.bufferMs / denom);
    const float wCod = barW * (m.codecMs / denom);
    const float wNet = barW * (m.networkMs / denom);
    const float wJit = (std::max)(0.0f, barW - wBuf - wCod - wNet);

    float curX = barX;
    if (wBuf > 0.5f) { g.setColour(kAccent); g.fillRect(curX, barY, wBuf, barH); curX += wBuf; }
    if (wCod > 0.5f) { g.setColour(kBlue);   g.fillRect(curX, barY, wCod, barH); curX += wCod; }
    if (wNet > 0.5f) { g.setColour(kGreen);  g.fillRect(curX, barY, wNet, barH); curX += wNet; }
    if (wJit > 0.5f) { g.setColour(kSlate);  g.fillRect(curX, barY, wJit, barH); }

    g.setColour(kTextMuted);
    g.setFont(juce::FontOptions(10.5f));
    const juce::String legend =
        tr("Буфер: ") + juce::String(m.bufferMs, 2) + tr(" мс   ·   ")
        + tr("Кодек: ") + juce::String(m.codecMs, 2) + tr(" мс   ·   ")
        + "LAN: " + juce::String(m.networkMs, 2) + tr(" мс   ·   ")
        + "Jitter: " + juce::String(m.jitterMs, 2) + tr(" мс   ·   ")
        + tr("Оцінка смуги: ") + juce::String(m.wireKbps / 1000.0f, 2) + tr(" Мбіт/с (")
        + juce::String(static_cast<int>(std::round(m.packetsPerSec))) + tr(" пак./с)");
    g.drawText(legend, 36, 563, 788, 16, juce::Justification::left);

    // Live Diagnostics Box
    g.setColour(kBgRecess);
    g.fillRoundedRectangle(36.0f, 586.0f, 788.0f, 64.0f, 6.0f);
    g.setColour(kBorder);
    g.drawRoundedRectangle(36.0f, 586.0f, 788.0f, 64.0f, 6.0f, 1.0f);

    auto drawDiag = [&](int y, const juce::Colour& c, const juce::String& text) {
        g.setColour(c);
        g.fillEllipse(48.0f, static_cast<float>(y + 4), 7.0f, 7.0f);
        g.setFont(juce::FontOptions(11.0f));
        g.drawText(text, 62, y, 750, 16, juce::Justification::left);
    };

    if (m.isChunkedV4 && m.mtuSafe) {
        drawDiag(593, kGreen, tr("Протокол v4 (фазово-синхр.): ") + juce::String(m.chunksPerFrame)
            + tr("x UDP-чанків по <=") + juce::String(m.bytesPerPacket)
            + tr(" Б (без фрагментації, 18/32 кан.)."));
    } else if (m.mtuSafe) {
        drawDiag(593, kGreen, tr("Протокол v3 (OBS-сумісний): UDP ") + juce::String(m.bytesPerPacket)
            + tr(" Б (без фрагментації, ліміт MTU 1472 Б)."));
    } else {
        drawDiag(593, kRed, tr("ПОМИЛКА MTU: пакет ") + juce::String(m.bytesPerPacket)
            + tr(" Б перевищує 1472 Б. Зменште буфер або оберіть PCM16."));
    }

    const int codecIdxDiag = static_cast<int>(processor_.apvts.getRawParameterValue("codec")->load());
    const uint64_t droppedDiag = processor_.transport.getDroppedPackets();
    const juce::String sysErr = processor_.getSystemAudioError();
    const juce::String multiErr = processor_.getMultiCaptureError();
    const bool wantMultiUi = processor_.isStandaloneApp() && (processor_.apvts.getRawParameterValue("multiCapture")->load() > 0.5f);
    const juce::String activeHostDiag = processor_.transport.getActiveHost().trim();
    const auto localIpTokens = juce::StringArray::fromTokens(localIpText_, ", ", "");
    const bool isSelfUnicastTx = isTx && processor_.getSelectedTransportMode() == 1
        && activeHostDiag.isNotEmpty()
        && localIpTokens.contains(activeHostDiag);

    if (!processor_.transport.isBindOk()) {
        drawDiag(611, kRed, tr("ПОМИЛКА ПОРТУ ") + juce::String(processor_.transport.getActivePort())
            + tr(": зайнятий або заблокований (код ") + juce::String(processor_.transport.getLastSocketError())
            + tr("). Закрийте іншу копію або змініть порт."));
    } else if (isTx && processor_.transport.getSendErrors() > 0) {
        drawDiag(611, kRed, tr("ПОМИЛКА ВІДПРАВКИ UDP (x") + juce::String(processor_.transport.getSendErrors())
            + tr(", код ") + juce::String(processor_.transport.getLastSocketError())
            + tr("): перевірте IP приймача і фаєрвол Windows."));
    } else if (isSelfUnicastTx) {
        drawDiag(611, kRed, tr("УВАГА Unicast: вписано IP цього ж ПК (") + activeHostDiag
            + tr("). Вкажіть IP ПРИЙМАЧА та натисніть «Застосувати»."));
    } else if (processor_.getSelectedTransportMode() == 0 && droppedDiag > 20) {
        drawDiag(611, kRed, tr("ВТРАТИ НА MULTICAST: Wi-Fi ріже multicast! Перемкніть TX і RX на Unicast (IP приймача)."));
    } else if (isTx && wantMultiUi && multiErr.isNotEmpty()) {
        drawDiag(611, kRed, tr("XR18 / Багатокан.: ") + multiErr);
    } else if (isTx && processor_.isMultiCaptureActive()) {
        const juce::String devName = processor_.getMultiCaptureDeviceName().isNotEmpty()
            ? processor_.getMultiCaptureDeviceName()
            : tr("Аудіопристрій");
        drawDiag(611, kGreen, tr("XR18 / Багатокан.: ") + devName + " · "
            + juce::String(processor_.getCurrentSampleRate() / 1000.0, 1) + tr(" кГц · ")
            + juce::String(processor_.getHostChannels()) + tr(" кан. -> потік \\"")
            + processor_.getStreamName() + "\\"");
    } else if (isTx && processor_.isSystemAudioActive() && sysErr.isNotEmpty()) {
        drawDiag(611, kRed, tr("Звук ПК (Loopback): ") + sysErr);
    } else if (isTx && processor_.isSystemAudioActive()) {
        drawDiag(611, kGreen, tr("Захоплення звуку ПК (WASAPI Loopback): ")
            + juce::String(processor_.getCurrentSampleRate() / 1000.0, 1) + tr(" кГц · ")
            + juce::String(processor_.getHostChannels()) + tr(" кан. — весь звук Windows йде в ефір."));
    } else if (m.opusRateWarning) {
        drawDiag(611, kAccent, tr("УВАГА Opus: для >2 кан. або не-48 кГц передається PCM24."));
    } else if (codecIdxDiag == 2) {
        drawDiag(611, kAccent, tr("FLAC зараз передається як PCM24. Для Wi-Fi оберіть ADPCM 4:1 або µ-law."));
    } else if (m.requestedChannels > m.activeChannels) {
        drawDiag(611, kAccent, tr("Канали: обрано ") + juce::String(m.requestedChannels)
            + tr(" кан., але хост надає ") + juce::String(m.activeChannels) + tr(" кан. (працює без помилок у ")
            + juce::String(m.activeChannels) + tr(" кан.)."));
    } else {
        const juce::String tName = processor_.getSelectedTransportMode() == 0
            ? "Multicast"
            : (processor_.getSelectedTransportMode() == 1 ? "Unicast" : "RTP / AES67");
        drawDiag(611, kGreen, tr("Формат узгоджено: ") + juce::String(m.activeChannels)
            + tr(" кан. · ") + juce::String(processor_.getCurrentSampleRate() / 1000.0, 1)
            + tr(" кГц · ") + tName + tr(" · ")
            + (processor_.transport.isEncryptionEnabled() ? tr("PSK увімкнено.") : tr("без шифрування.")));
    }

    if (m.asrcOff) {
        drawDiag(629, kAccent, tr("УВАГА: ASRC вимкнено — на різних ПК через 20–40 хв можливі клацання буфера."));
    } else {
        drawDiag(629, kGreen, tr("ASRC увімкнено — автоматична компенсація дрейфу частот між ПК."));
    }

    // Bottom live telemetry strip
    const int fifoPct = static_cast<int>(
        (static_cast<float>(processor_.transport.getFifoReadySamples())
         / static_cast<float>(processor_.transport.getFifoCapacitySamples())) * 100.0f);
    const juce::String telemetry =
        tr("Пак.: ") + juce::String(processor_.transport.getPacketsTransferred())
        + " | " + juce::String(liveKbps_, 0) + tr(" кбіт/с")
        + " | " + tr("Втрач.: ") + juce::String(processor_.transport.getDroppedPackets())
        + " | " + tr("Перест.: ") + juce::String(processor_.transport.getReorderedPackets())
        + " | " + tr("Ігн.: ") + juce::String(processor_.transport.getIgnoredPackets())
        + " | " + tr("Пом.PSK: ") + juce::String(processor_.transport.getAuthFailedPackets())
        + " | FIFO: " + juce::String(fifoPct) + "%"
        + " | " + juce::String(processor_.transport.getActiveFramesPerPacket()) + " smp"
        + " | " + juce::String(processor_.getCurrentSampleRate() / 1000.0, 1) + tr(" кГц");

    g.setColour(kTextMuted);
    g.setFont(juce::FontOptions(11.0f));
    g.drawText(telemetry, 36, 658, 788, 18, juce::Justification::left);
}

void ${targetName}AudioProcessorEditor::resized() {
    // Header buttons
    txButton_.setBounds(518, 13, 118, 30);
    rxButton_.setBounds(642, 13, 118, 30);
    startStopButton_.setBounds(766, 13, 74, 30);

    // Card 1: Scenario preset buttons
    for (int i = 0; i < 4; ++i) {
        presetButtons_[static_cast<size_t>(i)].setBounds(34 + i * 202, 79, 192, 30);
    }

    // Card 2: Transport switcher + network inputs + discovery
    transportButtons_[0].setBounds(36, 162, 86, 24);
    transportButtons_[1].setBounds(126, 162, 74, 24);
    transportButtons_[2].setBounds(204, 162, 98, 24);
    systemAudioButton_.setBounds(312, 162, 108, 24);
    multiCaptureButton_.setBounds(424, 162, 134, 24);
    xr18SetupButton_.setBounds(562, 162, 78, 24);

    hostEditor_.setBounds(36, 207, 196, 26);
    portEditor_.setBounds(240, 207, 76, 26);
    nameEditor_.setBounds(324, 207, 206, 26);
    pskEditor_.setBounds(538, 207, 182, 26);
    applyButton_.setBounds(728, 207, 96, 26);
    discoveredBox_.setBounds(36, 253, 788, 26);

    // Card 3: Codec row + sliders + toggles
    codecBox_.setBounds(36, 341, 172, 26);
    bufferBox_.setBounds(214, 341, 106, 26);
    jitterBox_.setBounds(326, 341, 98, 26);
    channelsBox_.setBounds(430, 341, 134, 26);
    testSignalBox_.setBounds(570, 341, 254, 26);

    bitrateSlider_.setBounds(140, 372, 282, 24);
    flacLevelSlider_.setBounds(534, 372, 290, 24);

    gainSlider_.setBounds(76, 408, 254, 24);
    muteButton_.setBounds(342, 408, 74, 24);
    fecButton_.setBounds(420, 408, 96, 24);
    asrcButton_.setBounds(520, 408, 74, 24);
    dscpButton_.setBounds(598, 408, 96, 24);
    discoveryButton_.setBounds(698, 408, 126, 24);
}
`;

  const obsPluginC = "/*\n * obs-lanbridge.c — Standalone native OBS Studio low-latency LAN audio input source.\n * Protocol v3 (28-byte header): supports Stream Name (FNV-1a ID) filtering,\n * exact PacketCipher PSK decryption & tag verification, PCM24, PCM16, optional\n * Opus low-delay + PLC, multicast & unicast UDP, and live host/port/filter updates.\n */\n#include <obs-module.h>\n#include <util/platform.h>\n#include <stdint.h>\n#include <stdbool.h>\n#include <stddef.h>\n#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\n\n#if defined(LANBRIDGE_HAS_OPUS)\n  #include <opus.h>\n#endif\n\n#ifdef _WIN32\n  #ifndef WIN32_LEAN_AND_MEAN\n    #define WIN32_LEAN_AND_MEAN\n  #endif\n  #include <winsock2.h>\n  #include <ws2tcpip.h>\n  #include <iphlpapi.h>\n  #include <windows.h>\n  #ifdef _MSC_VER\n    #pragma comment(lib, \"iphlpapi.lib\")\n  #endif\n  typedef int lanb_socklen_t;\n  typedef int lanb_ssize_t;\n  typedef SOCKET lanb_socket_t;\n  #define LANB_INVALID_SOCK INVALID_SOCKET\n  #define lanb_close_sock closesocket\n#else\n  #include <sys/socket.h>\n  #include <sys/time.h>\n  #include <netinet/in.h>\n  #include <arpa/inet.h>\n  #include <ifaddrs.h>\n  #include <pthread.h>\n  #include <unistd.h>\n  typedef socklen_t lanb_socklen_t;\n  typedef ssize_t lanb_ssize_t;\n  typedef int lanb_socket_t;\n  #define LANB_INVALID_SOCK (-1)\n  #define lanb_close_sock close\n#endif\n\nOBS_DECLARE_MODULE()\nOBS_MODULE_USE_DEFAULT_LOCALE(\"obs-lanbridge\", \"en-US\")\n\nconst char *obs_module_description(void) {\n    return \"BravoUA LanBridge low-latency LAN audio receiver (PCM24 / PCM16 / Opus / ADPCM / mu-law, Stream Name filter, PSK).\";\n}\n\n#define LANB_MAGIC          0x424E414Cu\n#define LANB_VERSION        3\n#define LANB_FLAG_ENCRYPTED 0x10\n#define LANB_TAG_BYTES      16\n#define LANB_MAX_PAYLOAD    1460\n\n#pragma pack(push, 1)\ntypedef struct lanb_header {\n    uint32_t magic;\n    uint8_t  version;\n    uint8_t  codec;\n    uint8_t  channels;\n    uint8_t  flags;\n    uint32_t stream_id;\n    uint32_t sequence;\n    uint32_t timestamp;\n    uint32_t sample_rate;\n    uint16_t num_frames;\n    uint16_t payload_bytes;\n} lanb_header_t;\n#pragma pack(pop)\n\nstruct lanbridge_source {\n    obs_source_t *source;\n#ifdef _WIN32\n    HANDLE thread;\n    bool wsa_started;\n#else\n    pthread_t thread;\n#endif\n    bool thread_started;\n    volatile bool active;\n    volatile uint32_t expected_stream_id;\n    volatile bool enc_enabled;\n    volatile uint64_t key0;\n    volatile uint64_t key1;\n    lanb_socket_t sock;\n    uint16_t port;\n    uint32_t last_seq;\n    bool has_last_seq;\n    char multicast_ip[64];\n    char stream_name[64];\n    char psk[128];\n#if defined(LANBRIDGE_HAS_OPUS)\n    OpusDecoder *opus_dec;\n    uint32_t opus_rate;\n    uint8_t opus_ch;\n#endif\n};\n\nstatic void lanb_copy_trimmed(char *dst, size_t dst_size, const char *src) {\n    if (!dst || dst_size == 0) return;\n    dst[0] = '\\0';\n    if (!src) return;\n    while (*src == ' ' || *src == '\\t' || *src == '\\r' || *src == '\\n') ++src;\n    size_t len = strlen(src);\n    while (len > 0 && (src[len - 1] == ' ' || src[len - 1] == '\\t'\n                       || src[len - 1] == '\\r' || src[len - 1] == '\\n')) {\n        --len;\n    }\n    if (len >= dst_size) len = dst_size - 1;\n    memcpy(dst, src, len);\n    dst[len] = '\\0';\n}\n\n/* Case-insensitive FNV-1a 32-bit hash matching lanbridge::hashStreamName.\n * Returns 0 for empty string or \"*\" (wildcard: accept any stream). */\nstatic uint32_t lanb_hash_stream_name(const char *name) {\n    if (!name) return 0;\n    while (*name == ' ' || *name == '\\t') ++name;\n    if (*name == '\\0' || (name[0] == '*' && (name[1] == '\\0' || name[1] == ' ')))\n        return 0;\n\n    uint32_t hash = 2166136261u;\n    for (const unsigned char *p = (const unsigned char *)name; *p != 0; ++p) {\n        unsigned char c = *p;\n        if (c >= 'A' && c <= 'Z') c = (unsigned char)(c + 32);\n        hash ^= (uint32_t)c;\n        hash *= 16777619u;\n    }\n    return hash == 0 ? 1u : hash;\n}\n\nstatic bool lanb_is_multicast_ip(const char *ip) {\n    if (!ip) return false;\n    int first = atoi(ip);\n    return first >= 224 && first <= 239;\n}\n\n/* Exact match of lanbridge::PacketCipher (splitmix64 stream + 16-byte tag) */\nstatic uint64_t lanb_splitmix64(uint64_t *x) {\n    uint64_t z = (*x += 0x9e3779b97f4a7c15ULL);\n    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;\n    z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;\n    return z ^ (z >> 31);\n}\n\nstatic void lanb_derive_keys(const char *psk, uint64_t *k0, uint64_t *k1, bool *enabled) {\n    uint64_t h1 = 0x9e3779b97f4a7c15ULL;\n    uint64_t h2 = 0xbf58476d1ce4e5b9ULL;\n    if (psk && psk[0] != '\\0') {\n        for (const unsigned char *p = (const unsigned char *)psk; *p != 0; ++p) {\n            h1 = (h1 ^ (uint64_t)(*p)) * 0x94d049bb133111ebULL;\n            h2 = (h2 ^ (uint64_t)(*p + 0x37)) * 0xd6e8feb86659fd93ULL;\n        }\n        *enabled = true;\n    } else {\n        *enabled = false;\n    }\n    *k0 = h1;\n    *k1 = h2;\n}\n\nstatic void lanb_xor_stream(uint8_t *data, size_t len, uint32_t seq, uint64_t k0) {\n    uint64_t state = k0 ^ ((uint64_t)seq * 0x9e3779b97f4a7c15ULL);\n    for (size_t i = 0; i < len; ) {\n        uint64_t ks = lanb_splitmix64(&state);\n        for (int b = 0; b < 8 && i < len; ++b, ++i) {\n            data[i] ^= (uint8_t)((ks >> (b * 8)) & 0xFF);\n        }\n    }\n}\n\nstatic uint64_t lanb_compute_tag(const uint8_t *data, size_t len, uint32_t seq, uint64_t seed) {\n    uint64_t acc = seed ^ (uint64_t)seq;\n    for (size_t i = 0; i < len; ++i) {\n        acc = (acc ^ (uint64_t)data[i]) * 0x100000001b3ULL;\n    }\n    return lanb_splitmix64(&acc);\n}\n\nstatic bool lanb_open_packet(uint8_t *payload, size_t sealed_len, uint32_t seq,\n                             uint64_t k0, uint64_t k1, size_t *out_len) {\n    if (sealed_len < LANB_TAG_BYTES) return false;\n    size_t body_len = sealed_len - LANB_TAG_BYTES;\n    uint64_t t0 = lanb_compute_tag(payload, body_len, seq, k0);\n    uint64_t t1 = lanb_compute_tag(payload, body_len, seq ^ 0xA5A5A5A5u, k1);\n    uint64_t rx0 = 0, rx1 = 0;\n    memcpy(&rx0, payload + body_len, 8);\n    memcpy(&rx1, payload + body_len + 8, 8);\n    if (((t0 ^ rx0) | (t1 ^ rx1)) != 0) return false;\n    lanb_xor_stream(payload, body_len, seq, k0);\n    *out_len = body_len;\n    return true;\n}\n\nstatic const int lanb_ima_index_table[16] = {\n    -1, -1, -1, -1, 2, 4, 6, 8,\n    -1, -1, -1, -1, 2, 4, 6, 8\n};\n\nstatic const int lanb_ima_step_table[89] = {\n    7, 8, 9, 10, 11, 12, 13, 14, 16, 17,\n    19, 21, 23, 25, 28, 31, 34, 37, 41, 45,\n    50, 55, 60, 66, 73, 80, 88, 97, 107, 118,\n    130, 143, 157, 173, 190, 209, 230, 253, 279, 307,\n    337, 371, 408, 449, 494, 544, 598, 658, 724, 796,\n    876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066,\n    2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358,\n    5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899,\n    15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767\n};\n\nstatic int16_t lanb_ima_decode_sample(uint8_t nibble, int32_t *predictor, int *step_idx) {\n    int step = lanb_ima_step_table[*step_idx];\n    int vpdiff = step >> 3;\n    if (nibble & 4) vpdiff += step;\n    if (nibble & 2) vpdiff += (step >> 1);\n    if (nibble & 1) vpdiff += (step >> 2);\n\n    if (nibble & 8) *predictor -= vpdiff;\n    else            *predictor += vpdiff;\n    if (*predictor > 32767) *predictor = 32767;\n    if (*predictor < -32768) *predictor = -32768;\n\n    *step_idx += lanb_ima_index_table[nibble & 0x0F];\n    if (*step_idx < 0) *step_idx = 0;\n    if (*step_idx > 88) *step_idx = 88;\n    return (int16_t)(*predictor);\n}\n\nstatic int16_t lanb_mulaw_to_linear(uint8_t uval) {\n    const int bias = 0x84;\n    uval = (uint8_t)(~uval);\n    int t = (((uval & 0x0F) << 3) + bias) << ((uval & 0x70) >> 4);\n    return (int16_t)((uval & 0x80) ? (bias - t) : (t - bias));\n}\n\nstatic void lanb_rx_loop(struct lanbridge_source *ctx) {\n    uint8_t buf[2048];\n    float pcm_interleaved[4 * 1024];\n    float pcm_planar[4 * 1024];\n    uint64_t last_log_ns = 0;\n    uint64_t ok_pkts = 0;\n\n    while (ctx->active) {\n        lanb_ssize_t n = recvfrom(ctx->sock, (char *)buf, (int)sizeof(buf), 0, NULL, NULL);\n        if (n < (lanb_ssize_t)sizeof(lanb_header_t))\n            continue;\n\n        uint64_t now_ns = os_gettime_ns();\n        bool can_log = (now_ns - last_log_ns) > 2000000000ULL;\n\n        lanb_header_t hdr;\n        memcpy(&hdr, buf, sizeof(hdr));\n        if (hdr.magic != LANB_MAGIC) continue;\n\n        if (hdr.version != LANB_VERSION) {\n            if (can_log) {\n                blog(LOG_WARNING, \"[obs-lanbridge] DROP: protocol version %u (expected %u). Update Reaper plugin!\",\n                     (unsigned)hdr.version, (unsigned)LANB_VERSION);\n                last_log_ns = now_ns;\n            }\n            continue;\n        }\n        if (hdr.channels == 0 || hdr.channels > 4 || hdr.payload_bytes > LANB_MAX_PAYLOAD)\n            continue;\n\n        uint32_t expected_id = ctx->expected_stream_id;\n        if (expected_id != 0 && hdr.stream_id != expected_id) {\n            if (can_log) {\n                blog(LOG_INFO, \"[obs-lanbridge] IGNORE: stream_id #%08X != filter #%08X (\\\"%s\\\")\",\n                     (unsigned)hdr.stream_id, (unsigned)expected_id, ctx->stream_name);\n                last_log_ns = now_ns;\n            }\n            continue;\n        }\n\n        size_t payload_len = hdr.payload_bytes;\n        if ((size_t)n < sizeof(lanb_header_t) + payload_len)\n            continue;\n\n        uint8_t *payload = buf + sizeof(lanb_header_t);\n        bool pkt_encrypted = (hdr.flags & LANB_FLAG_ENCRYPTED) != 0;\n        bool local_enc = ctx->enc_enabled;\n        if (pkt_encrypted != local_enc) {\n            if (can_log) {\n                blog(LOG_WARNING, \"[obs-lanbridge] DROP: PSK mismatch (TX enc=%s, OBS enc=%s)\",\n                     pkt_encrypted ? \"ON\" : \"OFF\", local_enc ? \"ON\" : \"OFF\");\n                last_log_ns = now_ns;\n            }\n            continue;\n        }\n\n        if (pkt_encrypted) {\n            size_t plain_len = 0;\n            if (!lanb_open_packet(payload, payload_len, hdr.sequence,\n                                  ctx->key0, ctx->key1, &plain_len)) {\n                if (can_log) {\n                    blog(LOG_WARNING, \"[obs-lanbridge] DROP: PSK key does not match TX key\");\n                    last_log_ns = now_ns;\n                }\n                continue;\n            }\n            payload_len = plain_len;\n        }\n\n        uint32_t frames = hdr.num_frames;\n        if (frames == 0 || frames > 1024) continue;\n\n        /* Suppress duplicate / stale packets (e.g. multi-NIC multicast delivery),\n         * but resync cleanly when a sender restarts from sequence 0..3. */\n        if (ctx->has_last_seq) {\n            int32_t seq_diff = (int32_t)(hdr.sequence - ctx->last_seq);\n            bool tx_restart = (hdr.sequence < 4 && ctx->last_seq > 16);\n            if (seq_diff <= 0 && seq_diff > -64 && !tx_restart)\n                continue;\n        }\n\n#if defined(LANBRIDGE_HAS_OPUS)\n        if (hdr.codec == 3 && ctx->has_last_seq && hdr.sequence > ctx->last_seq + 1\n            && ctx->opus_dec && ctx->opus_rate == hdr.sample_rate && ctx->opus_ch == hdr.channels) {\n            int plc = opus_decode_float(ctx->opus_dec, NULL, 0, pcm_interleaved, (int)frames, 1);\n            if (plc > 0) {\n                for (int f = 0; f < plc; f++) {\n                    for (uint8_t ch = 0; ch < hdr.channels; ch++) {\n                        pcm_planar[ch * plc + f] = pcm_interleaved[f * hdr.channels + ch];\n                    }\n                }\n                struct obs_source_audio plc_out = {0};\n                for (uint8_t ch = 0; ch < hdr.channels; ch++)\n                    plc_out.data[ch] = (const uint8_t *)(pcm_planar + ch * plc);\n                plc_out.frames = (uint32_t)plc;\n                plc_out.samples_per_sec = hdr.sample_rate;\n                plc_out.speakers = (hdr.channels == 1) ? SPEAKERS_MONO\n                                 : (hdr.channels == 4 ? SPEAKERS_4POINT0 : SPEAKERS_STEREO);\n                plc_out.format = AUDIO_FORMAT_FLOAT_PLANAR;\n                plc_out.timestamp = os_gettime_ns();\n                obs_source_output_audio(ctx->source, &plc_out);\n            }\n        }\n#endif\n\n        if (hdr.codec == 0 || hdr.codec == 2) {\n            /* PCM 24-bit Lossless (codec 2 matches AudioCodec FLAC PCM24 fallback) */\n            size_t need = (size_t)frames * hdr.channels * 3;\n            if (payload_len < need) {\n                if (can_log) {\n                    blog(LOG_WARNING, \"[obs-lanbridge] DROP: codec=%u payload %zu < need %zu (FLAC stream? switch TX to PCM 24-bit or Opus)\",\n                         (unsigned)hdr.codec, payload_len, need);\n                    last_log_ns = now_ns;\n                }\n                continue;\n            }\n            for (uint32_t f = 0; f < frames; f++) {\n                for (uint8_t ch = 0; ch < hdr.channels; ch++) {\n                    size_t off = ((size_t)f * hdr.channels + ch) * 3;\n                    int32_t v = (int32_t)payload[off]\n                              | ((int32_t)payload[off + 1] << 8)\n                              | ((int32_t)payload[off + 2] << 16);\n                    if (v & 0x800000) v |= ~0xFFFFFF;\n                    pcm_planar[ch * frames + f] = (float)v / 8388608.0f;\n                }\n            }\n        } else if (hdr.codec == 1) {\n            /* PCM 16-bit Lossless */\n            size_t need = (size_t)frames * hdr.channels * 2;\n            if (payload_len < need) continue;\n            for (uint32_t f = 0; f < frames; f++) {\n                for (uint8_t ch = 0; ch < hdr.channels; ch++) {\n                    size_t off = ((size_t)f * hdr.channels + ch) * 2;\n                    int16_t s = (int16_t)((uint16_t)payload[off] | ((uint16_t)payload[off + 1] << 8));\n                    pcm_planar[ch * frames + f] = (float)s / 32768.0f;\n                }\n            }\n        } else if (hdr.codec == 4) {\n            /* IMA-ADPCM 4:1 (packet-independent state header + 4-bit nibbles) */\n            size_t hdr_bytes = (size_t)hdr.channels * 4;\n            if (payload_len < hdr_bytes) continue;\n            int32_t pred[4] = {0, 0, 0, 0};\n            int step_idx[4] = {0, 0, 0, 0};\n            for (uint8_t ch = 0; ch < hdr.channels; ch++) {\n                int16_t s0 = (int16_t)((uint16_t)payload[ch * 4] | ((uint16_t)payload[ch * 4 + 1] << 8));\n                pred[ch] = (int32_t)s0;\n                int si = (int)payload[ch * 4 + 2];\n                if (si < 0) si = 0;\n                if (si > 88) si = 88;\n                step_idx[ch] = si;\n                pcm_planar[ch * frames] = (float)s0 / 32768.0f;\n            }\n            size_t avail_nibbles = (payload_len - hdr_bytes) * 2;\n            uint32_t max_extra = (uint32_t)(avail_nibbles / hdr.channels);\n            if (max_extra < frames - 1) continue;\n            size_t s_idx = 0;\n            for (uint32_t f = 1; f < frames; f++) {\n                for (uint8_t ch = 0; ch < hdr.channels; ch++) {\n                    uint8_t packed = payload[hdr_bytes + (s_idx >> 1)];\n                    uint8_t nib = ((s_idx & 1) == 0) ? (packed & 0x0F) : ((packed >> 4) & 0x0F);\n                    int16_t s = lanb_ima_decode_sample(nib, &pred[ch], &step_idx[ch]);\n                    pcm_planar[ch * frames + f] = (float)s / 32768.0f;\n                    ++s_idx;\n                }\n            }\n        } else if (hdr.codec == 5) {\n            /* G.711 mu-law 8-bit */\n            size_t need = (size_t)frames * hdr.channels;\n            if (payload_len < need) continue;\n            for (uint32_t f = 0; f < frames; f++) {\n                for (uint8_t ch = 0; ch < hdr.channels; ch++) {\n                    size_t off = (size_t)f * hdr.channels + ch;\n                    pcm_planar[ch * frames + f] = (float)lanb_mulaw_to_linear(payload[off]) / 32768.0f;\n                }\n            }\n#if defined(LANBRIDGE_HAS_OPUS)\n        } else if (hdr.codec == 3) {\n            /* Opus Low-Delay */\n            if (!ctx->opus_dec || ctx->opus_rate != hdr.sample_rate || ctx->opus_ch != hdr.channels) {\n                if (ctx->opus_dec) opus_decoder_destroy(ctx->opus_dec);\n                int err = OPUS_OK;\n                ctx->opus_dec = opus_decoder_create((opus_int32)hdr.sample_rate, hdr.channels, &err);\n                ctx->opus_rate = hdr.sample_rate;\n                ctx->opus_ch = hdr.channels;\n            }\n            if (!ctx->opus_dec) continue;\n            int decoded = opus_decode_float(ctx->opus_dec, payload, (opus_int32)payload_len,\n                                            pcm_interleaved, (int)frames, 0);\n            if (decoded <= 0) continue;\n            frames = (uint32_t)decoded;\n            for (uint32_t f = 0; f < frames; f++) {\n                for (uint8_t ch = 0; ch < hdr.channels; ch++) {\n                    pcm_planar[ch * frames + f] = pcm_interleaved[f * hdr.channels + ch];\n                }\n            }\n#endif\n        } else {\n            continue;\n        }\n\n        ctx->last_seq = hdr.sequence;\n        ctx->has_last_seq = true;\n\n        struct obs_source_audio out = {0};\n        for (uint8_t ch = 0; ch < hdr.channels; ch++) {\n            out.data[ch] = (const uint8_t *)(pcm_planar + ch * frames);\n        }\n        out.frames = frames;\n        out.samples_per_sec = hdr.sample_rate;\n        out.speakers = (hdr.channels == 1) ? SPEAKERS_MONO\n                     : (hdr.channels == 4 ? SPEAKERS_4POINT0 : SPEAKERS_STEREO);\n        out.format = AUDIO_FORMAT_FLOAT_PLANAR;\n        out.timestamp = os_gettime_ns();\n\n        obs_source_output_audio(ctx->source, &out);\n        ++ok_pkts;\n        if (ok_pkts == 1) {\n            blog(LOG_INFO, \"[obs-lanbridge] RX OK: first packet! codec=%u sr=%u ch=%u frames=%u id=#%08X\",\n                 (unsigned)hdr.codec, (unsigned)hdr.sample_rate, (unsigned)hdr.channels,\n                 (unsigned)frames, (unsigned)hdr.stream_id);\n        }\n    }\n}\n\n#ifdef _WIN32\nstatic DWORD WINAPI lanbridge_rx_thread(LPVOID data) {\n    lanb_rx_loop((struct lanbridge_source *)data);\n    return 0;\n}\n#else\nstatic void *lanbridge_rx_thread(void *data) {\n    lanb_rx_loop((struct lanbridge_source *)data);\n    return NULL;\n}\n#endif\n\nstatic void lanb_stop_worker(struct lanbridge_source *ctx) {\n    ctx->active = false;\n    if (ctx->sock != LANB_INVALID_SOCK) {\n        lanb_close_sock(ctx->sock);\n        ctx->sock = LANB_INVALID_SOCK;\n    }\n    if (ctx->thread_started) {\n#ifdef _WIN32\n        WaitForSingleObject(ctx->thread, 1500);\n        CloseHandle(ctx->thread);\n        ctx->thread = NULL;\n#else\n        pthread_join(ctx->thread, NULL);\n#endif\n        ctx->thread_started = false;\n    }\n}\n\nstatic void lanb_start_worker(struct lanbridge_source *ctx) {\n    lanb_stop_worker(ctx);\n    ctx->has_last_seq = false;\n\n    ctx->sock = socket(AF_INET, SOCK_DGRAM, 0);\n    if (ctx->sock == LANB_INVALID_SOCK) {\n        blog(LOG_ERROR, \"[obs-lanbridge] Failed to create UDP socket\");\n        return;\n    }\n\n    int reuse = 1;\n    setsockopt(ctx->sock, SOL_SOCKET, SO_REUSEADDR, (const char *)&reuse, sizeof(reuse));\n\n    int rcvbuf = 262144;\n    setsockopt(ctx->sock, SOL_SOCKET, SO_RCVBUF, (const char *)&rcvbuf, sizeof(rcvbuf));\n\n#ifdef _WIN32\n    DWORD timeout_ms = 200;\n    setsockopt(ctx->sock, SOL_SOCKET, SO_RCVTIMEO, (const char *)&timeout_ms, sizeof(timeout_ms));\n#else\n    struct timeval tv;\n    tv.tv_sec = 0;\n    tv.tv_usec = 200000;\n    setsockopt(ctx->sock, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));\n#endif\n\n    struct sockaddr_in addr;\n    memset(&addr, 0, sizeof(addr));\n    addr.sin_family = AF_INET;\n    addr.sin_addr.s_addr = htonl(INADDR_ANY);\n    addr.sin_port = htons(ctx->port);\n    if (bind(ctx->sock, (struct sockaddr *)&addr, (lanb_socklen_t)sizeof(addr)) != 0) {\n        blog(LOG_ERROR, \"[obs-lanbridge] Failed to bind UDP port %u\", (unsigned)ctx->port);\n        lanb_close_sock(ctx->sock);\n        ctx->sock = LANB_INVALID_SOCK;\n        return;\n    }\n\n    if (lanb_is_multicast_ip(ctx->multicast_ip)) {\n        struct in_addr maddr;\n        if (inet_pton(AF_INET, ctx->multicast_ip, &maddr) == 1) {\n            int joined = 0;\n            struct ip_mreq mreq;\n            memset(&mreq, 0, sizeof(mreq));\n            mreq.imr_multiaddr = maddr;\n            mreq.imr_interface.s_addr = htonl(INADDR_ANY);\n            if (setsockopt(ctx->sock, IPPROTO_IP, IP_ADD_MEMBERSHIP, (const char *)&mreq, sizeof(mreq)) == 0) {\n                ++joined;\n            }\n\n#ifdef _WIN32\n            ULONG buf_len = 16384;\n            PIP_ADAPTER_ADDRESSES addrs = (PIP_ADAPTER_ADDRESSES)malloc(buf_len);\n            if (addrs) {\n                ULONG ret = GetAdaptersAddresses(\n                    AF_INET,\n                    GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER,\n                    NULL, addrs, &buf_len);\n                if (ret == ERROR_BUFFER_OVERFLOW) {\n                    free(addrs);\n                    addrs = (PIP_ADAPTER_ADDRESSES)malloc(buf_len);\n                    if (addrs) {\n                        ret = GetAdaptersAddresses(\n                            AF_INET,\n                            GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER,\n                            NULL, addrs, &buf_len);\n                    }\n                }\n                if (ret == NO_ERROR && addrs) {\n                    for (PIP_ADAPTER_ADDRESSES aa = addrs; aa != NULL; aa = aa->Next) {\n                        if (aa->OperStatus != IfOperStatusUp) continue;\n                        for (PIP_ADAPTER_UNICAST_ADDRESS ua = aa->FirstUnicastAddress; ua != NULL; ua = ua->Next) {\n                            if (!ua->Address.lpSockaddr || ua->Address.lpSockaddr->sa_family != AF_INET) continue;\n                            struct sockaddr_in *sin = (struct sockaddr_in *)ua->Address.lpSockaddr;\n                            uint32_t hip = ntohl(sin->sin_addr.s_addr);\n                            unsigned o0 = (hip >> 24) & 0xFFu;\n                            unsigned o1 = (hip >> 16) & 0xFFu;\n                            if (o0 == 0 || o0 == 127 || o0 >= 224) continue;\n                            if (o0 == 169 && o1 == 254) continue; /* skip APIPA/link-local */\n                            memset(&mreq, 0, sizeof(mreq));\n                            mreq.imr_multiaddr = maddr;\n                            mreq.imr_interface = sin->sin_addr;\n                            if (setsockopt(ctx->sock, IPPROTO_IP, IP_ADD_MEMBERSHIP, (const char *)&mreq, sizeof(mreq)) == 0) {\n                                ++joined;\n                            }\n                        }\n                    }\n                }\n                free(addrs);\n            }\n#else\n            struct ifaddrs *ifap = NULL;\n            if (getifaddrs(&ifap) == 0 && ifap) {\n                for (struct ifaddrs *ifa = ifap; ifa != NULL; ifa = ifa->ifa_next) {\n                    if (!ifa->ifa_addr || ifa->ifa_addr->sa_family != AF_INET) continue;\n                    struct sockaddr_in *sin = (struct sockaddr_in *)ifa->ifa_addr;\n                    uint32_t hip = ntohl(sin->sin_addr.s_addr);\n                    unsigned o0 = (hip >> 24) & 0xFFu;\n                    unsigned o1 = (hip >> 16) & 0xFFu;\n                    if (o0 == 0 || o0 == 127 || o0 >= 224) continue;\n                    if (o0 == 169 && o1 == 254) continue; /* skip link-local */\n                    memset(&mreq, 0, sizeof(mreq));\n                    mreq.imr_multiaddr = maddr;\n                    mreq.imr_interface = sin->sin_addr;\n                    if (setsockopt(ctx->sock, IPPROTO_IP, IP_ADD_MEMBERSHIP, (const char *)&mreq, sizeof(mreq)) == 0) {\n                        ++joined;\n                    }\n                }\n                freeifaddrs(ifap);\n            }\n#endif\n\n            if (joined == 0) {\n                blog(LOG_WARNING, \"[obs-lanbridge] IP_ADD_MEMBERSHIP failed for %s\", ctx->multicast_ip);\n            } else {\n                blog(LOG_INFO, \"[obs-lanbridge] Joined multicast %s (%d join(s))\", ctx->multicast_ip, joined);\n            }\n        }\n    }\n\n    ctx->active = true;\n#ifdef _WIN32\n    ctx->thread = CreateThread(NULL, 0, lanbridge_rx_thread, ctx, 0, NULL);\n    ctx->thread_started = (ctx->thread != NULL);\n#else\n    ctx->thread_started = (pthread_create(&ctx->thread, NULL, lanbridge_rx_thread, ctx) == 0);\n#endif\n    blog(LOG_INFO, \"[obs-lanbridge] Listening on %s:%u (stream=\\\"%s\\\" id=#%08X enc=%s)\",\n         ctx->multicast_ip, (unsigned)ctx->port,\n         ctx->stream_name[0] ? ctx->stream_name : \"*\",\n         (unsigned)ctx->expected_stream_id,\n         ctx->enc_enabled ? \"ON\" : \"OFF\");\n}\n\nstatic const char *lanb_get_name(void *unused) {\n    UNUSED_PARAMETER(unused);\n    return \"BravoUA: LanBridge Audio Input\";\n}\n\nstatic obs_properties_t *lanb_properties(void *unused) {\n    UNUSED_PARAMETER(unused);\n    obs_properties_t *props = obs_properties_create();\n    obs_properties_add_text(props, \"host\", \"Multicast / Sender IP\", OBS_TEXT_DEFAULT);\n    obs_properties_add_int(props, \"port\", \"UDP Port\", 1024, 65535, 1);\n    obs_properties_add_text(props, \"stream_name\", \"Stream Name Filter (empty or * = any)\", OBS_TEXT_DEFAULT);\n    obs_properties_add_text(props, \"psk\", \"Encryption Key / PSK (optional, any length)\", OBS_TEXT_PASSWORD);\n    return props;\n}\n\nstatic void lanb_defaults(obs_data_t *settings) {\n    obs_data_set_default_string(settings, \"host\", \"239.255.10.10\");\n    obs_data_set_default_int(settings, \"port\", 49160);\n    obs_data_set_default_string(settings, \"stream_name\", \"\");\n    obs_data_set_default_string(settings, \"psk\", \"\");\n}\n\nstatic void lanb_apply_filter_and_key(struct lanbridge_source *ctx, obs_data_t *settings) {\n    lanb_copy_trimmed(ctx->stream_name, sizeof(ctx->stream_name),\n                      obs_data_get_string(settings, \"stream_name\"));\n    ctx->expected_stream_id = lanb_hash_stream_name(ctx->stream_name);\n\n    lanb_copy_trimmed(ctx->psk, sizeof(ctx->psk), obs_data_get_string(settings, \"psk\"));\n    uint64_t k0 = 0, k1 = 0;\n    bool enc = false;\n    lanb_derive_keys(ctx->psk, &k0, &k1, &enc);\n    ctx->key0 = k0;\n    ctx->key1 = k1;\n    ctx->enc_enabled = enc;\n}\n\nstatic void lanb_update(void *data, obs_data_t *settings) {\n    struct lanbridge_source *ctx = data;\n    char new_host[64];\n    lanb_copy_trimmed(new_host, sizeof(new_host), obs_data_get_string(settings, \"host\"));\n    if (new_host[0] == '\\0') strcpy(new_host, \"239.255.10.10\");\n    uint16_t new_port = (uint16_t)obs_data_get_int(settings, \"port\");\n    if (new_port < 1024) new_port = 49160;\n\n    bool net_changed = (strcmp(new_host, ctx->multicast_ip) != 0) || (new_port != ctx->port);\n    lanb_apply_filter_and_key(ctx, settings);\n\n    if (net_changed) {\n        strcpy(ctx->multicast_ip, new_host);\n        ctx->port = new_port;\n        lanb_start_worker(ctx);\n    } else {\n        blog(LOG_INFO, \"[obs-lanbridge] Updated filter=\\\"%s\\\" (#%08X) enc=%s\",\n             ctx->stream_name[0] ? ctx->stream_name : \"*\",\n             (unsigned)ctx->expected_stream_id,\n             ctx->enc_enabled ? \"ON\" : \"OFF\");\n    }\n}\n\nstatic void *lanb_create(obs_data_t *settings, obs_source_t *source) {\n    struct lanbridge_source *ctx = bzalloc(sizeof(*ctx));\n    ctx->source = source;\n    ctx->sock = LANB_INVALID_SOCK;\n#ifdef _WIN32\n    WSADATA wsa;\n    ctx->wsa_started = (WSAStartup(MAKEWORD(2, 2), &wsa) == 0);\n#endif\n    lanb_copy_trimmed(ctx->multicast_ip, sizeof(ctx->multicast_ip),\n                      obs_data_get_string(settings, \"host\"));\n    if (ctx->multicast_ip[0] == '\\0') strcpy(ctx->multicast_ip, \"239.255.10.10\");\n    long long p = obs_data_get_int(settings, \"port\");\n    ctx->port = (uint16_t)((p >= 1024 && p <= 65535) ? p : 49160);\n\n    lanb_apply_filter_and_key(ctx, settings);\n    lanb_start_worker(ctx);\n    return ctx;\n}\n\nstatic void lanb_destroy(void *data) {\n    struct lanbridge_source *ctx = data;\n    lanb_stop_worker(ctx);\n#if defined(LANBRIDGE_HAS_OPUS)\n    if (ctx->opus_dec) opus_decoder_destroy(ctx->opus_dec);\n#endif\n#ifdef _WIN32\n    if (ctx->wsa_started) WSACleanup();\n#endif\n    bfree(ctx);\n}\n\nstatic struct obs_source_info lanbridge_source_info = {\n    .id = \"lanbridge_audio_input\",\n    .type = OBS_SOURCE_TYPE_INPUT,\n    .output_flags = OBS_SOURCE_AUDIO,\n    .get_name = lanb_get_name,\n    .create = lanb_create,\n    .destroy = lanb_destroy,\n    .update = lanb_update,\n    .get_properties = lanb_properties,\n    .get_defaults = lanb_defaults,\n};\n\nbool obs_module_load(void) {\n    obs_register_source(&lanbridge_source_info);\n    return true;\n}\n";
  const obsCmakeLists = "cmake_minimum_required(VERSION 3.22)\nproject(obs-lanbridge VERSION 1.2.0 LANGUAGES C)\n\nset(CMAKE_C_STANDARD 11)\nset(CMAKE_POSITION_INDEPENDENT_CODE ON)\nset(CMAKE_OSX_ARCHITECTURES \"arm64;x86_64\" CACHE STRING \"macOS universal binary\")\n\noption(ENABLE_OPUS \"Enable Opus low-delay decoding and PLC\" ON)\nset(LIBOBS_INCLUDE_DIR \"\" CACHE PATH \"Path to obs-studio libobs headers directory\")\nset(LIBOBS_LIBRARY \"\" CACHE FILEPATH \"Path to obs.lib / libobs import library (Windows)\")\n\ninclude(FetchContent)\n\nif(ENABLE_OPUS)\n    set(OPUS_BUILD_TESTING OFF CACHE BOOL \"\" FORCE)\n    set(OPUS_BUILD_PROGRAMS OFF CACHE BOOL \"\" FORCE)\n    FetchContent_Declare(\n        opus\n        GIT_REPOSITORY https://github.com/xiph/opus.git\n        GIT_TAG v1.5.2\n        GIT_SHALLOW TRUE\n    )\n    FetchContent_MakeAvailable(opus)\nendif()\n\nadd_library(obs-lanbridge MODULE\n    src/obs-lanbridge.c\n)\n\nset_target_properties(obs-lanbridge PROPERTIES\n    PREFIX \"\"\n    OUTPUT_NAME \"obs-lanbridge\"\n)\n\nif(ENABLE_OPUS)\n    target_compile_definitions(obs-lanbridge PRIVATE LANBRIDGE_HAS_OPUS=1)\n    target_link_libraries(obs-lanbridge PRIVATE opus)\nendif()\n\nif(WIN32)\n    target_compile_definitions(obs-lanbridge PRIVATE\n        _CRT_SECURE_NO_WARNINGS\n        _WINSOCK_DEPRECATED_NO_WARNINGS\n    )\n    if(LIBOBS_INCLUDE_DIR AND LIBOBS_LIBRARY)\n        target_include_directories(obs-lanbridge PRIVATE \"${LIBOBS_INCLUDE_DIR}\")\n        target_link_libraries(obs-lanbridge PRIVATE \"${LIBOBS_LIBRARY}\" ws2_32 iphlpapi)\n    else()\n        find_package(libobs REQUIRED)\n        target_link_libraries(obs-lanbridge PRIVATE OBS::libobs ws2_32 iphlpapi)\n    endif()\nelseif(APPLE)\n    if(LIBOBS_INCLUDE_DIR)\n        target_include_directories(obs-lanbridge PRIVATE \"${LIBOBS_INCLUDE_DIR}\")\n    else()\n        find_package(libobs REQUIRED)\n        target_link_libraries(obs-lanbridge PRIVATE OBS::libobs)\n    endif()\n    set_target_properties(obs-lanbridge PROPERTIES\n        BUNDLE TRUE\n        BUNDLE_EXTENSION \"plugin\"\n    )\n    target_link_options(obs-lanbridge PRIVATE -Wl,-undefined,dynamic_lookup)\nelse()\n    find_package(PkgConfig QUIET)\n    if(PKG_CONFIG_FOUND)\n        pkg_check_modules(LIBOBS QUIET libobs)\n    endif()\n    if(LIBOBS_INCLUDE_DIR)\n        target_include_directories(obs-lanbridge PRIVATE \"${LIBOBS_INCLUDE_DIR}\")\n        if(LIBOBS_LIBRARY)\n            target_link_libraries(obs-lanbridge PRIVATE \"${LIBOBS_LIBRARY}\")\n        endif()\n    elseif(LIBOBS_FOUND)\n        target_include_directories(obs-lanbridge PRIVATE ${LIBOBS_INCLUDE_DIRS})\n        target_link_libraries(obs-lanbridge PRIVATE ${LIBOBS_LIBRARIES})\n    else()\n        find_package(libobs REQUIRED)\n        target_link_libraries(obs-lanbridge PRIVATE OBS::libobs)\n    endif()\n    target_link_libraries(obs-lanbridge PRIVATE pthread)\nendif()\n";
  const obsLocaleIni = "LanBridgeInput=\"BravoUA: LanBridge Audio Input\"\n";
  const obsInstallPs1 = "$ErrorActionPreference = \"Stop\"\n\n$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path\n$destRoot = Join-Path $env:ProgramData \"obs-studio\\plugins\\obs-lanbridge\"\n$destBin = Join-Path $destRoot \"bin\\64bit\"\n$destData = Join-Path $destRoot \"data\\locale\"\n\n$srcDll = Join-Path $scriptDir \"obs-lanbridge\\bin\\64bit\\obs-lanbridge.dll\"\nif (-not (Test-Path $srcDll)) {\n    $srcDll = Join-Path $scriptDir \"obs-lanbridge.dll\"\n}\nif (-not (Test-Path $srcDll)) {\n    throw \"obs-lanbridge.dll not found next to install-windows.ps1\"\n}\n\nNew-Item -ItemType Directory -Force -Path $destBin | Out-Null\nNew-Item -ItemType Directory -Force -Path $destData | Out-Null\nCopy-Item -Force $srcDll (Join-Path $destBin \"obs-lanbridge.dll\")\n\n$srcLocale = Join-Path $scriptDir \"obs-lanbridge\\data\\locale\\en-US.ini\"\nif (Test-Path $srcLocale) {\n    Copy-Item -Force $srcLocale (Join-Path $destData \"en-US.ini\")\n}\n\nWrite-Host \"Installed obs-lanbridge to: $destRoot\" -ForegroundColor Green\nWrite-Host \"Restart OBS Studio and add source: BravoUA: LanBridge Audio Input\" -ForegroundColor Cyan\n";
  const obsStandaloneReadme = "# obs-lanbridge (Standalone OBS Studio Plugin)\n\nОкремий нативний плагін входу аудіо для **OBS Studio** (Windows, Linux, macOS), який приймає потік напряму з плагіна **LanBridge** у Reaper без віртуальних кабелів (VB-CABLE / BlackHole).\n\n## Можливості\n- Протокол **LanBridge v3** (28-байтний заголовок)\n- Фільтрація за **Stream Name Filter** (кілька окремих потоків на одній IP/порту; пусто або `*` — приймати будь-який)\n- Точне **PSK-шифрування** (будь-якої довжини; TX і RX повинні мати однаковий ключ або обидва порожні)\n- Кодеки: **PCM 24-bit**, **PCM 16-bit**, **Opus Low-Delay** (із PLC при втраті пакетів)\n- Живе оновлення `Host`, `Port`, `Stream Name Filter` і `PSK` без перезапуску OBS\n\n## Встановлення (Windows)\n1. Завантажте артефакт **`obs-lanbridge-Windows-x64`** із GitHub Actions (`Build OBS Plugin`).\n2. Розпакуйте архів і запустіть у PowerShell (від імені адміністратора):\n   ```powershell\n   .\\install-windows.ps1\n   ```\n   Скрипт автоматично створить `C:\\ProgramData\\obs-studio\\plugins\\obs-lanbridge\\bin\\64bit\\` і скопіює `obs-lanbridge.dll`.\n3. Перезапустіть **OBS Studio** → **Sources** → **`+`** → **BravoUA: LanBridge Audio Input**.\n4. Вкажіть `Multicast / Sender IP` (`239.255.10.10`), `UDP Port` (`49160`), за потреби `Stream Name Filter` і `PSK`.\n\n## Встановлення (Linux)\n```bash\nmkdir -p ~/.config/obs-studio/plugins/obs-lanbridge/bin/64bit/\ncp obs-lanbridge/bin/64bit/obs-lanbridge.so ~/.config/obs-studio/plugins/obs-lanbridge/bin/64bit/\n```\n\n## Встановлення (macOS)\n```bash\nmkdir -p ~/Library/Application\\ Support/obs-studio/plugins/\ncp -R obs-lanbridge.plugin ~/Library/Application\\ Support/obs-studio/plugins/\n```\n";
  const obsWorkflowYml = "name: Build OBS Plugin (obs-lanbridge)\n\non:\n  push:\n    branches: [ main, master ]\n    paths:\n      - \"obs-lanbridge/**\"\n      - \".github/workflows/build-obs.yml\"\n  pull_request:\n    branches: [ main, master ]\n    paths:\n      - \"obs-lanbridge/**\"\n      - \".github/workflows/build-obs.yml\"\n  workflow_dispatch:\n\njobs:\n  build-windows:\n    name: Build obs-lanbridge (Windows x64)\n    runs-on: windows-2022\n    steps:\n      - name: Checkout repository\n        uses: actions/checkout@v4\n\n      - name: Setup MSVC developer tools (dumpbin, lib)\n        uses: ilammy/msvc-dev-cmd@v1\n        with:\n          arch: x64\n\n      - name: Prepare libobs headers and obs.lib from OBS Studio 30.2.3\n        shell: pwsh\n        run: |\n          $ErrorActionPreference = \"Stop\"\n          $obsVer = \"30.2.3\"\n          $sdk = Join-Path $PWD \"obs-sdk\"\n          New-Item -ItemType Directory -Force -Path \"$sdk\\bin\", \"$sdk\\src\" | Out-Null\n\n          Write-Host \"Downloading OBS Studio $obsVer Windows ZIP (for obs.dll)...\"\n          $winZip = Join-Path $sdk \"obs-win.zip\"\n          Invoke-WebRequest -Uri \"https://github.com/obsproject/obs-studio/releases/download/$obsVer/OBS-Studio-$obsVer-Windows.zip\" -OutFile $winZip\n          tar -xf $winZip -C \"$sdk\\bin\" \"bin/64bit/obs.dll\"\n          Copy-Item \"$sdk\\bin\\bin\\64bit\\obs.dll\" \"$sdk\\obs.dll\" -Force\n\n          Write-Host \"Downloading OBS Studio $obsVer source headers (libobs only)...\"\n          $srcTar = Join-Path $sdk \"obs-src.tar.gz\"\n          Invoke-WebRequest -Uri \"https://github.com/obsproject/obs-studio/archive/refs/tags/$obsVer.tar.gz\" -OutFile $srcTar\n          tar -xzf $srcTar -C \"$sdk\\src\" \"obs-studio-$obsVer/libobs\"\n\n          $includeDir = \"$sdk\\src\\obs-studio-$obsVer\\libobs\"\n          $obsConfig = @(\n            '#pragma once',\n            \"#define OBS_VERSION `\"$obsVer`\"\",\n            \"#define OBS_VERSION_CANONICAL `\"$obsVer`\"\",\n            '#define OBS_DATA_PATH \"../../data\"',\n            '#define OBS_PLUGIN_DESTINATION \"obs-plugins/64bit\"'\n          ) -join \"`r`n\"\n          Set-Content -Encoding ASCII -Path \"$includeDir\\obsconfig.h\" -Value $obsConfig\n\n          Write-Host \"Generating obs.lib import library from obs.dll...\"\n          $exports = dumpbin /nologo /exports \"$sdk\\obs.dll\"\n          $defLines = @(\"LIBRARY obs\", \"EXPORTS\")\n          foreach ($line in $exports) {\n            if ($line -match '^\\s+\\d+\\s+[0-9A-Fa-f]+\\s+[0-9A-Fa-f]+\\s+([A-Za-z_][A-Za-z0-9_]*)\\b') {\n              $defLines += \"  $($Matches[1])\"\n            }\n          }\n          if ($defLines.Count -lt 50) {\n            throw \"Failed to parse obs.dll exports (found $($defLines.Count - 2))\"\n          }\n          $defLines | Set-Content -Encoding ASCII \"$sdk\\obs.def\"\n          lib /nologo /def:\"$sdk\\obs.def\" /out:\"$sdk\\obs.lib\" /machine:X64\n          if (-not (Test-Path \"$sdk\\obs.lib\")) { throw \"obs.lib was not created\" }\n\n      - name: Configure and build obs-lanbridge (Windows)\n        shell: bash\n        run: |\n          SDK_DIR=\"$(pwd -W)/obs-sdk\"\n          cmake -S obs-lanbridge -B build-obs -G \"Visual Studio 17 2022\" -A x64 \\\n            -DCMAKE_BUILD_TYPE=Release \\\n            -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \\\n            -DENABLE_OPUS=ON \\\n            -DLIBOBS_INCLUDE_DIR=\"${SDK_DIR}/src/obs-studio-30.2.3/libobs\" \\\n            -DLIBOBS_LIBRARY=\"${SDK_DIR}/obs.lib\"\n          cmake --build build-obs --config Release --parallel\n\n      - name: Package Windows OBS plugin\n        shell: bash\n        run: |\n          mkdir -p dist-obs/obs-lanbridge/bin/64bit dist-obs/obs-lanbridge/data/locale\n          find build-obs -maxdepth 5 -type f -name \"obs-lanbridge.dll\" -exec cp {} dist-obs/obs-lanbridge/bin/64bit/ \\;\n          cp obs-lanbridge/data/obs-plugins/obs-lanbridge/locale/en-US.ini dist-obs/obs-lanbridge/data/locale/\n          cp obs-lanbridge/install-windows.ps1 dist-obs/\n          cp obs-lanbridge/README.md dist-obs/\n          test -f dist-obs/obs-lanbridge/bin/64bit/obs-lanbridge.dll\n          ls -laR dist-obs/\n\n      - name: Upload Windows OBS plugin artifact\n        uses: actions/upload-artifact@v4\n        with:\n          name: obs-lanbridge-Windows-x64\n          path: dist-obs/\n          retention-days: 30\n\n  build-linux:\n    name: Build obs-lanbridge (Linux x64)\n    runs-on: ubuntu-24.04\n    steps:\n      - name: Checkout repository\n        uses: actions/checkout@v4\n\n      - name: Install libobs-dev\n        run: |\n          sudo apt-get update\n          sudo apt-get install -y ninja-build pkg-config libobs-dev\n\n      - name: Configure and build obs-lanbridge (Linux)\n        run: |\n          cmake -S obs-lanbridge -B build-obs -G \"Ninja\" \\\n            -DCMAKE_BUILD_TYPE=Release \\\n            -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \\\n            -DENABLE_OPUS=ON\n          cmake --build build-obs --config Release --parallel\n\n      - name: Package Linux OBS plugin\n        run: |\n          mkdir -p dist-obs/obs-lanbridge/bin/64bit dist-obs/obs-lanbridge/data/locale\n          find build-obs -maxdepth 5 -type f -name \"obs-lanbridge.so\" -exec cp {} dist-obs/obs-lanbridge/bin/64bit/ \\;\n          cp obs-lanbridge/data/obs-plugins/obs-lanbridge/locale/en-US.ini dist-obs/obs-lanbridge/data/locale/\n          cp obs-lanbridge/README.md dist-obs/\n          test -f dist-obs/obs-lanbridge/bin/64bit/obs-lanbridge.so\n          ls -laR dist-obs/\n\n      - name: Upload Linux OBS plugin artifact\n        uses: actions/upload-artifact@v4\n        with:\n          name: obs-lanbridge-Linux-x64\n          path: dist-obs/\n          retention-days: 30\n\n  build-macos:\n    name: Build obs-lanbridge (macOS Universal)\n    runs-on: macos-latest\n    steps:\n      - name: Checkout repository\n        uses: actions/checkout@v4\n\n      - name: Download OBS Studio 30.2.3 libobs headers\n        run: |\n          mkdir -p obs-sdk/src\n          curl -sSL \"https://github.com/obsproject/obs-studio/archive/refs/tags/30.2.3.tar.gz\" -o obs-sdk/obs-src.tar.gz\n          tar -xzf obs-sdk/obs-src.tar.gz -C obs-sdk/src \"obs-studio-30.2.3/libobs\"\n          cat > obs-sdk/src/obs-studio-30.2.3/libobs/obsconfig.h <<'EOF'\n          #pragma once\n          #define OBS_VERSION \"30.2.3\"\n          #define OBS_VERSION_CANONICAL \"30.2.3\"\n          #define OBS_DATA_PATH \"../../data\"\n          #define OBS_PLUGIN_DESTINATION \"obs-plugins\"\n          EOF\n\n      - name: Configure and build obs-lanbridge (macOS)\n        run: |\n          cmake -S obs-lanbridge -B build-obs -G \"Xcode\" \\\n            -DCMAKE_BUILD_TYPE=Release \\\n            -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \\\n            -DCMAKE_OSX_ARCHITECTURES=\"arm64;x86_64\" \\\n            -DENABLE_OPUS=ON \\\n            -DLIBOBS_INCLUDE_DIR=\"$(pwd)/obs-sdk/src/obs-studio-30.2.3/libobs\"\n          cmake --build build-obs --config Release --parallel\n\n      - name: Package macOS OBS plugin\n        run: |\n          mkdir -p dist-obs\n          find build-obs -maxdepth 5 -name \"obs-lanbridge.plugin\" -exec cp -R {} dist-obs/ \\;\n          cp obs-lanbridge/README.md dist-obs/\n          ls -la dist-obs/\n\n      - name: Upload macOS OBS plugin artifact\n        uses: actions/upload-artifact@v4\n        with:\n          name: obs-lanbridge-macOS-Universal\n          path: dist-obs/\n          retention-days: 30\n";

  const enabledOsEntries: string[] = [];
  if (config.platforms.windows) {
    enabledOsEntries.push(`          - os: windows-2022
            artifact: ${targetName}-Windows-x64
            generator: "Visual Studio 17 2022"
            extra_flags: "-A x64"`);
  }
  if (config.platforms.macos) {
    enabledOsEntries.push(`          - os: macos-latest
            artifact: ${targetName}-macOS-Universal
            generator: "Xcode"
            extra_flags: "-DCMAKE_OSX_ARCHITECTURES=\\"arm64;x86_64\\""`);
  }
  if (config.platforms.linux) {
    enabledOsEntries.push(`          - os: ubuntu-24.04
            artifact: ${targetName}-Linux-x64
            generator: "Ninja"
            extra_flags: ""`);
  }

  const githubWorkflow = `name: Build ${config.pluginName} (Cross-Platform)

on:
  push:
    branches: [ main, master ]
    tags: [ "v*" ]
  pull_request:
    branches: [ main, master ]
  workflow_dispatch:

jobs:
  build:
    name: Build (\${{ matrix.artifact }})
    runs-on: \${{ matrix.os }}
    strategy:
      fail-fast: false
      matrix:
        include:
${enabledOsEntries.join('\n')}

    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Install Linux audio dependencies
        if: runner.os == 'Linux'
        run: |
          sudo apt-get update
          sudo apt-get install -y \\
            ninja-build libasound2-dev libjack-jackd2-dev \\
            libpipewire-0.3-dev libfreetype6-dev libx11-dev \\
            libxrandr-dev libxinerama-dev libxcursor-dev \\
            libwebkit2gtk-4.1-dev libcurl4-openssl-dev pkg-config
          ${config.formats.obsSource && config.autoDownloadObsSdk ? 'sudo apt-get install -y libobs-dev || true' : ''}

      - name: Configure CMake
        shell: bash
        run: |
          cmake -S . -B build -G "\${{ matrix.generator }}" \\
            -DCMAKE_BUILD_TYPE=Release \\
            -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \\
            -DBUILD_OBS_PLUGIN=${config.formats.obsSource ? 'ON' : 'OFF'} \\
            -DENABLE_DISCOVERY=${config.enableDiscovery ? 'ON' : 'OFF'} \\
            -DENABLE_ASRC=${config.enableDriftAsrc ? 'ON' : 'OFF'} \\
            -DENABLE_ENCRYPTION=${config.enableEncryption ? 'ON' : 'OFF'} \\
            \${{ matrix.extra_flags }}

      - name: Build targets
        shell: bash
        run: cmake --build build --config Release --parallel

      - name: Package built artifacts
        shell: bash
        run: |
          mkdir -p dist
          echo "=== Scanning build output ==="
          find build -maxdepth 6 \\( -name "*.vst3" -o -name "*.component" -o -name "*.clap" -o -name "*.app" -o -name "${targetName}.exe" -o -name "obs-*.so" -o -name "obs-*.dll" -o -name "obs-*.dylib" \\) -print
          find build -maxdepth 6 -name "*.vst3" -exec cp -R {} dist/ \\;
          find build -maxdepth 6 -name "*.component" -exec cp -R {} dist/ \\;
          find build -maxdepth 6 -name "*.clap" -exec cp -R {} dist/ \\;
          find build -maxdepth 6 -name "*.app" -exec cp -R {} dist/ \\;
          find build -maxdepth 6 -type f -name "${targetName}.exe" -exec cp {} dist/ \\;
          if [[ "$RUNNER_OS" == "Linux" ]]; then
            find build -maxdepth 6 -type f -name "${targetName}" -executable -exec cp {} dist/ \\; || true
          fi
          find build -maxdepth 4 -type f \\( -name "obs-*.so" -o -name "obs-*.dll" -o -name "obs-*.dylib" \\) -exec cp {} dist/ \\;
          echo "=== Packaged dist/ ==="
          ls -la dist/
          test -n "$(ls -A dist)" || (echo "No plugin binaries found in dist/" && exit 1)

      - name: Upload artifact
        uses: actions/upload-artifact@v4
        with:
          name: \${{ matrix.artifact }}
          path: dist/
          if-no-files-found: warn
          retention-days: 30

  release:
    needs: build
    if: startsWith(github.ref, 'refs/tags/v')
    runs-on: ubuntu-latest
    permissions:
      contents: write
    steps:
      - name: Download all platform builds
        uses: actions/download-artifact@v4
        with:
          path: artifacts/

      - name: Zip artifacts per platform
        shell: bash
        run: |
          mkdir -p release-zips
          for dir in artifacts/*/; do
            name=$(basename "$dir")
            (cd "$dir" && zip -r "../../release-zips/\${name}.zip" .)
          done
          ls -la release-zips/

      - name: Publish GitHub Release
        uses: softprops/action-gh-release@v2
        with:
          generate_release_notes: true
          files: release-zips/*.zip
`;

  const virtualDriverGuide = `# Віртуальний мікрофон / Line-In для OBS Studio

${config.pluginName} підтримує **два способи** підключення потоку з Reaper Master до OBS Studio:

## 1. Рекомендований: нативний плагін OBS Studio (нульова додаткова затримка)
Файл \`Source/ObsBridge/obs-lanbridge.c\` реєструє джерело **${config.pluginName} Audio Input** безпосередньо всередині OBS Studio.
- Підтримка **PCM24, PCM16 та Opus** (з FEC/PLC).
- Опційне поле пароля **PSK** для шифрування потоку в спільній Wi-Fi мережі.
- Прямий прийом UDP (\`${config.targetHost}:${config.port}\`) без віртуальної звукової карти.

## 2. Віртуальний драйвер мікрофона / Line Output (для Discord, Zoom, браузера, OBS)
Запустіть зібраний додаток **${config.pluginName} Standalone (режим RX)** і спрямуйте його вихід у віртуальний пристрій:

- **Linux (PipeWire / PulseAudio):**
  \`\`\`bash
  pactl load-module module-null-sink sink_name=lanbridge_sink sink_properties=device.description="${config.pluginName}_Line"
  pactl load-module module-remap-source master=lanbridge_sink.monitor source_name=lanbridge_mic source_properties=device.description="${config.pluginName}_Mic"
  \`\`\`
- **macOS (CoreAudio HAL):**
  Встановіть відкритий **BlackHole 2ch** (MIT/GPL), оберіть його як вихід у ${config.pluginName} Standalone RX і як мікрофон в OBS Studio.
- **Windows (WASAPI / Virtual Cable):**
  Виберіть **VB-CABLE Input** як вихід у ${config.pluginName} Standalone RX. В OBS додайте **Audio Input Capture → CABLE Output**.
`;

  const readme = `# ${config.pluginName}

Відкритий кросплатформний аудіоплагін для **Reaper** (${formatList.join(', ')}${config.formats.clap ? ', CLAP' : ''}) і **OBS Studio** для передачі аудіо локальною мережею з мінімальною затримкою та підтримкою Lossless-кодеків.

## Можливості версії ${config.version}
- **Кодеки:** PCM 24-bit, PCM 16-bit, **libFLAC** (низькозатримковий Lossless) та **Opus** (FEC + PLC)
- **Компенсація дрейфу частот (ASRC):** \`${config.enableDriftAsrc ? 'Увімкнено' : 'Вимкнено'}\`
- **Автовиявлення у LAN (UDP beacon):** \`${config.enableDiscovery ? `Увімкнено (порт ${Math.min(65535, config.port + 1)})` : 'Вимкнено'}\`
- **Захист від втрати пакетів (FEC/PLC):** \`${config.enableFec ? 'Увімкнено' : 'Вимкнено'}\`
- **Опційне PSK-шифрування:** \`${config.enableEncryption ? 'Увімкнено' : 'Вимкнено'}\`
- **Автозавантаження OBS SDK у GitHub Actions:** \`${config.autoDownloadObsSdk ? 'Увімкнено' : 'Вимкнено'}\`

## Як зібрати через GitHub Actions
\`\`\`bash
git init
git add .
git commit -m "Initial ${config.pluginName} v${config.version}"
git branch -M main
git remote add origin https://github.com/YOUR_USER/${targetName}.git
git push -u origin main
git tag v${config.version}
git push origin v${config.version}
\`\`\`
`;

  return [
    {
      path: '.github/workflows/build.yml',
      language: 'yaml',
      category: 'ci',
      summary: 'GitHub Actions з автоматичним завантаженням OBS SDK (Windows, macOS, Linux)',
      content: githubWorkflow,
    },
    {
      path: 'CMakeLists.txt',
      language: 'cmake',
      category: 'build',
      summary: 'CMake 3.22 з JUCE 8, libFLAC, Opus FEC, CLAP та OBS SDK',
      content: cmakeLists,
    },
    {
      path: 'Source/Net/LanProtocol.h',
      language: 'cpp',
      category: 'network',
      summary: 'Протокол v3: 28-байтний заголовок + Stream Name ID + Discovery Beacon',
      content: lanProtocolHeader,
    },
    {
      path: 'Source/Net/LanDiscovery.h',
      language: 'cpp',
      category: 'network',
      summary: 'Автовиявлення потоків Reaper у локальній мережі (UDP broadcast)',
      content: lanDiscoveryHeader,
    },
    {
      path: 'Source/Net/PacketCipher.h',
      language: 'cpp',
      category: 'network',
      summary: 'Опційне PSK-шифрування та автентифікація пакетів (AEAD-хук)',
      content: packetCipherHeader,
    },
    {
      path: 'Source/Net/UdpAudioTransport.h',
      language: 'cpp',
      category: 'network',
      summary: 'Декларація мережевого потоку з ASRC, Discovery і Cipher',
      content: udpTransportHeader,
    },
    {
      path: 'Source/Net/UdpAudioTransport.cpp',
      language: 'cpp',
      category: 'network',
      summary: 'TX/RX сокети, DSCP QoS, PLC при втраті пакетів та ASRC корекція',
      content: udpTransportCpp,
    },
    {
      path: 'Source/DSP/DriftCompensator.h',
      language: 'cpp',
      category: 'dsp',
      summary: 'Адаптивна компенсація дрейфу частот (ASRC) для довгих стрімів',
      content: driftCompensatorHeader,
    },
    {
      path: 'Source/Codec/AudioCodec.h',
      language: 'cpp',
      category: 'dsp',
      summary: 'Єдиний інтерфейс PCM24, PCM16, libFLAC і Opus із FEC/PLC',
      content: audioCodecHeader,
    },
    {
      path: 'Source/Codec/AudioCodec.cpp',
      language: 'cpp',
      category: 'dsp',
      summary: 'Повне кодування libFLAC streaming та Opus Low-Delay + PLC',
      content: audioCodecCpp,
    },
    {
      path: 'Source/PluginProcessor.h',
      language: 'cpp',
      category: 'dsp',
      summary: 'Клас аудіопроцесора JUCE з атомарною фазовою кореляцією',
      content: processorHeader,
    },
    {
      path: 'Source/PluginProcessor.cpp',
      language: 'cpp',
      category: 'dsp',
      summary: 'Real-time processBlock без алокацій та розрахунок кореляції L/R',
      content: processorCpp,
    },
    {
      path: 'Source/PluginEditor.h',
      language: 'cpp',
      category: 'dsp',
      summary: 'Інтерфейс плагіна зі стереометрами та індикатором фази',
      content: editorHeader,
    },
    {
      path: 'Source/PluginEditor.cpp',
      language: 'cpp',
      category: 'dsp',
      summary: 'Темна студійна графіка вікна VST3/AU/CLAP зі статистикою втрат',
      content: editorCpp,
    },
    {
      path: 'Source/Assets/LanBridgeLogo.h',
      language: 'cpp',
      category: 'dsp',
      summary: 'Вбудований логотип LanBridge (72x72 PNG) для вікна плагіна та Standalone',
      content: lanBridgeLogoHeader,
    },
    {
      path: 'Source/Audio/SystemAudioCapture.h',
      language: 'cpp',
      category: 'dsp',
      summary: 'Заголовок системного захоплення звуку ПК (Windows WASAPI Loopback)',
      content: systemAudioCaptureHeader,
    },
    {
      path: 'Source/Audio/SystemAudioCapture.cpp',
      language: 'cpp',
      category: 'dsp',
      summary: 'Нативне захоплення звуку Windows (браузер, плеєр, ігри) для Standalone TX',
      content: systemAudioCaptureCpp,
    },
    {
      path: 'Source/Audio/MultiChannelCapture.h',
      language: 'cpp',
      category: 'dsp',
      summary: 'Пряме захоплення 18/32 каналів (Behringer X AIR XR18 / ASIO / CoreAudio) у Standalone.',
      content: multiChannelCaptureHeader,
    },
    {
      path: 'Source/Audio/MultiChannelCapture.cpp',
      language: 'cpp',
      category: 'dsp',
      summary: 'Реалізація MultiChannelCapture на базі juce::AudioDeviceManager.',
      content: multiChannelCaptureCpp,
    },
    {
      path: '.github/workflows/build-obs.yml',
      language: 'yaml',
      category: 'ci',
      summary: 'Окремий GitHub Actions для збірки obs-lanbridge (.dll, .so, .plugin)',
      content: obsWorkflowYml,
    },
    {
      path: 'obs-lanbridge/CMakeLists.txt',
      language: 'cmake',
      category: 'obs',
      summary: 'Окремий CMake-проєкт для плагіна OBS Studio',
      content: obsCmakeLists,
    },
    {
      path: 'obs-lanbridge/src/obs-lanbridge.c',
      language: 'c',
      category: 'obs',
      summary: 'Окремий нативний плагін OBS (Win/Linux/macOS, v3, Stream Name, PSK, Opus PLC)',
      content: obsPluginC,
    },
    {
      path: 'obs-lanbridge/data/obs-plugins/obs-lanbridge/locale/en-US.ini',
      language: 'cmake',
      category: 'obs',
      summary: 'Локалізація OBS Studio для obs-lanbridge',
      content: obsLocaleIni,
    },
    {
      path: 'obs-lanbridge/install-windows.ps1',
      language: 'cmake',
      category: 'obs',
      summary: 'PowerShell-інсталятор obs-lanbridge.dll у ProgramData для Windows',
      content: obsInstallPs1,
    },
    {
      path: 'obs-lanbridge/README.md',
      language: 'markdown',
      category: 'obs',
      summary: 'Інструкція встановлення окремого плагіна OBS Studio',
      content: obsStandaloneReadme,
    },
    {
      path: 'Source/ObsBridge/obs-lanbridge.c',
      language: 'c',
      category: 'obs',
      summary: 'Нативний плагін OBS Studio з PCM24/PCM16, Opus і полем PSK',
      content: obsPluginC,
    },
    {
      path: 'Source/VirtualDriver/README.md',
      language: 'markdown',
      category: 'obs',
      summary: 'Інструкції віртуального мікрофону (PipeWire, BlackHole, VB-CABLE)',
      content: virtualDriverGuide,
    },
    {
      path: 'README.md',
      language: 'markdown',
      category: 'docs',
      summary: 'Огляд можливостей версії ' + config.version + ' та команди публікації',
      content: readme,
    },
  ];
}
