#include "AudioCodec.h"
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
