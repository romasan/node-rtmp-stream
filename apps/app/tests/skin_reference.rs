use std::rc::Rc;
use slint::{ComponentHandle, PhysicalSize, platform::{Platform, PlatformError, WindowAdapter, software_renderer::{MinimalSoftwareWindow, RepaintBufferType}}};

slint::slint! {
    import "../../../assets/fonts/CustomFont.ttf";
    import { PlayerWindow } from "../ui/player-windows.slint";
    import { SkinWell, SkinFrame, SkinStripes } from "../ui/skin-frame.slint";
    export component SkinPreview inherits Window {
        background: #31427a;
        in property <length> frame-width: 958px;
        in property <length> frame-height: 562px;
        PlayerWindow {
            x: 12px; y: 12px; width: root.frame-width; height: root.frame-height;
            title: "Чат";
            SkinWell { }
        }
        SkinFrame {
            x: 12px; y: root.frame-height + 32px; width: root.frame-width; height: 64px;
            SkinStripes { x: 8px; y: 8px; width: 21px; handle: true; }
        }
    }
}
struct TestPlatform(Rc<MinimalSoftwareWindow>);
impl Platform for TestPlatform {
    fn create_window_adapter(&self) -> Result<Rc<dyn WindowAdapter>, PlatformError> { Ok(self.0.clone()) }
}

#[test]
fn skin_corners_and_bevels_keep_their_size_across_different_window_dimensions() {
    let window = MinimalSoftwareWindow::new(RepaintBufferType::ReusedBuffer);
    slint::platform::set_platform(Box::new(TestPlatform(window.clone()))).unwrap();
    let ui = SkinPreview::new().unwrap();
    ui.show().unwrap();
    let mut reference_corner = Vec::new();
    for (width, height) in [(958u32, 562u32), (420, 520), (324, 300)] {
        ui.set_frame_width(width as f32);
        ui.set_frame_height(height as f32);
        let (screen_width, screen_height) = (width + 24, height + 108);
        window.set_size(PhysicalSize::new(screen_width, screen_height));
        window.draw_if_needed(|renderer| {
            let mut pixels = vec![slint::Rgb8Pixel::default(); (screen_width * screen_height) as usize];
            renderer.render(&mut pixels, screen_width as usize);
            // The original upper-left frame/content corner is unaffected by window size.
            let corner: Vec<_> = (0..50).flat_map(|y| {
                let pixels = &pixels;
                (0..20).map(move |x| {
                    let p = pixels[((y + 12) * screen_width + x + 12) as usize];
                    [p.r, p.g, p.b]
                })
            }).collect();
            if reference_corner.is_empty() { reference_corner = corner; }
            else { assert_eq!(corner, reference_corner, "frame artwork must not scale with its container"); }
            if std::env::var_os("PIXELBATTLE_TEST_SCREENSHOTS").is_some() {
                let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("../../target/skin-reference-{width}.png"));
                let mut encoder = png::Encoder::new(std::fs::File::create(path).unwrap(), screen_width, screen_height);
                encoder.set_color(png::ColorType::Rgb);
                encoder.write_header().unwrap().write_image_data(&pixels.iter().flat_map(|p| [p.r, p.g, p.b]).collect::<Vec<_>>()).unwrap();
            }
        });
    }
}
