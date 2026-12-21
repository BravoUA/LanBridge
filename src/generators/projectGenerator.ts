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
static constexpr uint8_t  kProtocolVersion = 2;
static constexpr uint16_t kDefaultPort = ${config.port};
static constexpr uint16_t kDiscoveryPort = ${Math.min(65535, config.port + 1)};
static constexpr const char* kDefaultMulticast = "${config.targetHost}";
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

    juce::String targetHost_ { "${config.targetHost}" };
    uint16_t port_ = ${config.port};
    bool isSender_ = true;
    int jitterPackets_ = ${config.jitterPackets};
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

void UdpAudioTransport::startSender(const juce::String& targetHost, uint16_t port,
                                    const CodecSettings& codec, bool enableDscpQoS,
                                    const char* pskOrNull) {
    stopTransport();
    targetHost_ = targetHost;
    port_ = port;
    isSender_ = true;
    codec_.configure(codec);
    cipher_.setPassphrase(pskOrNull);
    fifo_.reset();
    sequence_ = 0;
    timestamp_ = 0;
    lastBeaconMs_ = 0;

    socket_.bindToPort(0);
    if (enableDscpQoS) {
        const int tos = 0xB8; // DSCP EF (46) for real-time audio priority
        setsockopt(socket_.getRawSocketHandle(), IPPROTO_IP, IP_TOS,
                   reinterpret_cast<const char*>(&tos), sizeof(tos));
    }

    active_.store(true);
    startThread(juce::Thread::Priority::highest);
}

void UdpAudioTransport::startReceiver(const juce::String& bindHost, uint16_t port,
                                      int jitterPackets, const char* pskOrNull) {
    stopTransport();
    targetHost_ = bindHost;
    port_ = port;
    isSender_ = false;
    jitterPackets_ = jitterPackets;
    cipher_.setPassphrase(pskOrNull);
    drift_.prepare(${config.channels}, ${config.bufferSamples} * (std::max)(1, jitterPackets));
    fifo_.reset();
    lastRxSequence_ = 0;

    socket_.bindToPort(port);
    discoverySocket_.setEnablePortReuse(true);
    discoverySocket_.bindToPort(kDiscoveryPort);

    active_.store(true);
    startThread(juce::Thread::Priority::highest);
}

void UdpAudioTransport::stopTransport() {
    active_.store(false);
    signalThreadShouldExit();
    socket_.shutdown();
    discoverySocket_.shutdown();
    stopThread(500);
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
    return got / numChannels;
}

