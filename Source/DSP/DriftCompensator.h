#pragma once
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
