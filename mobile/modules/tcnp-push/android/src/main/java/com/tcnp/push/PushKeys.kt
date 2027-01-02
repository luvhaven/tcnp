package com.tcnp.push

import android.util.Base64
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.SecureRandom
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.security.spec.PKCS8EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * This phone's web push keys, and reading a message sealed with them
 * (RFC 8291 over RFC 8188, `aes128gcm`), exactly as a browser does. Only TCNP
 * and this phone can read an alert; the push service cannot.
 */
internal class PushKeys(val privateKey: String, val publicKey: String, val auth: String) {

  /** The text of a message, or an exception when it was not sealed for this phone. */
  fun open(sealed: ByteArray): String {
    require(sealed.size > HEADER + POINT + TAG) { "too short" }
    val salt = sealed.copyOfRange(0, 16)
    require(sealed[20].toInt() == POINT) { "unexpected key" }
    val sender = sealed.copyOfRange(HEADER, HEADER + POINT)
    val mine = decode(publicKey)

    val shared = KeyAgreement.getInstance("ECDH").run {
      val own = KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(decode(privateKey))) as ECPrivateKey
      init(own)
      doPhase(KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(point(sender), own.params)), true)
      generateSecret()
    }
    val secret = expand(hmac(decode(auth), shared), "WebPush: info".toByteArray() + 0 + mine + sender, 32)
    val master = hmac(salt, secret)
    val key = expand(master, "Content-Encoding: aes128gcm".toByteArray() + 0, 16)
    val nonce = expand(master, "Content-Encoding: nonce".toByteArray() + 0, 12)

    val plain = Cipher.getInstance("AES/GCM/NoPadding").run {
      init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG * 8, nonce))
      doFinal(sealed, HEADER + POINT, sealed.size - HEADER - POINT)
    }
    // The one record ends in a 2, then any number of zeroes.
    val end = plain.indexOfLast { it.toInt() != 0 }
    require(end >= 0 && plain[end].toInt() == 2) { "unexpected padding" }
    return String(plain, 0, end, Charsets.UTF_8)
  }

  companion object {
    private const val HEADER = 21
    private const val POINT = 65
    private const val TAG = 16
    private const val URL = Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP

    fun generate(): PushKeys {
      val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
      val point = (pair.public as ECPublicKey).w
      val auth = ByteArray(16).also { SecureRandom().nextBytes(it) }
      return PushKeys(
        encode(pair.private.encoded),
        encode(byteArrayOf(4) + fixed(point.affineX) + fixed(point.affineY)),
        encode(auth),
      )
    }

    private fun encode(bytes: ByteArray) = Base64.encodeToString(bytes, URL)
    private fun decode(text: String) = Base64.decode(text, URL)
    /** A coordinate as exactly 32 bytes. */
    private fun fixed(value: BigInteger): ByteArray {
      val bytes = value.toByteArray()
      return ByteArray(32).also { out -> for (i in 1..minOf(32, bytes.size)) out[32 - i] = bytes[bytes.size - i] }
    }
    private fun point(raw: ByteArray): ECPoint {
      require(raw.size == POINT && raw[0].toInt() == 4) { "unexpected key" }
      return ECPoint(BigInteger(1, raw.copyOfRange(1, 33)), BigInteger(1, raw.copyOfRange(33, 65)))
    }
    private fun hmac(key: ByteArray, data: ByteArray) = Mac.getInstance("HmacSHA256").run { init(SecretKeySpec(key, "HmacSHA256")); doFinal(data) }
    private fun expand(key: ByteArray, info: ByteArray, size: Int) = hmac(key, info + 1).copyOf(size)
  }
}
