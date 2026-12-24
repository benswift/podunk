#include <openssl/core_names.h>
#include <openssl/crypto.h>
#include <openssl/ec.h>
#include <openssl/evp.h>
#include <openssl/pem.h>
#include <stdint.h>
#include <string.h>

// Disposable signer for local round trips. Private material stays in OpenSSL.
int64_t pds_ephemeral_key(int64_t curve) {
    if (curve != 1 && curve != 2)
        return 0;
    return (intptr_t)EVP_EC_gen(curve == 1 ? "prime256v1" : "secp256k1");
}

int64_t pds_release_key(int64_t key) {
    EVP_PKEY_free((EVP_PKEY *)(intptr_t)key);
    return 0;
}

int64_t pds_sign(int64_t handle, uintptr_t input, int64_t size,
                 uintptr_t output, int64_t capacity) {
    EVP_PKEY *key = (EVP_PKEY *)(intptr_t)handle;
    if (!key || size < 0 || capacity != 97)
        return 0;
    unsigned char *out = (unsigned char *)output;
    unsigned char der[80];
    size_t pub_size = 0, len = sizeof(der);
    EVP_MD_CTX *md = EVP_MD_CTX_new();
    ECDSA_SIG *sig = NULL;
    BIGNUM *order = NULL, *half = NULL, *low = NULL;
    int64_t result = 0;
    if (!md || !EVP_PKEY_set_utf8_string_param(key, OSSL_PKEY_PARAM_EC_POINT_CONVERSION_FORMAT, "compressed") ||
        !EVP_PKEY_get_octet_string_param(key, OSSL_PKEY_PARAM_PUB_KEY, out, 33, &pub_size) ||
        pub_size != 33 ||
        EVP_DigestSignInit_ex(md, NULL, "SHA256", NULL, NULL, key, NULL) <= 0 ||
        EVP_DigestSign(md, der, &len, (const unsigned char *)input, size) <= 0)
        goto cleanup;

    const unsigned char *next = der;
    sig = d2i_ECDSA_SIG(NULL, &next, len);
    half = BN_new();
    low = BN_new();
    if (!sig || next != der + len || !half || !low ||
        !EVP_PKEY_get_bn_param(key, OSSL_PKEY_PARAM_EC_ORDER, &order) ||
        !BN_rshift1(half, order))
        goto cleanup;

    const BIGNUM *s = ECDSA_SIG_get0_s(sig);
    if (BN_cmp(s, half) > 0) {
        if (!BN_sub(low, order, s))
            goto cleanup;
        s = low;
    }
    if (BN_bn2binpad(ECDSA_SIG_get0_r(sig), out + 33, 32) == 32 &&
        BN_bn2binpad(s, out + 65, 32) == 32)
        result = 1;
cleanup:
    BN_free(low);
    BN_free(half);
    BN_free(order);
    ECDSA_SIG_free(sig);
    EVP_MD_CTX_free(md);
    return result;
}

// Pass on a P-256 key and free any other.
static int64_t only_p256(EVP_PKEY *key) {
    char group[64];
    if (!key || !EVP_PKEY_is_a(key, "EC") ||
        !EVP_PKEY_get_group_name(key, group, sizeof(group), NULL) ||
        strcmp(group, "prime256v1") != 0) {
        EVP_PKEY_free(key);
        return 0;
    }
    return (intptr_t)key;
}

// Load the account's own key.
int64_t pds_local_key(void) {
    FILE *fp = fopen("signing.pem", "r");
    if (!fp) return 0;
    EVP_PKEY *key = PEM_read_PrivateKey(fp, NULL, NULL, "");
    fclose(fp);
    return only_p256(key);
}

// Load a key from its 32 secret bytes, in the RFC 5915 form without a public
// key. OpenSSL works that out.
int64_t pds_secret_key(uintptr_t secret, int64_t size) {
    unsigned char der[51] = {0x30, 49, 2, 1, 1, 4, 32, [39] = 0xa0, 10, 6, 8,
                             0x2a, 0x86, 0x48, 0xce, 0x3d, 3, 1, 7};
    if (size != 32) return 0;
    memcpy(der + 7, (void *)secret, 32);
    const unsigned char *next = der;
    EVP_PKEY *key = d2i_AutoPrivateKey(NULL, &next, sizeof(der));
    OPENSSL_cleanse(der, sizeof(der));
    return only_p256(key);
}
