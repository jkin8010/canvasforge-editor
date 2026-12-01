//! 大图贴图合成的性能实测（TEX-01）。
//!
//! 用法：
//! ```bash
//! cargo run --release --example perf_texture -- <图片路径>
//! ```
//!
//! 输出：各阶段耗时（解码 / 合成 / 编码）与吞吐。**只做测量，不做断言**——
//! 断言阈值会随机器漂移，性能结论应由人看数据后判断。

use std::env;
use std::time::Instant;

use canvasforge_rust_wasm_image_processor::texture::{
    PlaneTransform, QuadTransform, TextureGeometry, TexturePoint, TextureRequest,
};

fn main() {
    let path = env::args().nth(1).expect("usage: perf_texture <image path>");
    let bytes = std::fs::read(&path).expect("read image");

    // 1) 解码
    let started = Instant::now();
    let decoded = image::load_from_memory(&bytes).expect("decode").to_rgba8();
    let decode_ms = started.elapsed().as_secs_f64() * 1000.0;
    let (width, height) = decoded.dimensions();
    let pixels = decoded.into_raw();
    println!("source: {width}x{height} ({:.1} MP), {} MiB", (width as f64 * height as f64) / 1e6, bytes.len() as f64 / 1024.0 / 1024.0);
    println!("decode: {decode_ms:.1} ms");

    // 纹理用同一张图缩到 512x512 的近似（用源图本身作为纹理，尺寸声明为全图）。
    let texture = &pixels;

    // 2) 平面合成
    let plane = TextureRequest {
        texture_width: width,
        texture_height: height,
        geometry: TextureGeometry::Plane {
            plane: PlaneTransform {
                offset: TexturePoint { x: 0.0, y: 0.0 },
                scale: TexturePoint { x: 1.0, y: 1.0 },
                rotation: 0.0,
            },
        },
        opacity: 0.8,
        blend_mode: "normal".into(),
        depth_strength: 0.0,
    };
    let started = Instant::now();
    let composed = canvasforge_rust_wasm_image_processor::texture::compose_texture(
        &plane, &pixels, width, height, texture, None,
    ).expect("compose plane");
    let plane_ms = started.elapsed().as_secs_f64() * 1000.0;
    let mp = (width as f64 * height as f64) / 1e6;
    println!("plane compose: {plane_ms:.1} ms ({:.2} MP/s)", mp / (plane_ms / 1000.0));

    // 3) 四角透视合成（带透视的四边形）
    let quad = TextureRequest {
        texture_width: width,
        texture_height: height,
        geometry: TextureGeometry::Quad {
            quad: QuadTransform {
                top_left: TexturePoint { x: width as f64 * 0.1, y: height as f64 * 0.05 },
                top_right: TexturePoint { x: width as f64 * 0.9, y: height as f64 * 0.12 },
                bottom_right: TexturePoint { x: width as f64 * 0.85, y: height as f64 * 0.95 },
                bottom_left: TexturePoint { x: width as f64 * 0.15, y: height as f64 * 0.88 },
            },
        },
        opacity: 0.8,
        blend_mode: "multiply".into(),
        depth_strength: 0.0,
    };
    let started = Instant::now();
    let quad_out = canvasforge_rust_wasm_image_processor::texture::compose_texture(
        &quad, &pixels, width, height, texture, None,
    ).expect("compose quad");
    let quad_ms = started.elapsed().as_secs_f64() * 1000.0;
    println!("quad compose: {quad_ms:.1} ms ({:.2} MP/s)", mp / (quad_ms / 1000.0));

    // 4) 编码
    let started = Instant::now();
    let _ = image::RgbaImage::from_raw(composed.width, composed.height, composed.pixels.clone())
        .map(|img| {
            let mut out = std::io::Cursor::new(Vec::new());
            let _ = image::DynamicImage::ImageRgba8(img).write_to(&mut out, image::ImageFormat::Png);
        });
    let encode_ms = started.elapsed().as_secs_f64() * 1000.0;
    println!("encode PNG: {encode_ms:.1} ms");

    // 5) mask 限定范围（覆盖率全 0，应几乎不耗时——逐字节复制）
    let zero_mask = vec![0u8; (width * height) as usize];
    let started = Instant::now();
    let _ = canvasforge_rust_wasm_image_processor::texture::compose_texture(
        &plane, &pixels, width, height, texture, Some(&zero_mask),
    ).expect("compose masked");
    let masked_ms = started.elapsed().as_secs_f64() * 1000.0;
    println!("plane compose (mask all zero): {masked_ms:.1} ms");

    // 防止优化掉
    println!("quad output bytes: {}", quad_out.pixels.len());
}
