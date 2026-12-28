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
    current_.channels = static_cast<uint8_t>((std::max)(1, (std::min)(4, static_cast<int>(settings.channels))));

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
    if (interleavedOut == nullptr || maxFrames <= 0 || channels == 0 || channels > 8)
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
