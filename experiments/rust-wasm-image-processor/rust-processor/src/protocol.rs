use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const API_VERSION: &str = "canvasforge.rust.wasm.processor.v1";

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateDocumentRequest {
    pub name: Option<String>,
    pub width: u32,
    pub height: u32,
    pub background: Option<[u8; 4]>,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderRequest {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", tag = "op")]
pub enum FacadeRequest {
    Init,
    CreateDocument {
        document: CreateDocumentRequest,
    },
    Render {
        render: RenderRequest,
    },
    Import {
        name: String,
        bytes: Vec<u8>,
    },
    PlaceImage {
        name: String,
        bytes: Vec<u8>,
        params: Option<Value>,
    },
    Export {
        name: String,
    },
    Execute {
        command: String,
        params: Option<Value>,
    },
    Dispose,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderResponse {
    pub api_version: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub rgba8: Vec<u8>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FacadeResponse {
    pub api_version: String,
    pub kind: String,
    pub version: Option<String>,
    pub document_index: Option<usize>,
    pub result: Option<Value>,
    pub render: Option<RenderResponse>,
    pub bytes: Option<Vec<u8>>,
    pub warnings: Option<Vec<String>>,
}

impl FacadeResponse {
    pub fn ready(version: &str) -> Self {
        Self {
            api_version: API_VERSION.to_string(),
            kind: "ready".into(),
            version: Some(version.into()),
            document_index: None,
            result: None,
            render: None,
            bytes: None,
            warnings: None,
        }
    }
    pub fn document_created(index: usize) -> Self {
        Self {
            api_version: API_VERSION.to_string(),
            kind: "documentCreated".into(),
            version: None,
            document_index: Some(index),
            result: None,
            render: None,
            bytes: None,
            warnings: None,
        }
    }
    pub fn command_result(result: Value) -> Self {
        Self {
            api_version: API_VERSION.to_string(),
            kind: "commandResult".into(),
            version: None,
            document_index: None,
            result: Some(result),
            render: None,
            bytes: None,
            warnings: None,
        }
    }
    pub fn render(render: RenderResponse) -> Self {
        Self {
            api_version: API_VERSION.to_string(),
            kind: "render".into(),
            version: None,
            document_index: None,
            result: None,
            render: Some(render),
            bytes: None,
            warnings: None,
        }
    }
    pub fn disposed() -> Self {
        Self {
            api_version: API_VERSION.to_string(),
            kind: "disposed".into(),
            version: None,
            document_index: None,
            result: None,
            render: None,
            bytes: None,
            warnings: None,
        }
    }

    pub fn imported(index: usize, warnings: Vec<String>) -> Self {
        Self {
            api_version: API_VERSION.to_string(),
            kind: "documentImported".into(),
            version: None,
            document_index: Some(index),
            result: None,
            render: None,
            bytes: None,
            warnings: Some(warnings),
        }
    }

    pub fn exported(bytes: Vec<u8>, warnings: Vec<String>) -> Self {
        Self {
            api_version: API_VERSION.to_string(),
            kind: "exported".into(),
            version: None,
            document_index: None,
            result: None,
            render: None,
            bytes: Some(bytes),
            warnings: Some(warnings),
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum FacadeErrorCode {
    Disposed,
    InvalidCommand,
    InvalidDocument,
    InvalidJson,
    InvalidRender,
    NoDocument,
    NotInitialized,
    CommandFailed,
    Serialization,
    ImportFailed,
    ExportFailed,
    UnsupportedOperation,
}

#[derive(Clone, Debug, Deserialize, Serialize, thiserror::Error)]
#[error("{code:?}: {message}")]
pub struct FacadeError {
    pub code: FacadeErrorCode,
    pub message: String,
}

impl FacadeError {
    pub fn new(code: FacadeErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
    pub fn not_ready() -> Self {
        Self::new(
            FacadeErrorCode::NotInitialized,
            "Rust/WASM processor has not been initialized.",
        )
    }
}
