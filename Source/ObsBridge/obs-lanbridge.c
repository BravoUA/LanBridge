/*
 * obs-lanbridge.c — Standalone native OBS Studio low-latency LAN audio input source.
 * Protocol v3 (28-byte header): supports Stream Name (FNV-1a ID) filtering,
 * exact PacketCipher PSK decryption & tag verification, PCM24, PCM16, optional
 * Opus low-delay + PLC, multicast & unicast UDP, and live host/port/filter updates.
 */
#include <obs-module.h>
#include <util/platform.h>
#include <stdint.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if defined(LANBRIDGE_HAS_OPUS)
  #include <opus.h>
#endif

#ifdef _WIN32
  #ifndef WIN32_LEAN_AND_MEAN
    #define WIN32_LEAN_AND_MEAN
  #endif
  #include <winsock2.h>
  #include <ws2tcpip.h>
  #include <iphlpapi.h>
  #include <windows.h>
  #ifdef _MSC_VER
    #pragma comment(lib, "iphlpapi.lib")
  #endif
  typedef int lanb_socklen_t;
  typedef int lanb_ssize_t;
  typedef SOCKET lanb_socket_t;
  #define LANB_INVALID_SOCK INVALID_SOCKET
  #define lanb_close_sock closesocket
#else
  #include <sys/socket.h>
  #include <sys/time.h>
  #include <netinet/in.h>
  #include <arpa/inet.h>
  #include <ifaddrs.h>
  #include <pthread.h>
  #include <unistd.h>
  typedef socklen_t lanb_socklen_t;
  typedef ssize_t lanb_ssize_t;
  typedef int lanb_socket_t;
  #define LANB_INVALID_SOCK (-1)
  #define lanb_close_sock close
#endif

OBS_DECLARE_MODULE()
OBS_MODULE_USE_DEFAULT_LOCALE("obs-lanbridge", "en-US")

const char *obs_module_description(void) {
    return "BravoUA LanBridge low-latency LAN audio receiver (PCM24 / PCM16 / Opus / ADPCM / mu-law, Stream Name filter, PSK).";
}

#define LANB_MAGIC          0x424E414Cu
#define LANB_VERSION        3
#define LANB_FLAG_ENCRYPTED 0x10
#define LANB_TAG_BYTES      16
#define LANB_MAX_PAYLOAD    1460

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
#pragma pack(pop)

struct lanbridge_source {
    obs_source_t *source;
#ifdef _WIN32
    HANDLE thread;
    bool wsa_started;
#else
    pthread_t thread;
#endif
    bool thread_started;
    volatile bool active;
    volatile uint32_t expected_stream_id;
    volatile bool enc_enabled;
    volatile uint64_t key0;
    volatile uint64_t key1;
    lanb_socket_t sock;
    uint16_t port;
    uint32_t last_seq;
    bool has_last_seq;
    char multicast_ip[64];
    char stream_name[64];
    char psk[128];
#if defined(LANBRIDGE_HAS_OPUS)
    OpusDecoder *opus_dec;
    uint32_t opus_rate;
    uint8_t opus_ch;
#endif
};

static void lanb_copy_trimmed(char *dst, size_t dst_size, const char *src) {
    if (!dst || dst_size == 0) return;
    dst[0] = '\0';
    if (!src) return;
    while (*src == ' ' || *src == '\t' || *src == '\r' || *src == '\n') ++src;
    size_t len = strlen(src);
    while (len > 0 && (src[len - 1] == ' ' || src[len - 1] == '\t'
                       || src[len - 1] == '\r' || src[len - 1] == '\n')) {
        --len;
    }
    if (len >= dst_size) len = dst_size - 1;
    memcpy(dst, src, len);
    dst[len] = '\0';
}

/* Case-insensitive FNV-1a 32-bit hash matching lanbridge::hashStreamName.
 * Returns 0 for empty string or "*" (wildcard: accept any stream). */
