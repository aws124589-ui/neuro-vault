//! 加密的基本工具（docs/data-format.md §3.1）：
//! Argon2id 從密碼推導金鑰（KEK），AES-256-GCM 加解密。
//! 金鑰一律放在 Zeroizing 裡，離開作用域時自動清零。

use aes_gcm::aead::{Aead, KeyInit, OsRng, Payload};
use aes_gcm::aead::rand_core::RngCore;
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::store::{Error, Result};

pub type Key = Zeroizing<[u8; 32]>;

/// Argon2id 參數，隨資料一起保存，之後可以調整。
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct KdfParams {
    pub m_kib: u32,
    pub t: u32,
    pub p: u32,
}

/// 預設參數：64 MiB、3 次、單執行緒（§3.1）。
pub const DEFAULT_KDF: KdfParams = KdfParams { m_kib: 65536, t: 3, p: 1 };

pub fn random<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    OsRng.fill_bytes(&mut b);
    b
}

pub fn random_key() -> Key {
    Zeroizing::new(random::<32>())
}

/// 從密碼推導 256-bit 金鑰。
pub fn derive_kek(password: &str, salt: &[u8], p: &KdfParams) -> Result<Key> {
    let params = Params::new(p.m_kib, p.t, p.p, Some(32)).map_err(|e| Error::Invalid(trf!("金鑰參數不正確：{e}", "Invalid key parameters: {e}")))?;
    let mut out = Zeroizing::new([0u8; 32]);
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(password.as_bytes(), salt, &mut out[..])
        .map_err(|e| Error::Invalid(trf!("無法推導金鑰：{e}", "Can't derive the key: {e}")))?;
    Ok(out)
}

/// 加密。回傳（nonce, 密文）；每次都產生新的 12 bytes nonce。
pub fn seal(key: &[u8; 32], plaintext: &[u8], aad: &[u8]) -> Result<([u8; 12], Vec<u8>)> {
    let cipher = Aes256Gcm::new(aes_gcm::Key::<Aes256Gcm>::from_slice(key));
    let nonce = random::<12>();
    let ct = cipher
        .encrypt(Nonce::from_slice(&nonce), Payload { msg: plaintext, aad })
        .map_err(|_| Error::Invalid(tr!("加密失敗", "Encryption failed").into()))?;
    Ok((nonce, ct))
}

/// 解密。金鑰不對或資料被竄改時回傳錯誤（GCM 會驗證）。
pub fn open(key: &[u8; 32], nonce: &[u8], ciphertext: &[u8], aad: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    if nonce.len() != 12 {
        return Err(Error::Invalid(tr!("加密資料格式不正確", "The encrypted data is malformed").into()));
    }
    Aes256Gcm::new(aes_gcm::Key::<Aes256Gcm>::from_slice(key))
        .decrypt(Nonce::from_slice(nonce), Payload { msg: ciphertext, aad })
        .map(Zeroizing::new)
        .map_err(|_| Error::Invalid(tr!("無法解密：密碼錯誤或資料已損毀", "Can't decrypt: wrong password or damaged data").into()))
}

pub fn b64(bytes: &[u8]) -> String {
    B64.encode(bytes)
}

pub fn unb64(s: &str) -> Result<Vec<u8>> {
    B64.decode(s).map_err(|_| Error::Invalid(tr!("加密資料格式不正確", "The encrypted data is malformed").into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 測試用的輕量參數，避免每個測試都要花 64 MiB
    const FAST: KdfParams = KdfParams { m_kib: 64, t: 1, p: 1 };

    #[test]
    fn same_password_same_key_different_salt_different_key() {
        let salt = random::<16>();
        let a = derive_kek("123456", &salt, &FAST).unwrap();
        let b = derive_kek("123456", &salt, &FAST).unwrap();
        let c = derive_kek("123456", &random::<16>(), &FAST).unwrap();
        assert_eq!(*a, *b);
        assert_ne!(*a, *c);
    }

    #[test]
    fn seal_and_open_round_trip_and_detect_tampering() {
        let key = random_key();
        let (nonce, ct) = seal(&key, "機密內容".as_bytes(), b"tab-1").unwrap();
        assert_eq!(&*open(&key, &nonce, &ct, b"tab-1").unwrap(), "機密內容".as_bytes());
        // 附加資料不同（密文被搬到別的分頁）
        assert!(open(&key, &nonce, &ct, b"tab-2").is_err());
        // 金鑰不同
        assert!(open(&random_key(), &nonce, &ct, b"tab-1").is_err());
        // 密文被竄改
        let mut bad = ct.clone();
        bad[0] ^= 1;
        assert!(open(&key, &nonce, &bad, b"tab-1").is_err());
    }

    #[test]
    fn nonce_is_fresh_each_time() {
        let key = random_key();
        let (n1, c1) = seal(&key, b"x", b"").unwrap();
        let (n2, c2) = seal(&key, b"x", b"").unwrap();
        assert_ne!(n1, n2);
        assert_ne!(c1, c2);
    }

    #[test]
    fn default_params_are_accepted() {
        // 只確認參數合法（真正的 64 MiB 推導放在實機測試）
        assert!(Params::new(DEFAULT_KDF.m_kib, DEFAULT_KDF.t, DEFAULT_KDF.p, Some(32)).is_ok());
    }
}
