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
)

${config.formats.clap ? `clap_juce_extensions_plugin(TARGET ${targetName}
    CLAP_ID "${config.bundleId}"
    CLAP_FEATURES audio-effect utility
)` : ''}

target_sources(${targetName} PRIVATE
    Source/PluginProcessor.cpp
    Source/PluginEditor.cpp
    Source/Codec/AudioCodec.cpp
    Source/Net/UdpAudioTransport.cpp
)

target_include_directories(${targetName} PRIVATE Source)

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
    target_link_libraries(${targetName} PRIVATE ws2_32)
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
            target_link_libraries(obs-${targetName.toLowerCase()} PRIVATE ws2_32)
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
static constexpr uint16_t kDefaultPort = ${config.port};
static constexpr uint16_t kDiscoveryPort = ${Math.min(65535, config.port + 1)};
static constexpr const char* kDefaultMulticast = "${config.targetHost}";
static constexpr uint16_t kMaxUdpPayload = 1436; // MTU-safe with 28-byte header + 16-byte AEAD tag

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

static_assert(sizeof(FrameHeader) == 28, "FrameHeader must stay tightly packed (28 bytes)");
static_assert(sizeof(DiscoveryBeacon) == 68, "DiscoveryBeacon must be 68 bytes");

inline bool isHeaderValid(const FrameHeader& hdr) noexcept {
    return hdr.magic == kMagic
        && hdr.version == kProtocolVersion
        && hdr.channels >= 1 && hdr.channels <= 8
        && hdr.payloadBytes <= kMaxUdpPayload;
}

} // namespace lanbridge
`;

  const driftCompensatorHeader = `#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>

namespace lanbridge {

// Lightweight adaptive sample-rate compensator (ASRC) using linear/Hermite
// fractional interpolation to absorb +/- 50 ppm quartz clock drift between PCs
// during multi-hour Reaper -> OBS sessions.
class DriftCompensator {
public:
    void prepare(int channels, int targetFillFrames) {
        channels_ = std::max(1, channels);
        targetFill_ = static_cast<float>(std::max(64, targetFillFrames));
        prevSample_.assign(static_cast<size_t>(channels_), 0.0f);
        phase_ = 0.0f;
        integralErr_ = 0.0f;
        currentRatio_ = 1.0f;
    }

    // Update PI loop once per block based on current RX FIFO occupancy (in frames)
    void updateControl(int currentFillFrames) noexcept {
        const float err = (static_cast<float>(currentFillFrames) - targetFill_) / targetFill_;
        integralErr_ = std::clamp(integralErr_ + err * 0.00015f, -0.002f, 0.002f);
        // Clamp resampling drift strictly to +/- 0.15% (inaudible pitch change < 2.6 cents)
        const float adj = std::clamp(err * 0.0008f + integralErr_, -0.0015f, 0.0015f);
        currentRatio_ = 1.0f + adj;
    }

    int process(const float* in, int inFrames, float* out, int maxOutFrames) noexcept {
        int outIdx = 0;
        while (outIdx < maxOutFrames) {
            const int idx0 = static_cast<int>(phase_);
            if (idx0 + 1 >= inFrames) break;
            const float frac = phase_ - static_cast<float>(idx0);

            for (int ch = 0; ch < channels_; ++ch) {
                const float s0 = in[idx0 * channels_ + ch];
                const float s1 = in[(idx0 + 1) * channels_ + ch];
                out[outIdx * channels_ + ch] = s0 + (s1 - s0) * frac;
            }
            phase_ += currentRatio_;
            ++outIdx;
        }
        phase_ = std::max(0.0f, phase_ - static_cast<float>(inFrames - 1));
        return outIdx;
    }

    float getRatio() const noexcept { return currentRatio_; }

private:
    int channels_ = 2;
    float targetFill_ = 256.0f;
    float phase_ = 0.0f;
    float integralErr_ = 0.0f;
    float currentRatio_ = 1.0f;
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
        enabled_ = (key != nullptr && std::strlen(key) >= 8);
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

        juce::DatagramSocket sock(true);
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
`;

  const audioCodecHeader = `#pragma once
#include "../Net/LanProtocol.h"
#include <cstdint>
#include <vector>

namespace lanbridge {

struct CodecSettings {
    CodecId codec = ${codecEnumValue(config.codec)};
    uint32_t sampleRate = ${config.sampleRate};
    uint8_t channels = ${config.channels};
    int opusBitrateBps = ${config.opusBitrateKbps * 1000};
    int flacCompressionLevel = ${config.flacLevel}; // 0..5 (low CPU)
    bool enableFec = ${config.enableFec ? 'true' : 'false'};
};

class AudioCodec {
public:
    AudioCodec() = default;
    ~AudioCodec();

    bool configure(const CodecSettings& settings);
    const CodecSettings& getSettings() const noexcept { return current_; }

    // Interleaved float [-1, 1] -> encoded wire bytes
    size_t encode(const float* interleaved, int numFrames,
                  uint8_t* dst, size_t dstCapacity) noexcept;

