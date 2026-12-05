use slint::{
    ComponentHandle, PhysicalSize,
    platform::{
        Platform, PlatformError, WindowAdapter,
        software_renderer::{MinimalSoftwareWindow, RepaintBufferType},
    },
};
use std::rc::Rc;

slint::include_modules!();

struct TestPlatform(Rc<MinimalSoftwareWindow>);

impl Platform for TestPlatform {
    fn create_window_adapter(&self) -> Result<Rc<dyn WindowAdapter>, PlatformError> {
        Ok(self.0.clone())
    }
}

#[test]
fn mobile_palette_bevel_stays_inside_rounded_swatch_corners() {
    let window = MinimalSoftwareWindow::new(RepaintBufferType::ReusedBuffer);
    slint::platform::set_platform(Box::new(TestPlatform(window.clone()))).unwrap();
    let ui = App::new().unwrap();
    ui.set_mobile(true);
    ui.set_connected(true);
    ui.set_palette(slint::ModelRc::new(slint::VecModel::from(vec![
        Swatch {
            key: "red".into(),
            slot: "red".into(),
            rgb: slint::Color::from_rgb_u8(255, 0, 0),
        };
        16
    ])));
    ui.show().unwrap();
    let (width, height) = (375, 667);
    window.set_size(PhysicalSize::new(width, height));
    window.draw_if_needed(|renderer| {
        let mut pixels = vec![slint::Rgb8Pixel::default(); (width * height) as usize];
        renderer.render(&mut pixels, width as usize);

        // At this size the first swatch occupies (8, 631)..(38, 661).
        // Its corners must show the palette background, not a square bevel.
        for (x, y) in [(10, 634), (35, 634), (10, 657), (35, 657)] {
            let corner = pixels[y * width as usize + x];
            assert_eq!((corner.r, corner.g, corner.b), (170, 168, 217));
        }
        let center = pixels[646 * width as usize + 23];
        assert_eq!((center.r, center.g, center.b), (255, 0, 0));

        if std::env::var_os("PIXELBATTLE_TEST_SCREENSHOTS").is_some() {
            let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../target/palette-mobile.png");
            let file = std::fs::File::create(path).unwrap();
            let mut encoder = png::Encoder::new(file, width, height);
            encoder.set_color(png::ColorType::Rgb);
            let bytes: Vec<u8> = pixels.iter().flat_map(|p| [p.r, p.g, p.b]).collect();
            encoder.write_header().unwrap().write_image_data(&bytes).unwrap();
        }
    });
}
