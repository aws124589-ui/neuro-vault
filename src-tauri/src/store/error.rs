use std::fmt;

/// 資料存取層的錯誤。`Invalid` 與 `NotFound` 的訊息會直接顯示給使用者，所以用中文寫。
#[derive(Debug)]
pub enum Error {
    Db(rusqlite::Error),
    Invalid(String),
    NotFound(&'static str),
}

pub type Result<T> = std::result::Result<T, Error>;

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Db(e) => f.write_str(&trf!("資料庫錯誤：{e}", "Database error: {e}")),
            Error::Invalid(msg) => f.write_str(msg),
            Error::NotFound(what) => f.write_str(&trf!("找不到{what}", "{what} not found")),
        }
    }
}

impl std::error::Error for Error {}

impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Error::Db(e)
    }
}

/// Tauri 指令回傳錯誤時，前端收到的是這段文字。
impl serde::Serialize for Error {
    fn serialize<S: serde::Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

pub fn invalid<T>(msg: impl Into<String>) -> Result<T> {
    Err(Error::Invalid(msg.into()))
}