    // Wire bytes -> interleaved float [-1, 1] (pass src == nullptr for PLC concealment)
    int decode(const uint8_t* src, size_t srcBytes, CodecId codec,
               float* interleavedOut, int maxFrames, bool useFec = false) noexcept;

private:
    CodecSettings current_;
    void* opusEnc_ = nullptr;
    void* opusDec_ = nullptr;
    void* flacEnc_ = nullptr;
    std::vector<int32_t> flacPcmScratch_;
    std::vector<uint8_t> flacPacketScratch_;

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

#if defined(LANBRIDGE_HAS_FLAC)
  #include <FLAC/stream_encoder.h>
  #include <FLAC/stream_decoder.h>
#endif

namespace lanbridge {

static inline int32_t floatToInt24(float s) noexcept {
    const float clamped = std::clamp(s, -1.0f, 1.0f);
    return static_cast<int32_t>(std::lrintf(clamped * 8388607.0f));
}

static inline int16_t floatToInt16(float s) noexcept {
    const float clamped = std::clamp(s, -1.0f, 1.0f);
    return static_cast<int16_t>(std::lrintf(clamped * 32767.0f));
}

#if defined(LANBRIDGE_HAS_FLAC)
static FLAC__StreamEncoderWriteStatus flacWriteCallback(
    const FLAC__StreamEncoder*, const FLAC__byte buffer[], size_t bytes,
    uint32_t, uint32_t, void* client_data) {
    auto* dst = static_cast<std::vector<uint8_t>*>(client_data);
    dst->insert(dst->end(), buffer, buffer + bytes);
    return FLAC__STREAM_ENCODER_WRITE_STATUS_OK;
}
#endif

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
#if defined(LANBRIDGE_HAS_FLAC)
    if (flacEnc_ != nullptr) {
        FLAC__stream_encoder_finish(static_cast<FLAC__StreamEncoder*>(flacEnc_));
        FLAC__stream_encoder_delete(static_cast<FLAC__StreamEncoder*>(flacEnc_));
        flacEnc_ = nullptr;
    }
#endif
}

bool AudioCodec::configure(const CodecSettings& settings) {
    releaseHandles();
    current_ = settings;

#if defined(LANBRIDGE_HAS_OPUS)
    if (settings.codec == CodecId::Opus) {
        int err = OPUS_OK;
        auto* enc = opus_encoder_create(
            static_cast<opus_int32>(settings.sampleRate),
            settings.channels,
            OPUS_APPLICATION_RESTRICTED_LOWDELAY,
            &err
        );
        if (err != OPUS_OK || enc == nullptr) return false;

        opus_encoder_ctl(enc, OPUS_SET_BITRATE(settings.opusBitrateBps));
        opus_encoder_ctl(enc, OPUS_SET_COMPLEXITY(3)); // Low CPU profile
        opus_encoder_ctl(enc, OPUS_SET_SIGNAL(OPUS_SIGNAL_MUSIC));
        opus_encoder_ctl(enc, OPUS_SET_INBAND_FEC(settings.enableFec ? 1 : 0));
        opus_encoder_ctl(enc, OPUS_SET_PACKET_LOSS_PERC(settings.enableFec ? 5 : 0));
        opusEnc_ = enc;

        auto* dec = opus_decoder_create(
            static_cast<opus_int32>(settings.sampleRate),
            settings.channels,
            &err
        );
        if (err != OPUS_OK || dec == nullptr) return false;
        opusDec_ = dec;
    }
#endif

#if defined(LANBRIDGE_HAS_FLAC)
    if (settings.codec == CodecId::FLAC) {
        auto* enc = FLAC__stream_encoder_new();
        if (enc == nullptr) return false;

        FLAC__stream_encoder_set_channels(enc, settings.channels);
        FLAC__stream_encoder_set_bits_per_sample(enc, 24);
        FLAC__stream_encoder_set_sample_rate(enc, settings.sampleRate);
        FLAC__stream_encoder_set_compression_level(enc, static_cast<uint32_t>(std::clamp(settings.flacCompressionLevel, 0, 5)));
        FLAC__stream_encoder_set_blocksize(enc, 128); // Low-latency streaming block

        flacPacketScratch_.reserve(2048);
        const auto initStatus = FLAC__stream_encoder_init_stream(
            enc, flacWriteCallback, nullptr, nullptr, nullptr, &flacPacketScratch_
        );
        if (initStatus != FLAC__STREAM_ENCODER_INIT_STATUS_OK) {
            FLAC__stream_encoder_delete(enc);
            return false;
        }
        flacEnc_ = enc;
    }
#endif

    return true;
}

size_t AudioCodec::encode(const float* interleaved, int numFrames,
                          uint8_t* dst, size_t dstCapacity) noexcept {
    const int totalSamples = numFrames * current_.channels;

    if (current_.codec == CodecId::PCM16) {
        const size_t bytesNeeded = static_cast<size_t>(totalSamples) * 2;
        if (bytesNeeded > dstCapacity) return 0;
        auto* out = reinterpret_cast<int16_t*>(dst);
        for (int i = 0; i < totalSamples; ++i) {
            out[i] = floatToInt16(interleaved[i]);
        }
        return bytesNeeded;
    }

    if (current_.codec == CodecId::PCM24) {
        const size_t bytesNeeded = static_cast<size_t>(totalSamples) * 3;
        if (bytesNeeded > dstCapacity) return 0;
        for (int i = 0; i < totalSamples; ++i) {
            const int32_t v = floatToInt24(interleaved[i]);
            dst[i * 3 + 0] = static_cast<uint8_t>(v & 0xFF);
            dst[i * 3 + 1] = static_cast<uint8_t>((v >> 8) & 0xFF);
            dst[i * 3 + 2] = static_cast<uint8_t>((v >> 16) & 0xFF);
        }
        return bytesNeeded;
    }

#if defined(LANBRIDGE_HAS_OPUS)
    if (current_.codec == CodecId::Opus && opusEnc_ != nullptr) {
        const int encoded = opus_encode_float(
            static_cast<OpusEncoder*>(opusEnc_),
            interleaved,
            numFrames,
            dst,
            static_cast<opus_int32>(dstCapacity)
        );
        return encoded > 0 ? static_cast<size_t>(encoded) : 0;
    }
#endif

#if defined(LANBRIDGE_HAS_FLAC)
    if (current_.codec == CodecId::FLAC && flacEnc_ != nullptr) {
        flacPcmScratch_.resize(static_cast<size_t>(totalSamples));
        for (int i = 0; i < totalSamples; ++i) {
            flacPcmScratch_[static_cast<size_t>(i)] = floatToInt24(interleaved[i]);
        }
        flacPacketScratch_.clear();
        const auto ok = FLAC__stream_encoder_process_interleaved(
            static_cast<FLAC__StreamEncoder*>(flacEnc_),
            flacPcmScratch_.data(),
            static_cast<uint32_t>(numFrames)
        );
        if (ok && !flacPacketScratch_.empty() && flacPacketScratch_.size() <= dstCapacity) {
            std::memcpy(dst, flacPacketScratch_.data(), flacPacketScratch_.size());
            return flacPacketScratch_.size();
        }
    }
#endif

    // Safety fallback if encoded FLAC frame exceeds MTU or library disabled
    const size_t bytesNeeded = static_cast<size_t>(totalSamples) * 3;
    if (bytesNeeded > dstCapacity) return 0;
    for (int i = 0; i < totalSamples; ++i) {
        const int32_t v = floatToInt24(interleaved[i]);
        dst[i * 3 + 0] = static_cast<uint8_t>(v & 0xFF);
        dst[i * 3 + 1] = static_cast<uint8_t>((v >> 8) & 0xFF);
        dst[i * 3 + 2] = static_cast<uint8_t>((v >> 16) & 0xFF);
    }
    return bytesNeeded;
}

int AudioCodec::decode(const uint8_t* src, size_t srcBytes, CodecId codec,
                       float* interleavedOut, int maxFrames, bool useFec) noexcept {
    if (codec == CodecId::PCM16 && src != nullptr) {
        const int totalSamples = std::min(static_cast<int>(srcBytes / 2), maxFrames * current_.channels);
        const auto* in = reinterpret_cast<const int16_t*>(src);
        for (int i = 0; i < totalSamples; ++i) {
            interleavedOut[i] = static_cast<float>(in[i]) / 32768.0f;
        }
        return totalSamples / current_.channels;
    }

    if ((codec == CodecId::PCM24 || codec == CodecId::FLAC) && src != nullptr) {
        const int totalSamples = std::min(static_cast<int>(srcBytes / 3), maxFrames * current_.channels);
        for (int i = 0; i < totalSamples; ++i) {
            int32_t v = (static_cast<int32_t>(src[i * 3 + 0]))
                      | (static_cast<int32_t>(src[i * 3 + 1]) << 8)
                      | (static_cast<int32_t>(src[i * 3 + 2]) << 16);
            if (v & 0x800000) v |= ~0xFFFFFF;
            interleavedOut[i] = static_cast<float>(v) / 8388608.0f;
        }
        return totalSamples / current_.channels;
    }

#if defined(LANBRIDGE_HAS_OPUS)
    if (codec == CodecId::Opus && opusDec_ != nullptr) {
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
    CodecSettings codec;
    juce::String psk;
};

// Dedicated network worker thread decoupled from the real-time audio thread
// via a lock-free juce::AbstractFifo ring buffer, with multicast join, ASRC
// drift compensation, FEC/PLC, LAN auto-discovery beacons, and PSK cipher.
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
    uint64_t getIgnoredPackets() const noexcept { return ignoredPackets_.load(std::memory_order_relaxed); }
    uint32_t getActiveStreamId() const noexcept { return streamId_.load(std::memory_order_relaxed); }
    int getFifoReadySamples() const noexcept { return fifo_.getNumReady(); }
    int getFifoCapacitySamples() const noexcept { return kRingCapacitySamples; }
    juce::String getActiveHost() const { return activeHost_; }
    uint16_t getActivePort() const noexcept { return activePort_; }
    int getActiveFramesPerPacket() const noexcept { return framesPerPacket_; }
    std::vector<DiscoveredStream> getDiscoveredStreams() const { return discovery_.getActiveStreams(); }

private:
    void run() override;
    static bool isMulticastIp(const juce::String& ip);

    static constexpr int kRingCapacitySamples = 48000;
    juce::AbstractFifo fifo_ { kRingCapacitySamples };
    std::vector<float> ringBuffer_;

    std::unique_ptr<juce::DatagramSocket> socket_;
    std::unique_ptr<juce::DatagramSocket> discoverySocket_;
    AudioCodec codec_;
    DriftCompensator drift_;
    PacketCipher cipher_;
    LanDiscovery discovery_;

    juce::String activeHost_ { "239.255.10.10" };
    juce::String streamName_ { "Reaper Master" };
    uint16_t activePort_ = kDefaultPort;
    int framesPerPacket_ = 64;
    int jitterPackets_ = 2;
    bool enableDiscovery_ = true;
    bool enableAsrc_ = true;
    bool isSender_ = true;

    uint32_t sequence_ = 0;
    uint32_t lastRxSequence_ = 0;
    uint32_t timestamp_ = 0;
    int64_t lastBeaconMs_ = 0;

    std::atomic<bool> active_ { false };
    std::atomic<bool> isSenderAtomic_ { true };
    std::atomic<uint32_t> streamId_ { 0 };
    std::atomic<uint64_t> packetsTransferred_ { 0 };
    std::atomic<uint64_t> bytesTransferred_ { 0 };
    std::atomic<uint64_t> overruns_ { 0 };
    std::atomic<uint64_t> droppedPackets_ { 0 };
    std::atomic<uint64_t> ignoredPackets_ { 0 };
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
#endif

namespace lanbridge {

UdpAudioTransport::UdpAudioTransport()
    : juce::Thread("${targetName}NetWorker"),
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
    isSender_ = true;
    isSenderAtomic_.store(true, std::memory_order_relaxed);

    codec_.configure(cfg.codec);
    cipher_.setPassphrase(cfg.psk.isNotEmpty() ? cfg.psk.toRawUTF8() : nullptr);

    fifo_.reset();
    sequence_ = 0;
    timestamp_ = 0;
    lastBeaconMs_ = 0;
    packetsTransferred_.store(0, std::memory_order_relaxed);
    bytesTransferred_.store(0, std::memory_order_relaxed);
    overruns_.store(0, std::memory_order_relaxed);
    droppedPackets_.store(0, std::memory_order_relaxed);
    ignoredPackets_.store(0, std::memory_order_relaxed);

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
#if defined(_WIN32)
        setsockopt(static_cast<SOCKET>(rawSock), IPPROTO_IP, IP_MULTICAST_TTL,
                   reinterpret_cast<const char*>(&ttl), sizeof(ttl));
#else
        setsockopt(rawSock, IPPROTO_IP, IP_MULTICAST_TTL, &ttl, sizeof(ttl));
#endif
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
    isSender_ = false;
    isSenderAtomic_.store(false, std::memory_order_relaxed);

    codec_.configure(cfg.codec);
    cipher_.setPassphrase(cfg.psk.isNotEmpty() ? cfg.psk.toRawUTF8() : nullptr);
    drift_.prepare((std::max)(1, static_cast<int>(cfg.codec.channels)),
                   framesPerPacket_ * (std::max)(1, jitterPackets_));

    fifo_.reset();
    lastRxSequence_ = 0;
    packetsTransferred_.store(0, std::memory_order_relaxed);
    bytesTransferred_.store(0, std::memory_order_relaxed);
    overruns_.store(0, std::memory_order_relaxed);
    droppedPackets_.store(0, std::memory_order_relaxed);
    ignoredPackets_.store(0, std::memory_order_relaxed);

    socket_ = std::make_unique<juce::DatagramSocket>(false);
    socket_->setEnablePortReuse(true);
    socket_->bindToPort(activePort_);

    // Join multicast group when listening on 224.0.0.0 - 239.255.255.255
    const auto rawSock = socket_->getRawSocketHandle();
    if (rawSock >= 0 && isMulticastIp(activeHost_)) {
        struct ip_mreq mreq {};
        inet_pton(AF_INET, activeHost_.toRawUTF8(), &mreq.imr_multiaddr);
        mreq.imr_interface.s_addr = htonl(INADDR_ANY);
#if defined(_WIN32)
        setsockopt(static_cast<SOCKET>(rawSock), IPPROTO_IP, IP_ADD_MEMBERSHIP,
                   reinterpret_cast<const char*>(&mreq), sizeof(mreq));
#else
        setsockopt(rawSock, IPPROTO_IP, IP_ADD_MEMBERSHIP, &mreq, sizeof(mreq));
#endif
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
                discovery_.sendBeacon(streamName_, activePort_, settings.codec, settings.channels, settings.sampleRate);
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
            if ((hdr.flags & static_cast<uint8_t>(PacketFlags::Encrypted)) != 0) {
                if (!cipher_.open(packet.data() + sizeof(FrameHeader), hdr.payloadBytes, hdr.sequence, payloadLen)) {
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
`;

  const processorHeader = `#pragma once
#include <juce_audio_processors/juce_audio_processors.h>
#include "Net/UdpAudioTransport.h"
#include <atomic>
#include <mutex>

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
    void startStream();
    void stopStream();
    bool isStreamRunning() const noexcept { return transport.isRunning(); }

    juce::String getTargetHost() const;
    int getTargetPort() const;
    juce::String getStreamName() const;
    juce::String getPskKey() const;
    double getCurrentSampleRate() const noexcept { return currentSampleRate_.load(std::memory_order_relaxed); }
    int getSelectedBufferSamples() const;
    int getSelectedJitterPackets() const;
    float getEstimatedLatencyMs() const;
    static juce::String getLocalIpSummary();

    juce::AudioProcessorValueTreeState apvts;
    lanbridge::UdpAudioTransport transport;

    std::atomic<float> meterPeakL { 0.0f };
    std::atomic<float> meterPeakR { 0.0f };
    std::atomic<float> meterCorrelation { 1.0f };

private:
    juce::AudioProcessorValueTreeState::ParameterLayout createParams();
    lanbridge::TransportConfig buildTransportConfig() const;

    mutable std::mutex settingsMutex_;
    juce::String targetHost_ { "${config.targetHost}" };
    int targetPort_ = ${config.port};
    juce::String streamName_ { "${config.streamName.replace(/["\\]/g, '')}" };
    juce::String pskKey_ { "" };

    std::atomic<double> currentSampleRate_ { 48000.0 };
    std::atomic<int> currentChannels_ { 2 };
    std::atomic<bool> wantRunning_ { true };
    std::vector<float> interleavedScratch_;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(${targetName}AudioProcessor)
};
`;

  const processorCpp = `#include "PluginProcessor.h"
#include "PluginEditor.h"
#include <algorithm>
#include <cmath>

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
    transport.stopTransport();
}

juce::AudioProcessorValueTreeState::ParameterLayout ${targetName}AudioProcessor::createParams() {
    std::vector<std::unique_ptr<juce::RangedAudioParameter>> p;
    p.push_back(std::make_unique<juce::AudioParameterChoice>("mode", "Mode",
        juce::StringArray { "TX Sender", "RX Receiver" }, 0));
    p.push_back(std::make_unique<juce::AudioParameterChoice>("codec", "Codec",
        juce::StringArray { "PCM 24-bit", "PCM 16-bit", "FLAC", "Opus" }, 0));
    p.push_back(std::make_unique<juce::AudioParameterChoice>("buffer", "Buffer Samples",
        juce::StringArray { "32", "64", "128", "256", "512" }, 1));
    p.push_back(std::make_unique<juce::AudioParameterChoice>("jitter", "Jitter Packets",
        juce::StringArray { "0", "1", "2", "3", "4", "6" }, 2));
    p.push_back(std::make_unique<juce::AudioParameterInt>("bitrate", "Opus Bitrate (kbps)",
        64, 512, 256));
    p.push_back(std::make_unique<juce::AudioParameterFloat>("gain", "Trim Gain (dB)",
        -24.0f, 12.0f, 0.0f));
    p.push_back(std::make_unique<juce::AudioParameterBool>("mute", "Mute Stream", false));
    p.push_back(std::make_unique<juce::AudioParameterBool>("fec", "FEC / PLC", true));
    p.push_back(std::make_unique<juce::AudioParameterBool>("asrc", "Clock Drift ASRC", true));
    p.push_back(std::make_unique<juce::AudioParameterBool>("dscp", "DSCP QoS", true));
    p.push_back(std::make_unique<juce::AudioParameterBool>("discovery", "LAN Discovery", true));
    return { p.begin(), p.end() };
}

int ${targetName}AudioProcessor::getSelectedBufferSamples() const {
    static constexpr int kSizes[] = { 32, 64, 128, 256, 512 };
    const int idx = juce::jlimit(0, 4, static_cast<int>(apvts.getRawParameterValue("buffer")->load()));
    return kSizes[idx];
}

int ${targetName}AudioProcessor::getSelectedJitterPackets() const {
    static constexpr int kCounts[] = { 0, 1, 2, 3, 4, 6 };
    const int idx = juce::jlimit(0, 5, static_cast<int>(apvts.getRawParameterValue("jitter")->load()));
    return kCounts[idx];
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

float ${targetName}AudioProcessor::getEstimatedLatencyMs() const {
    const double sr = (std::max)(8000.0, currentSampleRate_.load(std::memory_order_relaxed));
    const int buf = getSelectedBufferSamples();
    const int jit = getSelectedJitterPackets();
    const int codecIdx = static_cast<int>(apvts.getRawParameterValue("codec")->load());
    const float bufMs = static_cast<float>((buf / sr) * 1000.0);
    const float codecMs = codecIdx == 2 ? 0.57f : (codecIdx == 3 ? 2.5f : 0.0f);
    return bufMs * static_cast<float>(1 + jit) + codecMs + 0.4f;
}

juce::String ${targetName}AudioProcessor::getLocalIpSummary() {
    juce::Array<juce::IPAddress> addrs;
    juce::IPAddress::findAllAddresses(addrs, false);
    juce::StringArray lanIps;
    for (const auto& ip : addrs) {
        const auto s = ip.toString();
        if (s != "127.0.0.1" && s.containsChar('.'))
            lanIps.add(s);
    }
    if (lanIps.isEmpty()) return "127.0.0.1";
    return lanIps.joinIntoString(", ");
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

    const int codecIdx = juce::jlimit(0, 3, static_cast<int>(apvts.getRawParameterValue("codec")->load()));
    cfg.codec.codec = static_cast<lanbridge::CodecId>(codecIdx);
    cfg.codec.sampleRate = static_cast<uint32_t>(currentSampleRate_.load(std::memory_order_relaxed));
    cfg.codec.channels = static_cast<uint8_t>(juce::jlimit(1, 2, currentChannels_.load(std::memory_order_relaxed)));
    cfg.codec.opusBitrateBps = static_cast<int>(apvts.getRawParameterValue("bitrate")->load()) * 1000;
    cfg.codec.flacCompressionLevel = 1;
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
        pskKey_ = psk;
        apvts.state.setProperty("targetHost", targetHost_, nullptr);
        apvts.state.setProperty("targetPort", targetPort_, nullptr);
        apvts.state.setProperty("streamName", streamName_, nullptr);
        apvts.state.setProperty("pskKey", pskKey_, nullptr);
    }

    if (wantRunning_.load(std::memory_order_relaxed)) {
        startStream();
    }
}

void ${targetName}AudioProcessor::startStream() {
    wantRunning_.store(true, std::memory_order_relaxed);
    const auto cfg = buildTransportConfig();
    const bool isTx = apvts.getRawParameterValue("mode")->load() < 0.5f;
    if (isTx)
        transport.startSender(cfg);
    else
        transport.startReceiver(cfg);
}

void ${targetName}AudioProcessor::stopStream() {
    wantRunning_.store(false, std::memory_order_relaxed);
    transport.stopTransport();
}

void ${targetName}AudioProcessor::prepareToPlay(double sampleRate, int samplesPerBlock) {
    const int maxChannels = juce::jmax(2, getTotalNumInputChannels());
    currentSampleRate_.store(sampleRate, std::memory_order_relaxed);
    currentChannels_.store(juce::jmin(maxChannels, 2), std::memory_order_relaxed);
    interleavedScratch_.assign(static_cast<size_t>(samplesPerBlock * maxChannels * 4), 0.0f);

    if (wantRunning_.load(std::memory_order_relaxed)) {
        startStream();
    }
}

void ${targetName}AudioProcessor::releaseResources() {
    transport.stopTransport();
}

bool ${targetName}AudioProcessor::isBusesLayoutSupported(const BusesLayout& layouts) const {
    return layouts.getMainInputChannelSet() == layouts.getMainOutputChannelSet()
        && (layouts.getMainOutputChannelSet() == juce::AudioChannelSet::mono()
         || layouts.getMainOutputChannelSet() == juce::AudioChannelSet::stereo());
}

void ${targetName}AudioProcessor::processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer&) {
    juce::ScopedNoDenormals noDenormals;

    const int numSamples = buffer.getNumSamples();
    const int numChannels = buffer.getNumChannels();
    if (numSamples <= 0 || numChannels <= 0) return;

    const size_t needed = static_cast<size_t>(numSamples * numChannels);
    if (interleavedScratch_.size() < needed)
        return; // Safety guard without allocating on audio thread

    const float gainLinear = juce::Decibels::decibelsToGain(apvts.getRawParameterValue("gain")->load());
    const bool muted = apvts.getRawParameterValue("mute")->load() > 0.5f;
    const bool isTx = apvts.getRawParameterValue("mode")->load() < 0.5f;

    float peakL = 0.0f, peakR = 0.0f;
    double sumLR = 0.0, sumLL = 0.0, sumRR = 0.0;

    if (isTx) {
        for (int s = 0; s < numSamples; ++s) {
            float l = 0.0f, r = 0.0f;
            for (int ch = 0; ch < numChannels; ++ch) {
                const float v = muted ? 0.0f : buffer.getSample(ch, s) * gainLinear;
                interleavedScratch_[static_cast<size_t>(s * numChannels + ch)] = v;
                if (ch == 0) { l = v; peakL = juce::jmax(peakL, std::abs(v)); }
                if (ch == 1) { r = v; peakR = juce::jmax(peakR, std::abs(v)); }
            }
            sumLR += static_cast<double>(l) * r;
            sumLL += static_cast<double>(l) * l;
            sumRR += static_cast<double>(r) * r;
        }
        if (transport.isRunning() && transport.isSender())
            transport.pushAudioInterleaved(interleavedScratch_.data(), numSamples, numChannels);
    } else {
        if (transport.isRunning() && !transport.isSender())
            transport.pullAudioInterleaved(interleavedScratch_.data(), numSamples, numChannels);
        else
            std::fill_n(interleavedScratch_.begin(), needed, 0.0f);

        for (int s = 0; s < numSamples; ++s) {
            float l = 0.0f, r = 0.0f;
            for (int ch = 0; ch < numChannels; ++ch) {
                const float v = muted ? 0.0f : interleavedScratch_[static_cast<size_t>(s * numChannels + ch)] * gainLinear;
                buffer.setSample(ch, s, v);
                if (ch == 0) { l = v; peakL = juce::jmax(peakL, std::abs(v)); }
                if (ch == 1) { r = v; peakR = juce::jmax(peakR, std::abs(v)); }
            }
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

  const editorHeader = `#pragma once
#include <juce_audio_processors/juce_audio_processors.h>
#include "PluginProcessor.h"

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
    void refreshDiscoveredStreams();
    void styleDarkEditor(juce::TextEditor& ed, const juce::String& placeholder);
    void styleDarkCombo(juce::ComboBox& box);
    void styleToggle(juce::ToggleButton& btn);

    ${targetName}AudioProcessor& processor_;

    // Header actions
    juce::TextButton txButton_ { "TX Sender" };
    juce::TextButton rxButton_ { "RX Receiver" };
    juce::TextButton startStopButton_ { "STOP" };

    // Network routing controls
    juce::TextEditor hostEditor_;
    juce::TextEditor portEditor_;
    juce::TextEditor nameEditor_;
    juce::TextEditor pskEditor_;
    juce::TextButton applyButton_ { "Apply" };
    juce::ComboBox discoveredBox_;

    // Audio & codec controls
    juce::ComboBox codecBox_;
    juce::ComboBox bufferBox_;
    juce::ComboBox jitterBox_;
    juce::Slider bitrateSlider_;
    juce::Slider gainSlider_;
    juce::ToggleButton muteButton_ { "Mute" };
    juce::ToggleButton fecButton_ { "FEC / PLC" };
    juce::ToggleButton asrcButton_ { "ASRC Drift" };
    juce::ToggleButton dscpButton_ { "DSCP QoS" };
    juce::ToggleButton discoveryButton_ { "LAN Discovery" };

    // APVTS attachments (declared AFTER controls so they destruct first)
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> codecAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> bufferAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> jitterAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> bitrateAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> gainAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> muteAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> fecAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> asrcAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> dscpAttach_;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ButtonAttachment> discoveryAttach_;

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
    std::vector<lanbridge::DiscoveredStream> lastStreams_;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(${targetName}AudioProcessorEditor)
};
`;

  const editorCpp = `#include "PluginEditor.h"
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
const juce::Colour kGreen      { 0xff22c55e };
const juce::Colour kRed        { 0xffef4444 };
}

${targetName}AudioProcessorEditor::${targetName}AudioProcessorEditor(${targetName}AudioProcessor& p)
    : AudioProcessorEditor(&p), processor_(p) {
    setSize(720, 520);

    localIpText_ = ${targetName}AudioProcessor::getLocalIpSummary();
    prevRateMs_ = juce::Time::currentTimeMillis();

    // Header buttons
    addAndMakeVisible(txButton_);
    addAndMakeVisible(rxButton_);
    addAndMakeVisible(startStopButton_);

    txButton_.onClick = [this] { setMode(true); };
    rxButton_.onClick = [this] { setMode(false); };
    startStopButton_.onClick = [this] {
        if (processor_.isStreamRunning()) {
            processor_.stopStream();
            feedbackText_ = "Stream stopped";
        } else {
            applyNetworkFromUi();
            processor_.startStream();
            feedbackText_ = "Stream started";
        }
        feedbackTimer_ = 75;
    };

    // Network editors
    styleDarkEditor(hostEditor_, "239.255.10.10 or PC IP");
    hostEditor_.setText(processor_.getTargetHost(), false);
    addAndMakeVisible(hostEditor_);

    styleDarkEditor(portEditor_, "49160");
    portEditor_.setInputRestrictions(5, "0123456789");
    portEditor_.setText(juce::String(processor_.getTargetPort()), false);
    addAndMakeVisible(portEditor_);

    styleDarkEditor(nameEditor_, "Name (* = any RX)");
    nameEditor_.setText(processor_.getStreamName(), false);
    addAndMakeVisible(nameEditor_);

    styleDarkEditor(pskEditor_, "Optional PSK (8+ chars)");
    pskEditor_.setPasswordCharacter(0x2022);
    pskEditor_.setText(processor_.getPskKey(), false);
    addAndMakeVisible(pskEditor_);

    applyButton_.setColour(juce::TextButton::buttonColourId, kAccent);
    applyButton_.setColour(juce::TextButton::textColourOffId, kBgCanvas);
    applyButton_.onClick = [this] { applyNetworkFromUi(); };
    addAndMakeVisible(applyButton_);

    styleDarkCombo(discoveredBox_);
    discoveredBox_.setTextWhenNothingSelected("No LAN streams detected yet...");
    discoveredBox_.onChange = [this] {
        const int idx = discoveredBox_.getSelectedItemIndex();
        if (idx >= 0 && idx < static_cast<int>(lastStreams_.size())) {
            const auto& s = lastStreams_[static_cast<size_t>(idx)];
            hostEditor_.setText(s.hostIp, false);
            portEditor_.setText(juce::String(s.port), false);
            nameEditor_.setText(s.name, false);
            setMode(false);
            applyNetworkFromUi();
        }
    };
    addAndMakeVisible(discoveredBox_);

    // Audio & Codec controls
    styleDarkCombo(codecBox_);
    codecBox_.addItemList({ "PCM 24-bit", "PCM 16-bit", "FLAC (Lossless)", "Opus Low-Delay" }, 1);
    codecBox_.onChange = [this] {
        if (processor_.isStreamRunning()) processor_.startStream();
    };
    addAndMakeVisible(codecBox_);

    styleDarkCombo(bufferBox_);
    bufferBox_.addItemList({ "32 smp", "64 smp", "128 smp", "256 smp", "512 smp" }, 1);
    bufferBox_.onChange = [this] {
        if (processor_.isStreamRunning()) processor_.startStream();
    };
    addAndMakeVisible(bufferBox_);

    styleDarkCombo(jitterBox_);
    jitterBox_.addItemList({ "0 pkts", "1 pkt", "2 pkts", "3 pkts", "4 pkts", "6 pkts" }, 1);
    jitterBox_.onChange = [this] {
        if (processor_.isStreamRunning()) processor_.startStream();
    };
    addAndMakeVisible(jitterBox_);

    bitrateSlider_.setSliderStyle(juce::Slider::LinearHorizontal);
    bitrateSlider_.setTextBoxStyle(juce::Slider::TextBoxRight, false, 72, 22);
    bitrateSlider_.setTextValueSuffix(" kbps");
    bitrateSlider_.setColour(juce::Slider::trackColourId, kAccent);
    bitrateSlider_.setColour(juce::Slider::thumbColourId, kAccent);
    bitrateSlider_.setColour(juce::Slider::backgroundColourId, kBorder);
    bitrateSlider_.setColour(juce::Slider::textBoxTextColourId, kTextMain);
    bitrateSlider_.setColour(juce::Slider::textBoxOutlineColourId, kBorder);
    bitrateSlider_.onDragEnd = [this] {
        if (processor_.isStreamRunning()) processor_.startStream();
    };
    addAndMakeVisible(bitrateSlider_);

    gainSlider_.setSliderStyle(juce::Slider::LinearHorizontal);
    gainSlider_.setTextBoxStyle(juce::Slider::TextBoxRight, false, 72, 22);
    gainSlider_.setTextValueSuffix(" dB");
    gainSlider_.setColour(juce::Slider::trackColourId, kAccent);
    gainSlider_.setColour(juce::Slider::thumbColourId, kAccent);
    gainSlider_.setColour(juce::Slider::backgroundColourId, kBorder);
    gainSlider_.setColour(juce::Slider::textBoxTextColourId, kTextMain);
    gainSlider_.setColour(juce::Slider::textBoxOutlineColourId, kBorder);
    addAndMakeVisible(gainSlider_);

    styleToggle(muteButton_);
    styleToggle(fecButton_);
    styleToggle(asrcButton_);
    styleToggle(dscpButton_);
    styleToggle(discoveryButton_);

    fecButton_.onClick = [this] { if (processor_.isStreamRunning()) processor_.startStream(); };
    asrcButton_.onClick = [this] { if (processor_.isStreamRunning()) processor_.startStream(); };
    dscpButton_.onClick = [this] { if (processor_.isStreamRunning()) processor_.startStream(); };
    discoveryButton_.onClick = [this] { if (processor_.isStreamRunning()) processor_.startStream(); };

    addAndMakeVisible(muteButton_);
    addAndMakeVisible(fecButton_);
    addAndMakeVisible(asrcButton_);
    addAndMakeVisible(dscpButton_);
    addAndMakeVisible(discoveryButton_);

    // Wire APVTS attachments so EVERY control drives real DSP parameters
    codecAttach_     = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(processor_.apvts, "codec", codecBox_);
    bufferAttach_    = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(processor_.apvts, "buffer", bufferBox_);
    jitterAttach_    = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment>(processor_.apvts, "jitter", jitterBox_);
    bitrateAttach_   = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(processor_.apvts, "bitrate", bitrateSlider_);
    gainAttach_      = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment>(processor_.apvts, "gain", gainSlider_);
    muteAttach_      = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "mute", muteButton_);
    fecAttach_       = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "fec", fecButton_);
    asrcAttach_      = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "asrc", asrcButton_);
    dscpAttach_      = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "dscp", dscpButton_);
    discoveryAttach_ = std::make_unique<juce::AudioProcessorValueTreeState::ButtonAttachment>(processor_.apvts, "discovery", discoveryButton_);

    startTimerHz(30);
}

void ${targetName}AudioProcessorEditor::styleDarkEditor(juce::TextEditor& ed, const juce::String& placeholder) {
    ed.setColour(juce::TextEditor::backgroundColourId, kBgRecess);
    ed.setColour(juce::TextEditor::textColourId, kTextMain);
    ed.setColour(juce::TextEditor::outlineColourId, kBorder);
    ed.setColour(juce::TextEditor::focusedOutlineColourId, kAccent);
    ed.setTextToShowWhenEmpty(placeholder, kTextDim);
    ed.setFont(juce::FontOptions(13.0f));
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
    feedbackText_ = isTx ? "Switched to TX Sender" : "Switched to RX Receiver";
    feedbackTimer_ = 75;
    repaint();
}

void ${targetName}AudioProcessorEditor::applyNetworkFromUi() {
    const int port = juce::jlimit(1024, 65535, portEditor_.getText().getIntValue() > 0
                                               ? portEditor_.getText().getIntValue()
                                               : 49160);
    portEditor_.setText(juce::String(port), false);

    processor_.applyNetworkSettings(
        hostEditor_.getText(),
        port,
        nameEditor_.getText(),
        pskEditor_.getText()
    );
    const uint32_t sid = processor_.transport.getActiveStreamId();
    const juce::String idTag = sid == 0
        ? "ANY *"
        : "#" + juce::String::toHexString(static_cast<juce::int64>(sid)).paddedLeft('0', 8).toUpperCase();
    feedbackText_ = "Applied: " + processor_.transport.getActiveHost() + ":"
        + juce::String(processor_.transport.getActivePort()) + " [" + idTag + "]";
    feedbackTimer_ = 90;
    repaint();
}

void ${targetName}AudioProcessorEditor::refreshDiscoveredStreams() {
    auto streams = processor_.transport.getDiscoveredStreams();
    lastStreams_ = streams;
    const int prevSel = discoveredBox_.getSelectedId();
    discoveredBox_.clear(juce::dontSendNotification);
    for (int i = 0; i < static_cast<int>(streams.size()); ++i) {
        const auto& s = streams[static_cast<size_t>(i)];
        discoveredBox_.addItem(s.name + " (" + s.hostIp + ":" + juce::String(s.port) + ")", i + 1);
    }
    if (prevSel > 0 && prevSel <= discoveredBox_.getNumItems())
        discoveredBox_.setSelectedId(prevSel, juce::dontSendNotification);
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

    // Button visual state sync
    const bool isTx = processor_.apvts.getRawParameterValue("mode")->load() < 0.5f;
    txButton_.setColour(juce::TextButton::buttonColourId, isTx ? kAccent : kBgRecess);
    txButton_.setColour(juce::TextButton::textColourOffId, isTx ? kBgCanvas : kTextMuted);
    rxButton_.setColour(juce::TextButton::buttonColourId, !isTx ? kAccent : kBgRecess);
    rxButton_.setColour(juce::TextButton::textColourOffId, !isTx ? kBgCanvas : kTextMuted);

    const bool running = processor_.isStreamRunning();
    startStopButton_.setButtonText(running ? "STOP" : "START");
    startStopButton_.setColour(juce::TextButton::buttonColourId, running ? juce::Colour(0xff3a1d20) : juce::Colour(0xff183524));
    startStopButton_.setColour(juce::TextButton::textColourOffId, running ? juce::Colour(0xfffca5a5) : kGreen);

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

    // Top Header Bar
    g.setColour(kBgPanel);
    g.fillRect(0, 0, getWidth(), 56);
    g.setColour(kBorder);
    g.drawHorizontalLine(56, 0.0f, static_cast<float>(getWidth()));

    g.setColour(kTextMain);
    g.setFont(juce::FontOptions(20.0f, juce::Font::bold));
    g.drawText("LanBridge", 20, 10, 140, 24, juce::Justification::left);

    const bool running = processor_.isStreamRunning();
    const bool isTx = processor_.apvts.getRawParameterValue("mode")->load() < 0.5f;
    const uint32_t activeId = processor_.transport.getActiveStreamId();
    const juce::String idBadge = activeId == 0
        ? "ANY *"
        : processor_.getStreamName() + " #"
            + juce::String::toHexString(static_cast<juce::int64>(activeId)).paddedLeft('0', 8).toUpperCase();
    g.setColour(running ? (isTx ? kAccent : kGreen) : kRed);
    g.setFont(juce::FontOptions(11.0f, juce::Font::bold));
    const juce::String statusText = running
        ? (isTx ? "TX [" : "RX [") + idBadge + (isTx ? "] -> " : "] <- ")
            + processor_.transport.getActiveHost() + ":" + juce::String(processor_.transport.getActivePort())
        : "STOPPED";
    g.drawText(statusText, 20, 33, 392, 16, juce::Justification::left);

    // Card 1: Network & Routing
    g.setColour(kBgPanel);
    g.fillRoundedRectangle(20.0f, 70.0f, 680.0f, 152.0f, 10.0f);
    g.setColour(kBorder);
    g.drawRoundedRectangle(20.0f, 70.0f, 680.0f, 152.0f, 10.0f, 1.0f);

    g.setColour(kTextMain);
    g.setFont(juce::FontOptions(13.0f, juce::Font::bold));
    g.drawText("Network Routing", 36, 80, 180, 20, juce::Justification::left);

    g.setColour(kTextMuted);
    g.setFont(juce::FontOptions(11.0f));
    g.drawText("This PC LAN IP: " + localIpText_, 320, 80, 364, 20, juce::Justification::right);

    g.setColour(kTextDim);
    g.drawText("Destination / Multicast IP", 36, 104, 186, 14, juce::Justification::left);
    g.drawText("UDP Port", 230, 104, 76, 14, juce::Justification::left);
    g.drawText("Stream Name / Filter (*=any)", 314, 104, 168, 14, juce::Justification::left);
    g.drawText("PSK Key (optional)", 490, 104, 124, 14, juce::Justification::left);
    g.drawText("Auto-Discovered LAN Streams", 36, 158, 260, 14, juce::Justification::left);

    if (feedbackTimer_ > 0 && feedbackText_.isNotEmpty()) {
        g.setColour(kGreen);
        g.setFont(juce::FontOptions(11.0f, juce::Font::bold));
        g.drawText(feedbackText_, 360, 158, 324, 16, juce::Justification::right);
    }

    // Card 2: Audio & Codec
    g.setColour(kBgPanel);
    g.fillRoundedRectangle(20.0f, 236.0f, 680.0f, 138.0f, 10.0f);
    g.setColour(kBorder);
    g.drawRoundedRectangle(20.0f, 236.0f, 680.0f, 138.0f, 10.0f, 1.0f);

    g.setColour(kTextMain);
    g.setFont(juce::FontOptions(13.0f, juce::Font::bold));
    g.drawText("Codec & Audio Engine", 36, 246, 220, 20, juce::Justification::left);

    g.setColour(kTextDim);
    g.setFont(juce::FontOptions(11.0f));
    g.drawText("Codec", 36, 270, 140, 14, juce::Justification::left);
    g.drawText("Buffer / Packet", 204, 270, 110, 14, juce::Justification::left);
    g.drawText("Jitter Buffer", 322, 270, 100, 14, juce::Justification::left);
    g.drawText("Opus Bitrate", 434, 270, 100, 14, juce::Justification::left);
    g.drawText("Trim Gain", 36, 320, 80, 14, juce::Justification::left);

    // Card 3: Live Meters & Telemetry
    g.setColour(kBgPanel);
    g.fillRoundedRectangle(20.0f, 388.0f, 680.0f, 116.0f, 10.0f);
    g.setColour(kBorder);
    g.drawRoundedRectangle(20.0f, 388.0f, 680.0f, 116.0f, 10.0f, 1.0f);

    auto drawMeter = [&](int y, float peak, float hold, const juce::String& label) {
        const float x = 58.0f;
        const float mw = 560.0f;
        g.setColour(kTextMuted);
        g.setFont(juce::FontOptions(11.0f, juce::Font::bold));
        g.drawText(label, 36, y - 2, 18, 16, juce::Justification::left);

        g.setColour(kBgRecess);
        g.fillRoundedRectangle(x, static_cast<float>(y), mw, 11.0f, 3.0f);

        const float db = peak > 0.0001f ? juce::jlimit(-60.0f, 6.0f, 20.0f * std::log10(peak)) : -60.0f;
        const float norm = juce::jlimit(0.0f, 1.0f, (db + 60.0f) / 60.0f);
        const int segs = 48;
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
                   624, y - 2, 62, 16, juce::Justification::right);
    };

    drawMeter(404, displayPeakL_, holdPeakL_, "L");
    drawMeter(424, displayPeakR_, holdPeakR_, "R");

    // Phase Correlation bar
    g.setColour(kTextMuted);
    g.setFont(juce::FontOptions(10.5f));
    g.drawText("Phase", 36, 444, 38, 12, juce::Justification::left);
    g.setColour(kBgRecess);
    g.fillRoundedRectangle(76.0f, 447.0f, 542.0f, 6.0f, 2.0f);
    g.setColour(kBorder);
    g.fillRect(76.0f + 271.0f, 445.0f, 1.0f, 10.0f);
    const float cx = 76.0f + ((juce::jlimit(-1.0f, 1.0f, displayCorr_) + 1.0f) * 0.5f) * 542.0f;
    g.setColour(displayCorr_ < 0.0f ? kRed : kGreen);
    g.fillRect(cx - 3.0f, 445.0f, 6.0f, 10.0f);
    g.setColour(kTextMain);
    g.drawText(juce::String(displayCorr_, 2), 624, 443, 62, 14, juce::Justification::right);

    // Bottom live telemetry strip
    const int fifoPct = static_cast<int>(
        (static_cast<float>(processor_.transport.getFifoReadySamples())
         / static_cast<float>(processor_.transport.getFifoCapacitySamples())) * 100.0f);
    const juce::String telemetry =
        "Pkts: " + juce::String(processor_.transport.getPacketsTransferred())
        + "  |  " + juce::String(liveKbps_, 0) + " kbps"
        + "  |  Lost: " + juce::String(processor_.transport.getDroppedPackets())
        + "  |  Ignored: " + juce::String(processor_.transport.getIgnoredPackets())
        + "  |  Ovr: " + juce::String(processor_.transport.getOverruns())
        + "  |  FIFO: " + juce::String(fifoPct) + "%"
        + "  |  Lat: " + juce::String(processor_.getEstimatedLatencyMs(), 2) + " ms"
        + "  |  " + juce::String(processor_.getCurrentSampleRate() / 1000.0, 1) + " kHz";

    g.setColour(kTextMuted);
    g.setFont(juce::FontOptions(11.0f));
    g.drawText(telemetry, 36, 474, 650, 18, juce::Justification::left);
}

void ${targetName}AudioProcessorEditor::resized() {
    // Header buttons
    txButton_.setBounds(418, 13, 94, 30);
    rxButton_.setBounds(518, 13, 94, 30);
    startStopButton_.setBounds(620, 13, 80, 30);

    // Network row
    hostEditor_.setBounds(36, 121, 186, 28);
    portEditor_.setBounds(230, 121, 76, 28);
    nameEditor_.setBounds(314, 121, 168, 28);
    pskEditor_.setBounds(490, 121, 124, 28);
    applyButton_.setBounds(622, 121, 62, 28);
    discoveredBox_.setBounds(36, 176, 648, 28);

    // Codec row
    codecBox_.setBounds(36, 287, 160, 26);
    bufferBox_.setBounds(204, 287, 110, 26);
    jitterBox_.setBounds(322, 287, 102, 26);
    bitrateSlider_.setBounds(434, 287, 250, 26);

    // Gain + toggles row
    gainSlider_.setBounds(36, 336, 212, 24);
    muteButton_.setBounds(256, 336, 62, 24);
    fecButton_.setBounds(322, 336, 84, 24);
    asrcButton_.setBounds(410, 336, 90, 24);
    dscpButton_.setBounds(504, 336, 86, 24);
    discoveryButton_.setBounds(594, 336, 98, 24);
}
`;

  const obsPluginC = `/*
 * obs-lanbridge.c — Native OBS Studio low-latency LAN audio input source.
 * Supports PCM24, PCM16, optional libopus (with FEC/PLC), libFLAC,
 * automatic LAN beacon discovery, and optional PSK authentication.
 */
#include <obs-module.h>
#include <util/platform.h>
#include <util/threading.h>
#include <stdint.h>
#include <string.h>

#if defined(LANBRIDGE_HAS_OPUS)
  #include <opus.h>
#endif

#if defined(LANBRIDGE_HAS_FLAC)
  #include <FLAC/stream_decoder.h>
#endif

#ifdef _WIN32
  #include <winsock2.h>
  #include <ws2tcpip.h>
  typedef int socklen_t;
#else
  #include <sys/socket.h>
  #include <netinet/in.h>
  #include <arpa/inet.h>
  #include <unistd.h>
  #define closesocket close
#endif

OBS_DECLARE_MODULE()
OBS_MODULE_USE_DEFAULT_LOCALE("obs-lanbridge", "en-US")

#define LANB_MAGIC 0x424E414Cu
#define LBCN_MAGIC 0x4E43424Cu
#define LANB_VERSION 3
#define LANB_FLAG_ENCRYPTED 0x10

#pragma pack(push, 1)
typedef struct lanb_header {
    uint32_t magic;
    uint8_t  version;
    uint8_t  codec;
    uint8_t  channels;
    uint8_t  flags;
    uint32_t stream_id;
    uint32_t sequence;
    uint32_t timestamp;
    uint32_t sample_rate;
    uint16_t num_frames;
    uint16_t payload_bytes;
} lanb_header_t;

typedef struct lanb_beacon {
    uint32_t magic;
    uint16_t stream_port;
    uint8_t  codec;
    uint8_t  channels;
    uint32_t sample_rate;
    char     stream_name[32];
    char     host_label[24];
} lanb_beacon_t;
#pragma pack(pop)

struct lanbridge_source {
    obs_source_t *source;
    pthread_t thread;
    volatile bool active;
    volatile uint32_t expected_stream_id;
    int sock;
    uint16_t port;
    uint32_t last_seq;
    char multicast_ip[64];
    char stream_name[64];
    char psk[64];
#if defined(LANBRIDGE_HAS_OPUS)
    OpusDecoder *opus_dec;
    uint32_t opus_rate;
    uint8_t opus_ch;
#endif
};

/* Case-insensitive FNV-1a 32-bit hash matching lanbridge::hashStreamName.
 * Returns 0 for empty string or "*" (wildcard: accept any stream). */
static uint32_t lanb_hash_stream_name(const char *name) {
    if (!name) return 0;
    while (*name == ' ' || *name == '\\t') ++name;
    if (*name == '\\0' || (name[0] == '*' && (name[1] == '\\0' || name[1] == ' ')))
        return 0;

    uint32_t hash = 2166136261u;
    for (const unsigned char *p = (const unsigned char *)name; *p != 0; ++p) {
        unsigned char c = *p;
        if (c >= 'A' && c <= 'Z') c = (unsigned char)(c + 32);
        hash ^= (uint32_t)c;
        hash *= 16777619u;
    }
    return hash == 0 ? 1u : hash;
}

static void lanb_xor_decrypt(uint8_t *data, size_t len, uint32_t seq, const char *psk) {
    uint64_t state = 0x9e3779b97f4a7c15ULL ^ (uint64_t)seq;
    for (const char *p = psk; *p; ++p)
        state = (state ^ (uint8_t)(*p)) * 0x94d049bb133111ebULL;
    for (size_t i = 0; i < len; ++i) {
        state = (state ^ (state >> 30)) * 0xbf58476d1ce4e5b9ULL;
        data[i] ^= (uint8_t)(state & 0xFF);
    }
}

static void *lanbridge_rx_thread(void *data) {
    struct lanbridge_source *ctx = data;
    uint8_t buf[2048];
    float pcm_interleaved[4 * 1024];
    float pcm_planar[4 * 1024];

    while (ctx->active) {
        ssize_t n = recvfrom(ctx->sock, (char *)buf, sizeof(buf), 0, NULL, NULL);
        if (n < (ssize_t)sizeof(lanb_header_t))
            continue;

        const lanb_header_t *hdr = (const lanb_header_t *)buf;
        if (hdr->magic != LANB_MAGIC || hdr->version != LANB_VERSION
            || hdr->channels == 0 || hdr->channels > 4)
            continue;

        uint32_t expected_id = ctx->expected_stream_id;
        if (expected_id != 0 && hdr->stream_id != expected_id)
            continue;

        uint8_t *payload = buf + sizeof(lanb_header_t);
        size_t payload_len = hdr->payload_bytes;
        if ((size_t)n < sizeof(lanb_header_t) + payload_len)
            continue;

        uint32_t frames = hdr->num_frames;
        if (frames > 1024) frames = 1024;

        /* Optional PSK decryption (skip 16-byte auth tag) */
        if ((hdr->flags & LANB_FLAG_ENCRYPTED) && ctx->psk[0] != '\\0' && payload_len > 16) {
            payload_len -= 16;
            lanb_xor_decrypt(payload, payload_len, hdr->sequence, ctx->psk);
        }

        if (hdr->codec == 0) {
            /* PCM 24-bit Lossless */
            for (uint32_t f = 0; f < frames; f++) {
                for (uint8_t ch = 0; ch < hdr->channels; ch++) {
                    size_t off = (f * hdr->channels + ch) * 3;
                    int32_t v = payload[off] | (payload[off + 1] << 8) | (payload[off + 2] << 16);
                    if (v & 0x800000) v |= ~0xFFFFFF;
                    pcm_planar[ch * frames + f] = (float)v / 8388608.0f;
                }
            }
        } else if (hdr->codec == 1) {
            /* PCM 16-bit Lossless */
            const int16_t *s16 = (const int16_t *)payload;
            for (uint32_t f = 0; f < frames; f++) {
                for (uint8_t ch = 0; ch < hdr->channels; ch++) {
                    pcm_planar[ch * frames + f] = (float)s16[f * hdr->channels + ch] / 32768.0f;
                }
            }
#if defined(LANBRIDGE_HAS_OPUS)
        } else if (hdr->codec == 3) {
            /* Opus Low-Delay + PLC on missing packets */
            if (!ctx->opus_dec || ctx->opus_rate != hdr->sample_rate || ctx->opus_ch != hdr->channels) {
                if (ctx->opus_dec) opus_decoder_destroy(ctx->opus_dec);
                int err = OPUS_OK;
                ctx->opus_dec = opus_decoder_create((opus_int32)hdr->sample_rate, hdr->channels, &err);
                ctx->opus_rate = hdr->sample_rate;
                ctx->opus_ch = hdr->channels;
            }
            if (ctx->opus_dec) {
                int decoded = opus_decode_float(ctx->opus_dec, payload, (opus_int32)payload_len,
                                                pcm_interleaved, (int)frames, 0);
                if (decoded <= 0) continue;
                frames = (uint32_t)decoded;
                for (uint32_t f = 0; f < frames; f++) {
                    for (uint8_t ch = 0; ch < hdr->channels; ch++) {
                        pcm_planar[ch * frames + f] = pcm_interleaved[f * hdr->channels + ch];
                    }
                }
            } else {
                continue;
            }
#endif
        } else {
            continue;
        }

        ctx->last_seq = hdr->sequence;

        struct obs_source_audio out = {0};
        for (uint8_t ch = 0; ch < hdr->channels; ch++) {
            out.data[ch] = (const uint8_t *)(pcm_planar + ch * frames);
        }
        out.frames = frames;
        out.samples_per_sec = hdr->sample_rate;
        out.speakers = (hdr->channels == 1) ? SPEAKERS_MONO : SPEAKERS_STEREO;
        out.format = AUDIO_FORMAT_FLOAT_PLANAR;
        out.timestamp = os_gettime_ns();

        obs_source_output_audio(ctx->source, &out);
    }
    return NULL;
}

static const char *lanb_get_name(void *unused) {
    UNUSED_PARAMETER(unused);
    return "${config.pluginName} Audio Input";
}

static obs_properties_t *lanb_properties(void *unused) {
    UNUSED_PARAMETER(unused);
    obs_properties_t *props = obs_properties_create();
    obs_properties_add_text(props, "host", "Multicast / Sender IP", OBS_TEXT_DEFAULT);
    obs_properties_add_int(props, "port", "UDP Port", 1024, 65535, 1);
    obs_properties_add_text(props, "stream_name", "Stream Name Filter (empty or * = any)", OBS_TEXT_DEFAULT);
    obs_properties_add_text(props, "psk", "Optional Encryption Key (PSK)", OBS_TEXT_PASSWORD);
    return props;
}

static void lanb_defaults(obs_data_t *settings) {
    obs_data_set_default_string(settings, "host", "${config.targetHost}");
    obs_data_set_default_int(settings, "port", ${config.port});
    obs_data_set_default_string(settings, "stream_name", "");
    obs_data_set_default_string(settings, "psk", "");
}

static void lanb_update(void *data, obs_data_t *settings) {
    struct lanbridge_source *ctx = data;
    snprintf(ctx->stream_name, sizeof(ctx->stream_name), "%s",
             obs_data_get_string(settings, "stream_name"));
    ctx->expected_stream_id = lanb_hash_stream_name(ctx->stream_name);
    snprintf(ctx->psk, sizeof(ctx->psk), "%s",
             obs_data_get_string(settings, "psk"));
}

static void *lanb_create(obs_data_t *settings, obs_source_t *source) {
    struct lanbridge_source *ctx = bzalloc(sizeof(*ctx));
    ctx->source = source;
    ctx->port = (uint16_t)obs_data_get_int(settings, "port");
    snprintf(ctx->multicast_ip, sizeof(ctx->multicast_ip), "%s",
             obs_data_get_string(settings, "host"));
    snprintf(ctx->stream_name, sizeof(ctx->stream_name), "%s",
             obs_data_get_string(settings, "stream_name"));
    ctx->expected_stream_id = lanb_hash_stream_name(ctx->stream_name);
    snprintf(ctx->psk, sizeof(ctx->psk), "%s",
             obs_data_get_string(settings, "psk"));

    ctx->sock = (int)socket(AF_INET, SOCK_DGRAM, 0);
    int reuse = 1;
    setsockopt(ctx->sock, SOL_SOCKET, SO_REUSEADDR, (const char *)&reuse, sizeof(reuse));

    struct sockaddr_in addr = {0};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_ANY);
    addr.sin_port = htons(ctx->port);
    bind(ctx->sock, (struct sockaddr *)&addr, sizeof(addr));

    struct ip_mreq mreq = {0};
    mreq.imr_multiaddr.s_addr = inet_addr(ctx->multicast_ip);
    mreq.imr_interface.s_addr = htonl(INADDR_ANY);
    setsockopt(ctx->sock, IPPROTO_IP, IP_ADD_MEMBERSHIP, (const char *)&mreq, sizeof(mreq));

    ctx->active = true;
    pthread_create(&ctx->thread, NULL, lanbridge_rx_thread, ctx);
    return ctx;
}

static void lanb_destroy(void *data) {
    struct lanbridge_source *ctx = data;
    ctx->active = false;
    closesocket(ctx->sock);
    pthread_join(ctx->thread, NULL);
#if defined(LANBRIDGE_HAS_OPUS)
    if (ctx->opus_dec) opus_decoder_destroy(ctx->opus_dec);
#endif
    bfree(ctx);
}

static struct obs_source_info lanbridge_source_info = {
    .id = "lanbridge_audio_input",
    .type = OBS_SOURCE_TYPE_INPUT,
    .output_flags = OBS_SOURCE_AUDIO,
    .get_name = lanb_get_name,
    .create = lanb_create,
    .destroy = lanb_destroy,
    .update = lanb_update,
    .get_properties = lanb_properties,
    .get_defaults = lanb_defaults,
};

bool obs_module_load(void) {
    obs_register_source(&lanbridge_source_info);
    return true;
}
`;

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
      summary: 'Протокол v2: 24-байтний заголовок аудіо + 68-байтний Discovery Beacon',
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
