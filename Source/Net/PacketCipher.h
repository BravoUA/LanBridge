#pragma once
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
            for (const char* p = key; *p != '\0'; ++p) {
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
