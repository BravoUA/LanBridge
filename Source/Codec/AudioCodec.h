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
    uint8_t adpcmPrevStep_[4] = { 0, 0, 0, 0 };

    void releaseHandles() noexcept;
};

} // namespace lanbridge
