#pragma once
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
