#include "AudioCodec.h"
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
