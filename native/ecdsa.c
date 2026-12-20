#include <openssl/core_names.h>
#include <openssl/ecdsa.h>
#include <openssl/evp.h>
#include <openssl/params.h>
#include <stdint.h>

// Cinch passes borrowed buffers for the duration of this call.
// 1 verified, 0 rejected, -1 provider or allocation error.
int64_t pds_verify(int64_t curve, uintptr_t key, int64_t key_len,
                   uintptr_t msg, int64_t msg_len, uintptr_t sig, int64_t sig_len) {
    if (key_len != 33 || sig_len != 64 || msg_len < 0 || (curve != 1 && curve != 2))
        return 0;
    char p256[] = "prime256v1", k256[] = "secp256k1";
    OSSL_PARAM params[] = {
        OSSL_PARAM_construct_utf8_string(OSSL_PKEY_PARAM_GROUP_NAME, curve == 1 ? p256 : k256, 0),
        OSSL_PARAM_construct_octet_string(OSSL_PKEY_PARAM_PUB_KEY, (void *)key, 33),
        OSSL_PARAM_construct_end()
    };
    int64_t result = -1;
    EVP_PKEY_CTX *ctx = EVP_PKEY_CTX_new_from_name(NULL, "EC", NULL);
    EVP_PKEY *pub = NULL;
    EVP_MD_CTX *md = EVP_MD_CTX_new();
    ECDSA_SIG *signature = ECDSA_SIG_new();
    BIGNUM *r = BN_bin2bn((const unsigned char *)sig, 32, NULL);
    BIGNUM *s = BN_bin2bn((const unsigned char *)sig + 32, 32, NULL);
    BIGNUM *order = NULL;
    unsigned char *der = NULL;
    if (!ctx || !md || !signature || !r || !s || EVP_PKEY_fromdata_init(ctx) <= 0)
        goto cleanup;
    if (EVP_PKEY_fromdata(ctx, &pub, EVP_PKEY_PUBLIC_KEY, params) <= 0) {
        result = 0;
        goto cleanup;
    }
    if (!EVP_PKEY_get_bn_param(pub, OSSL_PKEY_PARAM_EC_ORDER, &order) ||
        !BN_rshift1(order, order))
        goto cleanup;
    if (BN_cmp(s, order) > 0) {
        result = 0;
        goto cleanup;
    }
    if (!ECDSA_SIG_set0(signature, r, s))
        goto cleanup;
    r = s = NULL;
    int length = i2d_ECDSA_SIG(signature, &der);
    if (length <= 0 || EVP_DigestVerifyInit_ex(md, NULL, "SHA256", NULL, NULL, pub, NULL) <= 0)
        goto cleanup;
    result = EVP_DigestVerify(md, der, length, (const unsigned char *)msg, msg_len);
cleanup:
    OPENSSL_free(der);
    BN_free(order);
    BN_free(r);
    BN_free(s);
    ECDSA_SIG_free(signature);
    EVP_MD_CTX_free(md);
    EVP_PKEY_free(pub);
    EVP_PKEY_CTX_free(ctx);
    return result;
}
