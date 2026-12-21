#pragma once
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