static uint32_t lanb_hash_stream_name(const char *name) {
    if (!name) return 0;
    while (*name == ' ' || *name == '\t') ++name;
    if (*name == '\0' || (name[0] == '*' && (name[1] == '\0' || name[1] == ' ')))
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

static bool lanb_is_multicast_ip(const char *ip) {
    if (!ip) return false;
    int first = atoi(ip);
    return first >= 224 && first <= 239;
}

/* Exact match of lanbridge::PacketCipher (splitmix64 stream + 16-byte tag) */
static uint64_t lanb_splitmix64(uint64_t *x) {
    uint64_t z = (*x += 0x9e3779b97f4a7c15ULL);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
    z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
    return z ^ (z >> 31);
}

static void lanb_derive_keys(const char *psk, uint64_t *k0, uint64_t *k1, bool *enabled) {
    uint64_t h1 = 0x9e3779b97f4a7c15ULL;
    uint64_t h2 = 0xbf58476d1ce4e5b9ULL;
    if (psk && psk[0] != '\0') {
        for (const unsigned char *p = (const unsigned char *)psk; *p != 0; ++p) {
            h1 = (h1 ^ (uint64_t)(*p)) * 0x94d049bb133111ebULL;
            h2 = (h2 ^ (uint64_t)(*p + 0x37)) * 0xd6e8feb86659fd93ULL;
        }
        *enabled = true;
    } else {
        *enabled = false;
    }
    *k0 = h1;
    *k1 = h2;
}

static void lanb_xor_stream(uint8_t *data, size_t len, uint32_t seq, uint64_t k0) {
    uint64_t state = k0 ^ ((uint64_t)seq * 0x9e3779b97f4a7c15ULL);
    for (size_t i = 0; i < len; ) {
        uint64_t ks = lanb_splitmix64(&state);
        for (int b = 0; b < 8 && i < len; ++b, ++i) {
            data[i] ^= (uint8_t)((ks >> (b * 8)) & 0xFF);
        }
    }
}

static uint64_t lanb_compute_tag(const uint8_t *data, size_t len, uint32_t seq, uint64_t seed) {
    uint64_t acc = seed ^ (uint64_t)seq;
    for (size_t i = 0; i < len; ++i) {
        acc = (acc ^ (uint64_t)data[i]) * 0x100000001b3ULL;
    }
    return lanb_splitmix64(&acc);
}

static bool lanb_open_packet(uint8_t *payload, size_t sealed_len, uint32_t seq,
                             uint64_t k0, uint64_t k1, size_t *out_len) {
    if (sealed_len < LANB_TAG_BYTES) return false;
    size_t body_len = sealed_len - LANB_TAG_BYTES;
    uint64_t t0 = lanb_compute_tag(payload, body_len, seq, k0);
    uint64_t t1 = lanb_compute_tag(payload, body_len, seq ^ 0xA5A5A5A5u, k1);
    uint64_t rx0 = 0, rx1 = 0;
    memcpy(&rx0, payload + body_len, 8);
    memcpy(&rx1, payload + body_len + 8, 8);
    if (((t0 ^ rx0) | (t1 ^ rx1)) != 0) return false;
    lanb_xor_stream(payload, body_len, seq, k0);
    *out_len = body_len;
    return true;
}

static const int lanb_ima_index_table[16] = {
    -1, -1, -1, -1, 2, 4, 6, 8,
    -1, -1, -1, -1, 2, 4, 6, 8
};

static const int lanb_ima_step_table[89] = {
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

static int16_t lanb_ima_decode_sample(uint8_t nibble, int32_t *predictor, int *step_idx) {
    int step = lanb_ima_step_table[*step_idx];
    int vpdiff = step >> 3;
    if (nibble & 4) vpdiff += step;
    if (nibble & 2) vpdiff += (step >> 1);
    if (nibble & 1) vpdiff += (step >> 2);

    if (nibble & 8) *predictor -= vpdiff;
    else            *predictor += vpdiff;
    if (*predictor > 32767) *predictor = 32767;
    if (*predictor < -32768) *predictor = -32768;

    *step_idx += lanb_ima_index_table[nibble & 0x0F];
    if (*step_idx < 0) *step_idx = 0;
    if (*step_idx > 88) *step_idx = 88;
    return (int16_t)(*predictor);
}

static int16_t lanb_mulaw_to_linear(uint8_t uval) {
    const int bias = 0x84;
    uval = (uint8_t)(~uval);
    int t = (((uval & 0x0F) << 3) + bias) << ((uval & 0x70) >> 4);
    return (int16_t)((uval & 0x80) ? (bias - t) : (t - bias));
}

static void lanb_rx_loop(struct lanbridge_source *ctx) {
    uint8_t buf[2048];
    float pcm_interleaved[4 * 1024];
    float pcm_planar[4 * 1024];
    uint64_t last_log_ns = 0;
    uint64_t ok_pkts = 0;

    while (ctx->active) {
        lanb_ssize_t n = recvfrom(ctx->sock, (char *)buf, (int)sizeof(buf), 0, NULL, NULL);
        if (n < (lanb_ssize_t)sizeof(lanb_header_t))
            continue;

        uint64_t now_ns = os_gettime_ns();
        bool can_log = (now_ns - last_log_ns) > 2000000000ULL;

        lanb_header_t hdr;
        memcpy(&hdr, buf, sizeof(hdr));
        if (hdr.magic != LANB_MAGIC) continue;

        if (hdr.version != LANB_VERSION) {
            if (can_log) {
                blog(LOG_WARNING, "[obs-lanbridge] DROP: protocol version %u (expected %u). Update Reaper plugin!",
                     (unsigned)hdr.version, (unsigned)LANB_VERSION);
                last_log_ns = now_ns;
            }
            continue;
        }
        if (hdr.channels == 0 || hdr.channels > 4 || hdr.payload_bytes > LANB_MAX_PAYLOAD)
            continue;

        uint32_t expected_id = ctx->expected_stream_id;
        if (expected_id != 0 && hdr.stream_id != expected_id) {
            if (can_log) {
                blog(LOG_INFO, "[obs-lanbridge] IGNORE: stream_id #%08X != filter #%08X (\"%s\")",
                     (unsigned)hdr.stream_id, (unsigned)expected_id, ctx->stream_name);
                last_log_ns = now_ns;
            }
            continue;
        }

        size_t payload_len = hdr.payload_bytes;
        if ((size_t)n < sizeof(lanb_header_t) + payload_len)
            continue;

        uint8_t *payload = buf + sizeof(lanb_header_t);
        bool pkt_encrypted = (hdr.flags & LANB_FLAG_ENCRYPTED) != 0;
        bool local_enc = ctx->enc_enabled;
        if (pkt_encrypted != local_enc) {
            if (can_log) {
                blog(LOG_WARNING, "[obs-lanbridge] DROP: PSK mismatch (TX enc=%s, OBS enc=%s)",
                     pkt_encrypted ? "ON" : "OFF", local_enc ? "ON" : "OFF");
                last_log_ns = now_ns;
            }
            continue;
        }

        if (pkt_encrypted) {
            size_t plain_len = 0;
            if (!lanb_open_packet(payload, payload_len, hdr.sequence,
                                  ctx->key0, ctx->key1, &plain_len)) {
                if (can_log) {
                    blog(LOG_WARNING, "[obs-lanbridge] DROP: PSK key does not match TX key");
                    last_log_ns = now_ns;
                }
                continue;
            }
            payload_len = plain_len;
        }

        uint32_t frames = hdr.num_frames;
        if (frames == 0 || frames > 1024) continue;

        /* Suppress duplicate / stale packets (e.g. multi-NIC multicast delivery),
         * but resync cleanly when a sender restarts from sequence 0..3. */
        if (ctx->has_last_seq) {
            int32_t seq_diff = (int32_t)(hdr.sequence - ctx->last_seq);
            bool tx_restart = (hdr.sequence < 4 && ctx->last_seq > 16);
            if (seq_diff <= 0 && seq_diff > -64 && !tx_restart)
                continue;
        }

#if defined(LANBRIDGE_HAS_OPUS)
        if (hdr.codec == 3 && ctx->has_last_seq && hdr.sequence > ctx->last_seq + 1
            && ctx->opus_dec && ctx->opus_rate == hdr.sample_rate && ctx->opus_ch == hdr.channels) {
            int plc = opus_decode_float(ctx->opus_dec, NULL, 0, pcm_interleaved, (int)frames, 1);
            if (plc > 0) {
                for (int f = 0; f < plc; f++) {
                    for (uint8_t ch = 0; ch < hdr.channels; ch++) {
                        pcm_planar[ch * plc + f] = pcm_interleaved[f * hdr.channels + ch];
                    }
                }
                struct obs_source_audio plc_out = {0};
                for (uint8_t ch = 0; ch < hdr.channels; ch++)
                    plc_out.data[ch] = (const uint8_t *)(pcm_planar + ch * plc);
                plc_out.frames = (uint32_t)plc;
                plc_out.samples_per_sec = hdr.sample_rate;
                plc_out.speakers = (hdr.channels == 1) ? SPEAKERS_MONO
                                 : (hdr.channels == 4 ? SPEAKERS_4POINT0 : SPEAKERS_STEREO);
                plc_out.format = AUDIO_FORMAT_FLOAT_PLANAR;
                plc_out.timestamp = os_gettime_ns();
                obs_source_output_audio(ctx->source, &plc_out);
            }
        }
#endif

        if (hdr.codec == 0 || hdr.codec == 2) {
            /* PCM 24-bit Lossless (codec 2 matches AudioCodec FLAC PCM24 fallback) */
            size_t need = (size_t)frames * hdr.channels * 3;
            if (payload_len < need) {
                if (can_log) {
                    blog(LOG_WARNING, "[obs-lanbridge] DROP: codec=%u payload %zu < need %zu (FLAC stream? switch TX to PCM 24-bit or Opus)",
                         (unsigned)hdr.codec, payload_len, need);
                    last_log_ns = now_ns;
                }
                continue;
            }
            for (uint32_t f = 0; f < frames; f++) {
                for (uint8_t ch = 0; ch < hdr.channels; ch++) {
                    size_t off = ((size_t)f * hdr.channels + ch) * 3;
                    int32_t v = (int32_t)payload[off]
                              | ((int32_t)payload[off + 1] << 8)
                              | ((int32_t)payload[off + 2] << 16);
                    if (v & 0x800000) v |= ~0xFFFFFF;
                    pcm_planar[ch * frames + f] = (float)v / 8388608.0f;
                }
            }
        } else if (hdr.codec == 1) {
            /* PCM 16-bit Lossless */
            size_t need = (size_t)frames * hdr.channels * 2;
            if (payload_len < need) continue;
            for (uint32_t f = 0; f < frames; f++) {
                for (uint8_t ch = 0; ch < hdr.channels; ch++) {
                    size_t off = ((size_t)f * hdr.channels + ch) * 2;
                    int16_t s = (int16_t)((uint16_t)payload[off] | ((uint16_t)payload[off + 1] << 8));
                    pcm_planar[ch * frames + f] = (float)s / 32768.0f;
                }
            }
        } else if (hdr.codec == 4) {
            /* IMA-ADPCM 4:1 (packet-independent state header + 4-bit nibbles) */
            size_t hdr_bytes = (size_t)hdr.channels * 4;
            if (payload_len < hdr_bytes) continue;
            int32_t pred[4] = {0, 0, 0, 0};
            int step_idx[4] = {0, 0, 0, 0};
            for (uint8_t ch = 0; ch < hdr.channels; ch++) {
                int16_t s0 = (int16_t)((uint16_t)payload[ch * 4] | ((uint16_t)payload[ch * 4 + 1] << 8));
                pred[ch] = (int32_t)s0;
                int si = (int)payload[ch * 4 + 2];
                if (si < 0) si = 0;
                if (si > 88) si = 88;
                step_idx[ch] = si;
                pcm_planar[ch * frames] = (float)s0 / 32768.0f;
            }
            size_t avail_nibbles = (payload_len - hdr_bytes) * 2;
            uint32_t max_extra = (uint32_t)(avail_nibbles / hdr.channels);
            if (max_extra < frames - 1) continue;
            size_t s_idx = 0;
            for (uint32_t f = 1; f < frames; f++) {
                for (uint8_t ch = 0; ch < hdr.channels; ch++) {
                    uint8_t packed = payload[hdr_bytes + (s_idx >> 1)];
                    uint8_t nib = ((s_idx & 1) == 0) ? (packed & 0x0F) : ((packed >> 4) & 0x0F);
                    int16_t s = lanb_ima_decode_sample(nib, &pred[ch], &step_idx[ch]);
                    pcm_planar[ch * frames + f] = (float)s / 32768.0f;
                    ++s_idx;
                }
            }
        } else if (hdr.codec == 5) {
            /* G.711 mu-law 8-bit */
            size_t need = (size_t)frames * hdr.channels;
            if (payload_len < need) continue;
            for (uint32_t f = 0; f < frames; f++) {
                for (uint8_t ch = 0; ch < hdr.channels; ch++) {
                    size_t off = (size_t)f * hdr.channels + ch;
                    pcm_planar[ch * frames + f] = (float)lanb_mulaw_to_linear(payload[off]) / 32768.0f;
                }
            }
#if defined(LANBRIDGE_HAS_OPUS)
        } else if (hdr.codec == 3) {
            /* Opus Low-Delay */
            if (!ctx->opus_dec || ctx->opus_rate != hdr.sample_rate || ctx->opus_ch != hdr.channels) {
                if (ctx->opus_dec) opus_decoder_destroy(ctx->opus_dec);
                int err = OPUS_OK;
                ctx->opus_dec = opus_decoder_create((opus_int32)hdr.sample_rate, hdr.channels, &err);
                ctx->opus_rate = hdr.sample_rate;
                ctx->opus_ch = hdr.channels;
            }
            if (!ctx->opus_dec) continue;
            int decoded = opus_decode_float(ctx->opus_dec, payload, (opus_int32)payload_len,
                                            pcm_interleaved, (int)frames, 0);
            if (decoded <= 0) continue;
            frames = (uint32_t)decoded;
            for (uint32_t f = 0; f < frames; f++) {
                for (uint8_t ch = 0; ch < hdr.channels; ch++) {
                    pcm_planar[ch * frames + f] = pcm_interleaved[f * hdr.channels + ch];
                }
            }
#endif
        } else {
            continue;
        }

        ctx->last_seq = hdr.sequence;
        ctx->has_last_seq = true;

        struct obs_source_audio out = {0};
        for (uint8_t ch = 0; ch < hdr.channels; ch++) {
            out.data[ch] = (const uint8_t *)(pcm_planar + ch * frames);
        }
        out.frames = frames;
        out.samples_per_sec = hdr.sample_rate;
        out.speakers = (hdr.channels == 1) ? SPEAKERS_MONO
                     : (hdr.channels == 4 ? SPEAKERS_4POINT0 : SPEAKERS_STEREO);
        out.format = AUDIO_FORMAT_FLOAT_PLANAR;
        out.timestamp = os_gettime_ns();

        obs_source_output_audio(ctx->source, &out);
        ++ok_pkts;
        if (ok_pkts == 1) {
            blog(LOG_INFO, "[obs-lanbridge] RX OK: first packet! codec=%u sr=%u ch=%u frames=%u id=#%08X",
                 (unsigned)hdr.codec, (unsigned)hdr.sample_rate, (unsigned)hdr.channels,
                 (unsigned)frames, (unsigned)hdr.stream_id);
        }
    }
}

#ifdef _WIN32
static DWORD WINAPI lanbridge_rx_thread(LPVOID data) {
    lanb_rx_loop((struct lanbridge_source *)data);
    return 0;
}
#else
static void *lanbridge_rx_thread(void *data) {
    lanb_rx_loop((struct lanbridge_source *)data);
    return NULL;
}
#endif

static void lanb_stop_worker(struct lanbridge_source *ctx) {
    ctx->active = false;
    if (ctx->sock != LANB_INVALID_SOCK) {
        lanb_close_sock(ctx->sock);
        ctx->sock = LANB_INVALID_SOCK;
    }
    if (ctx->thread_started) {
#ifdef _WIN32
        WaitForSingleObject(ctx->thread, 1500);
        CloseHandle(ctx->thread);
        ctx->thread = NULL;
#else
        pthread_join(ctx->thread, NULL);
#endif
        ctx->thread_started = false;
    }
}

static void lanb_start_worker(struct lanbridge_source *ctx) {
    lanb_stop_worker(ctx);
    ctx->has_last_seq = false;

    ctx->sock = socket(AF_INET, SOCK_DGRAM, 0);
    if (ctx->sock == LANB_INVALID_SOCK) {
        blog(LOG_ERROR, "[obs-lanbridge] Failed to create UDP socket");
        return;
    }

    int reuse = 1;
    setsockopt(ctx->sock, SOL_SOCKET, SO_REUSEADDR, (const char *)&reuse, sizeof(reuse));

    int rcvbuf = 262144;
    setsockopt(ctx->sock, SOL_SOCKET, SO_RCVBUF, (const char *)&rcvbuf, sizeof(rcvbuf));

#ifdef _WIN32
    DWORD timeout_ms = 200;
    setsockopt(ctx->sock, SOL_SOCKET, SO_RCVTIMEO, (const char *)&timeout_ms, sizeof(timeout_ms));
#else
    struct timeval tv;
    tv.tv_sec = 0;
    tv.tv_usec = 200000;
    setsockopt(ctx->sock, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
#endif

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_ANY);
    addr.sin_port = htons(ctx->port);
    if (bind(ctx->sock, (struct sockaddr *)&addr, (lanb_socklen_t)sizeof(addr)) != 0) {
        blog(LOG_ERROR, "[obs-lanbridge] Failed to bind UDP port %u", (unsigned)ctx->port);
        lanb_close_sock(ctx->sock);
        ctx->sock = LANB_INVALID_SOCK;
        return;
    }

    if (lanb_is_multicast_ip(ctx->multicast_ip)) {
        struct in_addr maddr;
        if (inet_pton(AF_INET, ctx->multicast_ip, &maddr) == 1) {
            int joined = 0;
            struct ip_mreq mreq;
            memset(&mreq, 0, sizeof(mreq));
            mreq.imr_multiaddr = maddr;
            mreq.imr_interface.s_addr = htonl(INADDR_ANY);
            if (setsockopt(ctx->sock, IPPROTO_IP, IP_ADD_MEMBERSHIP, (const char *)&mreq, sizeof(mreq)) == 0) {
                ++joined;
            }

#ifdef _WIN32
            ULONG buf_len = 16384;
            PIP_ADAPTER_ADDRESSES addrs = (PIP_ADAPTER_ADDRESSES)malloc(buf_len);
            if (addrs) {
                ULONG ret = GetAdaptersAddresses(
                    AF_INET,
                    GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER,
                    NULL, addrs, &buf_len);
                if (ret == ERROR_BUFFER_OVERFLOW) {
                    free(addrs);
                    addrs = (PIP_ADAPTER_ADDRESSES)malloc(buf_len);
                    if (addrs) {
                        ret = GetAdaptersAddresses(
                            AF_INET,
                            GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER,
                            NULL, addrs, &buf_len);
                    }
                }
                if (ret == NO_ERROR && addrs) {
                    for (PIP_ADAPTER_ADDRESSES aa = addrs; aa != NULL; aa = aa->Next) {
                        if (aa->OperStatus != IfOperStatusUp) continue;
                        for (PIP_ADAPTER_UNICAST_ADDRESS ua = aa->FirstUnicastAddress; ua != NULL; ua = ua->Next) {
                            if (!ua->Address.lpSockaddr || ua->Address.lpSockaddr->sa_family != AF_INET) continue;
                            struct sockaddr_in *sin = (struct sockaddr_in *)ua->Address.lpSockaddr;
                            uint32_t hip = ntohl(sin->sin_addr.s_addr);
                            unsigned o0 = (hip >> 24) & 0xFFu;
                            unsigned o1 = (hip >> 16) & 0xFFu;
                            if (o0 == 0 || o0 == 127 || o0 >= 224) continue;
                            if (o0 == 169 && o1 == 254) continue; /* skip APIPA/link-local */
                            memset(&mreq, 0, sizeof(mreq));
                            mreq.imr_multiaddr = maddr;
                            mreq.imr_interface = sin->sin_addr;
                            if (setsockopt(ctx->sock, IPPROTO_IP, IP_ADD_MEMBERSHIP, (const char *)&mreq, sizeof(mreq)) == 0) {
                                ++joined;
                            }
                        }
                    }
                }
                free(addrs);
            }
#else
            struct ifaddrs *ifap = NULL;
            if (getifaddrs(&ifap) == 0 && ifap) {
                for (struct ifaddrs *ifa = ifap; ifa != NULL; ifa = ifa->ifa_next) {
                    if (!ifa->ifa_addr || ifa->ifa_addr->sa_family != AF_INET) continue;
                    struct sockaddr_in *sin = (struct sockaddr_in *)ifa->ifa_addr;
                    uint32_t hip = ntohl(sin->sin_addr.s_addr);
                    unsigned o0 = (hip >> 24) & 0xFFu;
                    unsigned o1 = (hip >> 16) & 0xFFu;
                    if (o0 == 0 || o0 == 127 || o0 >= 224) continue;
                    if (o0 == 169 && o1 == 254) continue; /* skip link-local */
                    memset(&mreq, 0, sizeof(mreq));
                    mreq.imr_multiaddr = maddr;
                    mreq.imr_interface = sin->sin_addr;
                    if (setsockopt(ctx->sock, IPPROTO_IP, IP_ADD_MEMBERSHIP, (const char *)&mreq, sizeof(mreq)) == 0) {
                        ++joined;
                    }
                }
                freeifaddrs(ifap);
            }
#endif

            if (joined == 0) {
                blog(LOG_WARNING, "[obs-lanbridge] IP_ADD_MEMBERSHIP failed for %s", ctx->multicast_ip);
            } else {
                blog(LOG_INFO, "[obs-lanbridge] Joined multicast %s (%d join(s))", ctx->multicast_ip, joined);
            }
        }
    }

    ctx->active = true;
#ifdef _WIN32
    ctx->thread = CreateThread(NULL, 0, lanbridge_rx_thread, ctx, 0, NULL);
    ctx->thread_started = (ctx->thread != NULL);
#else
    ctx->thread_started = (pthread_create(&ctx->thread, NULL, lanbridge_rx_thread, ctx) == 0);
#endif
    blog(LOG_INFO, "[obs-lanbridge] Listening on %s:%u (stream=\"%s\" id=#%08X enc=%s)",
         ctx->multicast_ip, (unsigned)ctx->port,
         ctx->stream_name[0] ? ctx->stream_name : "*",
         (unsigned)ctx->expected_stream_id,
         ctx->enc_enabled ? "ON" : "OFF");
}

static const char *lanb_get_name(void *unused) {
    UNUSED_PARAMETER(unused);
    return "BravoUA: LanBridge Audio Input";
}

static obs_properties_t *lanb_properties(void *unused) {
    UNUSED_PARAMETER(unused);
    obs_properties_t *props = obs_properties_create();
    obs_properties_add_text(props, "host", "Multicast / Sender IP", OBS_TEXT_DEFAULT);
    obs_properties_add_int(props, "port", "UDP Port", 1024, 65535, 1);
    obs_properties_add_text(props, "stream_name", "Stream Name Filter (empty or * = any)", OBS_TEXT_DEFAULT);
    obs_properties_add_text(props, "psk", "Encryption Key / PSK (optional, any length)", OBS_TEXT_PASSWORD);
    return props;
}

static void lanb_defaults(obs_data_t *settings) {
    obs_data_set_default_string(settings, "host", "239.255.10.10");
    obs_data_set_default_int(settings, "port", 49160);
    obs_data_set_default_string(settings, "stream_name", "");
    obs_data_set_default_string(settings, "psk", "");
}

static void lanb_apply_filter_and_key(struct lanbridge_source *ctx, obs_data_t *settings) {
    lanb_copy_trimmed(ctx->stream_name, sizeof(ctx->stream_name),
                      obs_data_get_string(settings, "stream_name"));
    ctx->expected_stream_id = lanb_hash_stream_name(ctx->stream_name);

    lanb_copy_trimmed(ctx->psk, sizeof(ctx->psk), obs_data_get_string(settings, "psk"));
    uint64_t k0 = 0, k1 = 0;
    bool enc = false;
    lanb_derive_keys(ctx->psk, &k0, &k1, &enc);
    ctx->key0 = k0;
    ctx->key1 = k1;
    ctx->enc_enabled = enc;
}

static void lanb_update(void *data, obs_data_t *settings) {
    struct lanbridge_source *ctx = data;
    char new_host[64];
    lanb_copy_trimmed(new_host, sizeof(new_host), obs_data_get_string(settings, "host"));
    if (new_host[0] == '\0') strcpy(new_host, "239.255.10.10");
    uint16_t new_port = (uint16_t)obs_data_get_int(settings, "port");
    if (new_port < 1024) new_port = 49160;

    bool net_changed = (strcmp(new_host, ctx->multicast_ip) != 0) || (new_port != ctx->port);
    lanb_apply_filter_and_key(ctx, settings);

    if (net_changed) {
        strcpy(ctx->multicast_ip, new_host);
        ctx->port = new_port;
        lanb_start_worker(ctx);
    } else {
        blog(LOG_INFO, "[obs-lanbridge] Updated filter=\"%s\" (#%08X) enc=%s",
             ctx->stream_name[0] ? ctx->stream_name : "*",
             (unsigned)ctx->expected_stream_id,
             ctx->enc_enabled ? "ON" : "OFF");
    }
}

static void *lanb_create(obs_data_t *settings, obs_source_t *source) {
    struct lanbridge_source *ctx = bzalloc(sizeof(*ctx));
    ctx->source = source;
    ctx->sock = LANB_INVALID_SOCK;
#ifdef _WIN32
    WSADATA wsa;
    ctx->wsa_started = (WSAStartup(MAKEWORD(2, 2), &wsa) == 0);
#endif
    lanb_copy_trimmed(ctx->multicast_ip, sizeof(ctx->multicast_ip),
                      obs_data_get_string(settings, "host"));
    if (ctx->multicast_ip[0] == '\0') strcpy(ctx->multicast_ip, "239.255.10.10");
    long long p = obs_data_get_int(settings, "port");
    ctx->port = (uint16_t)((p >= 1024 && p <= 65535) ? p : 49160);

    lanb_apply_filter_and_key(ctx, settings);
    lanb_start_worker(ctx);
    return ctx;
}

static void lanb_destroy(void *data) {
    struct lanbridge_source *ctx = data;
    lanb_stop_worker(ctx);
#if defined(LANBRIDGE_HAS_OPUS)
    if (ctx->opus_dec) opus_decoder_destroy(ctx->opus_dec);
#endif
#ifdef _WIN32
    if (ctx->wsa_started) WSACleanup();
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
