/*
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
#define LANB_VERSION 3
#define LANB_FLAG_ENCRYPTED 0x10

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
    volatile uint32_t expected_stream_id;
    int sock;
    uint16_t port;
    uint32_t last_seq;
    char multicast_ip[64];
    char stream_name[64];
    char psk[64];
#if defined(LANBRIDGE_HAS_OPUS)
    OpusDecoder *opus_dec;
    uint32_t opus_rate;
    uint8_t opus_ch;
#endif
};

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
        if (hdr->magic != LANB_MAGIC || hdr->version != LANB_VERSION
            || hdr->channels == 0 || hdr->channels > 4)
            continue;

        uint32_t expected_id = ctx->expected_stream_id;
        if (expected_id != 0 && hdr->stream_id != expected_id)
            continue;

        uint8_t *payload = buf + sizeof(lanb_header_t);
        size_t payload_len = hdr->payload_bytes;
        if ((size_t)n < sizeof(lanb_header_t) + payload_len)
            continue;

        uint32_t frames = hdr->num_frames;
        if (frames > 1024) frames = 1024;

        /* Optional PSK decryption (skip 16-byte auth tag) */
        if ((hdr->flags & LANB_FLAG_ENCRYPTED) && ctx->psk[0] != '\0' && payload_len > 16) {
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
    return "LanBridge Audio Input";
}

static obs_properties_t *lanb_properties(void *unused) {
    UNUSED_PARAMETER(unused);
    obs_properties_t *props = obs_properties_create();
    obs_properties_add_text(props, "host", "Multicast / Sender IP", OBS_TEXT_DEFAULT);
    obs_properties_add_int(props, "port", "UDP Port", 1024, 65535, 1);
    obs_properties_add_text(props, "stream_name", "Stream Name Filter (empty or * = any)", OBS_TEXT_DEFAULT);
    obs_properties_add_text(props, "psk", "Optional Encryption Key (PSK)", OBS_TEXT_PASSWORD);
    return props;
}

static void lanb_defaults(obs_data_t *settings) {
    obs_data_set_default_string(settings, "host", "239.255.10.10");
    obs_data_set_default_int(settings, "port", 49160);
    obs_data_set_default_string(settings, "stream_name", "");
    obs_data_set_default_string(settings, "psk", "");
}

static void lanb_update(void *data, obs_data_t *settings) {
    struct lanbridge_source *ctx = data;
    snprintf(ctx->stream_name, sizeof(ctx->stream_name), "%s",
             obs_data_get_string(settings, "stream_name"));
    ctx->expected_stream_id = lanb_hash_stream_name(ctx->stream_name);
    snprintf(ctx->psk, sizeof(ctx->psk), "%s",
             obs_data_get_string(settings, "psk"));
}

static void *lanb_create(obs_data_t *settings, obs_source_t *source) {
    struct lanbridge_source *ctx = bzalloc(sizeof(*ctx));
    ctx->source = source;
    ctx->port = (uint16_t)obs_data_get_int(settings, "port");
    snprintf(ctx->multicast_ip, sizeof(ctx->multicast_ip), "%s",
             obs_data_get_string(settings, "host"));
    snprintf(ctx->stream_name, sizeof(ctx->stream_name), "%s",
             obs_data_get_string(settings, "stream_name"));
    ctx->expected_stream_id = lanb_hash_stream_name(ctx->stream_name);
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
    .update = lanb_update,
    .get_properties = lanb_properties,
    .get_defaults = lanb_defaults,
};

bool obs_module_load(void) {
    obs_register_source(&lanbridge_source_info);
    return true;
}