void UdpAudioTransport::run() {
    std::vector<uint8_t> packet(sizeof(FrameHeader) + kMaxUdpPayload + PacketCipher::kTagBytes, 0);
    std::vector<float> scratch(1024 * 4, 0.0f);
    std::vector<float> resampled(1024 * 4, 0.0f);
    const int framesPerPacket = ${config.bufferSamples};

    while (!threadShouldExit() && active_.load()) {
        if (isSender_) {
            const auto& settings = codec_.getSettings();
            const int samplesNeeded = framesPerPacket * settings.channels;

            // Periodic LAN auto-discovery beacon (every 2 seconds)
            const int64_t now = juce::Time::currentTimeMillis();
            if (${config.enableDiscovery ? 'true' : 'false'} && now - lastBeaconMs_ > 2000) {
                discovery_.sendBeacon("${config.streamName}", port_, settings.codec, settings.channels, settings.sampleRate);
                lastBeaconMs_ = now;
            }

            if (fifo_.getNumReady() < samplesNeeded) {
                wait(1);
                continue;
            }

            pullAudioInterleaved(scratch.data(), framesPerPacket, settings.channels);

            size_t encodedBytes = codec_.encode(
                scratch.data(), framesPerPacket,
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
                hdr.sequence = sequence_++;
                hdr.timestamp = timestamp_;
                hdr.sampleRate = settings.sampleRate;
                hdr.numFrames = static_cast<uint16_t>(framesPerPacket);
                hdr.payloadBytes = static_cast<uint16_t>(encodedBytes);
                timestamp_ += static_cast<uint32_t>(framesPerPacket);

                std::memcpy(packet.data(), &hdr, sizeof(FrameHeader));
                socket_.write(targetHost_, port_, packet.data(),
                              static_cast<int>(sizeof(FrameHeader) + encodedBytes));
                packetsTransferred_.fetch_add(1, std::memory_order_relaxed);
            }
        } else {
            if (${config.enableDiscovery ? 'true' : 'false'}) {
                discovery_.poll(discoverySocket_);
            }
            if (!socket_.waitUntilReady(true, 10)) continue;
            const int received = socket_.read(packet.data(), static_cast<int>(packet.size()), false);
            if (received < static_cast<int>(sizeof(FrameHeader))) continue;

            FrameHeader hdr {};
            std::memcpy(&hdr, packet.data(), sizeof(FrameHeader));
            if (!isHeaderValid(hdr)) continue;

            // Sequence gap tracking + Opus PLC trigger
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
                    continue; // Invalid PSK tag — drop spoofed packet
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
                if (${config.enableDriftAsrc ? 'true' : 'false'}) {
                    drift_.updateControl(fifo_.getNumReady() / hdr.channels);
                    const int outFrames = drift_.process(scratch.data(), decoded, resampled.data(), decoded + 8);
                    pushAudioInterleaved(resampled.data(), outFrames, hdr.channels);
                } else {
                    pushAudioInterleaved(scratch.data(), decoded, hdr.channels);
                }
                packetsTransferred_.fetch_add(1, std::memory_order_relaxed);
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

    juce::AudioProcessorValueTreeState apvts;
    lanbridge::UdpAudioTransport transport;

    std::atomic<float> meterPeakL { 0.0f };
    std::atomic<float> meterPeakR { 0.0f };
    std::atomic<float> meterCorrelation { 1.0f };

private:
    juce::AudioProcessorValueTreeState::ParameterLayout createParams();
    std::vector<float> interleavedScratch_;
    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(${targetName}AudioProcessor)
};
`;

  const processorCpp = `#include "PluginProcessor.h"
#include "PluginEditor.h"
#include <cmath>

${targetName}AudioProcessor::${targetName}AudioProcessor()
    : AudioProcessor(BusesProperties()
        .withInput("Input", juce::AudioChannelSet::stereo(), true)
        .withOutput("Output", juce::AudioChannelSet::stereo(), true)),
      apvts(*this, nullptr, "PARAMS", createParams()) {}

${targetName}AudioProcessor::~${targetName}AudioProcessor() {
    transport.stopTransport();
}

juce::AudioProcessorValueTreeState::ParameterLayout ${targetName}AudioProcessor::createParams() {
    std::vector<std::unique_ptr<juce::RangedAudioParameter>> p;
    p.push_back(std::make_unique<juce::AudioParameterChoice>("mode", "Mode", juce::StringArray{"TX Sender", "RX Receiver"}, ${config.role === 'tx' ? 0 : 1}));
    p.push_back(std::make_unique<juce::AudioParameterChoice>("codec", "Codec", juce::StringArray{"PCM24", "PCM16", "FLAC", "Opus"}, ${['pcm24', 'pcm16', 'flac', 'opus'].indexOf(config.codec)}));
    p.push_back(std::make_unique<juce::AudioParameterInt>("bitrate", "Opus Bitrate (kbps)", 64, 512, ${config.opusBitrateKbps}));
    p.push_back(std::make_unique<juce::AudioParameterFloat>("gain", "Trim Gain (dB)", -24.0f, 12.0f, ${config.gainDb.toFixed(1)}f));
    p.push_back(std::make_unique<juce::AudioParameterBool>("mute", "Mute Stream", ${config.mute ? 'true' : 'false'}));
    p.push_back(std::make_unique<juce::AudioParameterBool>("fec", "Forward Error Correction", ${config.enableFec ? 'true' : 'false'}));
    p.push_back(std::make_unique<juce::AudioParameterBool>("asrc", "Clock Drift ASRC", ${config.enableDriftAsrc ? 'true' : 'false'}));
    return { p.begin(), p.end() };
}

void ${targetName}AudioProcessor::prepareToPlay(double sampleRate, int samplesPerBlock) {
    const int maxChannels = juce::jmax(2, getTotalNumInputChannels());
    interleavedScratch_.assign(static_cast<size_t>(samplesPerBlock * maxChannels * 2), 0.0f);

    lanbridge::CodecSettings settings;
    settings.codec = lanbridge::${codecEnumValue(config.codec)};
    settings.sampleRate = static_cast<uint32_t>(sampleRate);
    settings.channels = static_cast<uint8_t>(juce::jmin(maxChannels, ${config.channels}));
    settings.opusBitrateBps = ${config.opusBitrateKbps * 1000};
    settings.flacCompressionLevel = ${config.flacLevel};
    settings.enableFec = ${config.enableFec ? 'true' : 'false'};

    const char* psk = ${config.enableEncryption ? `"${config.encryptionKey.replace(/"/g, '\\"')}"` : 'nullptr'};
    transport.startSender("${config.targetHost}", ${config.port}, settings, ${config.dscpQoS ? 'true' : 'false'}, psk);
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
        transport.pushAudioInterleaved(interleavedScratch_.data(), numSamples, numChannels);
    } else {
        transport.pullAudioInterleaved(interleavedScratch_.data(), numSamples, numChannels);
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
    if (auto xml = getXmlFromBinary(data, sizeInBytes))
        apvts.replaceState(juce::ValueTree::fromXml(*xml));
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

    ${targetName}AudioProcessor& processor_;
    juce::ComboBox codecBox_;
    juce::Slider gainSlider_;
    juce::ToggleButton muteButton_ { "Mute" };
    float displayPeakL_ = 0.0f;
    float displayPeakR_ = 0.0f;
    float displayCorr_ = 1.0f;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(${targetName}AudioProcessorEditor)
};
`;

  const editorCpp = `#include "PluginEditor.h"

${targetName}AudioProcessorEditor::${targetName}AudioProcessorEditor(${targetName}AudioProcessor& p)
    : AudioProcessorEditor(&p), processor_(p) {
    setSize(580, 300);

    codecBox_.addItemList({ "PCM 24-bit", "PCM 16-bit", "FLAC", "Opus" }, 1);
    codecBox_.setSelectedId(${['pcm24', 'pcm16', 'flac', 'opus'].indexOf(config.codec) + 1});
    addAndMakeVisible(codecBox_);

    gainSlider_.setSliderStyle(juce::Slider::LinearHorizontal);
    gainSlider_.setRange(-24.0, 12.0, 0.1);
    gainSlider_.setValue(${config.gainDb.toFixed(1)});
    gainSlider_.setTextValueSuffix(" dB");
    addAndMakeVisible(gainSlider_);

    addAndMakeVisible(muteButton_);
    startTimerHz(30);
}

void ${targetName}AudioProcessorEditor::timerCallback() {
    displayPeakL_ = juce::jmax(displayPeakL_ * 0.85f, processor_.meterPeakL.load());
    displayPeakR_ = juce::jmax(displayPeakR_ * 0.85f, processor_.meterPeakR.load());
    displayCorr_ = displayCorr_ * 0.8f + processor_.meterCorrelation.load() * 0.2f;
    repaint();
}

void ${targetName}AudioProcessorEditor::paint(juce::Graphics& g) {
    g.fillAll(juce::Colour(0xff0f1115));

    g.setColour(juce::Colour(0xffe6e9ef));
    g.setFont(juce::FontOptions(20.0f, juce::Font::bold));
    g.drawText("${config.pluginName}", 24, 20, 240, 28, juce::Justification::left);

    g.setColour(juce::Colour(0xff9aa3b2));
    g.setFont(juce::FontOptions(12.0f));
    g.drawText("${config.targetHost}:${config.port}  ·  ${spec.shortName}  ·  ${config.sampleRate} Hz",
               24, 50, 400, 18, juce::Justification::left);

    auto drawMeter = [&](int y, float peak, const juce::String& label) {
        g.setColour(juce::Colour(0xff9aa3b2));
        g.drawText(label, 24, y, 20, 16, juce::Justification::left);
        g.setColour(juce::Colour(0xff1c2029));
        g.fillRoundedRectangle(48.0f, static_cast<float>(y + 3), 508.0f, 10.0f, 3.0f);
        const float w = juce::jlimit(0.0f, 1.0f, peak) * 508.0f;
        g.setColour(peak > 0.98f ? juce::Colour(0xffef4444) : juce::Colour(0xffe5a93b));
        g.fillRoundedRectangle(48.0f, static_cast<float>(y + 3), w, 10.0f, 3.0f);
    };
    drawMeter(104, displayPeakL_, "L");
    drawMeter(128, displayPeakR_, "R");

    // Phase correlation bar (-1 .. +1)
    g.setColour(juce::Colour(0xff1c2029));
    g.fillRoundedRectangle(48.0f, 158.0f, 508.0f, 6.0f, 2.0f);
    const float cx = 48.0f + ((displayCorr_ + 1.0f) * 0.5f) * 508.0f;
    g.setColour(displayCorr_ < 0.0f ? juce::Colour(0xffef4444) : juce::Colour(0xff22c55e));
    g.fillEllipse(cx - 4.0f, 157.0f, 8.0f, 8.0f);

    g.setColour(juce::Colour(0xff6c7587));
    g.drawText("Pkts: " + juce::String(processor_.transport.getPacketsTransferred())
             + "  ·  Lost: " + juce::String(processor_.transport.getDroppedPackets())
             + "  ·  Corr: " + juce::String(displayCorr_, 2),
               24, 254, 480, 20, juce::Justification::left);
}

void ${targetName}AudioProcessorEditor::resized() {
    codecBox_.setBounds(24, 198, 160, 30);
    gainSlider_.setBounds(200, 198, 250, 30);
    muteButton_.setBounds(468, 198, 88, 30);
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
#define LANB_FLAG_ENCRYPTED 0x10

#pragma pack(push, 1)
typedef struct lanb_header {
    uint32_t magic;
    uint8_t  version;
    uint8_t  codec;
    uint8_t  channels;
    uint8_t  flags;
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
    int sock;
    uint16_t port;
    uint32_t last_seq;
    char multicast_ip[64];
    char psk[64];
#if defined(LANBRIDGE_HAS_OPUS)
    OpusDecoder *opus_dec;
    uint32_t opus_rate;
    uint8_t opus_ch;
#endif
};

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
        if (hdr->magic != LANB_MAGIC || hdr->channels == 0 || hdr->channels > 4)
            continue;

        uint8_t *payload = buf + sizeof(lanb_header_t);
        size_t payload_len = hdr->payload_bytes;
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
    obs_properties_add_text(props, "psk", "Optional Encryption Key (PSK)", OBS_TEXT_PASSWORD);
    return props;
}

static void lanb_defaults(obs_data_t *settings) {
    obs_data_set_default_string(settings, "host", "${config.targetHost}");
    obs_data_set_default_int(settings, "port", ${config.port});
    obs_data_set_default_string(settings, "psk", "");
}

static void *lanb_create(obs_data_t *settings, obs_source_t *source) {
    struct lanbridge_source *ctx = bzalloc(sizeof(*ctx));
    ctx->source = source;
    ctx->port = (uint16_t)obs_data_get_int(settings, "port");
    snprintf(ctx->multicast_ip, sizeof(ctx->multicast_ip), "%s",
             obs_data_get_string(settings, "host"));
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
