use std::rc::Rc;
use slint::{ComponentHandle, LogicalPosition, PhysicalSize, platform::{Platform, PlatformError, PointerEventButton, WindowAdapter, WindowEvent, software_renderer::{MinimalSoftwareWindow, RepaintBufferType}}};

slint::include_modules!();

struct TestPlatform(Rc<MinimalSoftwareWindow>);
impl Platform for TestPlatform {
    fn create_window_adapter(&self) -> Result<Rc<dyn WindowAdapter>, PlatformError> {
        Ok(self.0.clone())
    }
}

fn click(window: &MinimalSoftwareWindow, x: f32, y: f32) {
    let position = LogicalPosition::new(x, y);
    window.window().dispatch_event(WindowEvent::PointerPressed { position, button: PointerEventButton::Left });
    window.window().dispatch_event(WindowEvent::PointerReleased { position, button: PointerEventButton::Left });
}

#[test]
fn about_window_opens_closes_and_protects_the_field_on_desktop_and_mobile() {
    let window = MinimalSoftwareWindow::new(RepaintBufferType::ReusedBuffer);
    slint::platform::set_platform(Box::new(TestPlatform(window.clone()))).unwrap();
    let ui = App::new().unwrap();
    ui.show().unwrap();
    for (width, height, mobile) in [(1280, 800, false), (375, 667, true)] {
        window.set_size(PhysicalSize::new(width, height));
        ui.set_mobile(mobile);
        window.draw_if_needed(|renderer| {
            let mut pixels = vec![slint::platform::software_renderer::Rgb565Pixel::default(); (width * height) as usize];
            renderer.render(&mut pixels, width as usize);
        });
        let center = width as f32 / 2.;
        assert!(ui.invoke_field_area(center, 100.), "field is available before opening About");
        click(&window, width as f32 - 24., 20.);
        assert!(!ui.invoke_field_area(center, 100.), "About blocks pixel placement beneath it");
        window.draw_if_needed(|renderer| {
            let mut pixels = vec![slint::Rgb8Pixel::default(); (width * height) as usize];
            renderer.render(&mut pixels, width as usize);
            if std::env::var_os("PIXELBATTLE_TEST_SCREENSHOTS").is_some() {
                let directory = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target");
                let file = std::fs::File::create(directory.join(format!("about-{width}.png"))).unwrap();
                let mut encoder = png::Encoder::new(file, width, height);
                encoder.set_color(png::ColorType::Rgb);
                let bytes: Vec<u8> = pixels.iter().flat_map(|p| [p.r, p.g, p.b]).collect();
                encoder.write_header().unwrap().write_image_data(&bytes).unwrap();
            }
        });
        let panel_width = (width as f32 - 4.).min(420.);
        let panel_height = (height as f32 - 44.).min(520.);
        let left = (width as f32 - panel_width) / 2.;
        let top = 55_f32.min(height as f32 - panel_height).max(40.);
        click(&window, left + panel_width - 17., top + 14.);
        assert!(ui.invoke_field_area(center, 100.), "close button restores access to the field");

        // The login dialog shares the window chrome, but keeps provider clicks and closing.
        for local in [false, true] {
            ui.set_local(local);
            ui.set_panel(1);
            let chosen = Rc::new(std::cell::RefCell::new(String::new()));
            ui.on_navigate({ let chosen = chosen.clone(); move |url| { *chosen.borrow_mut() = url.to_string(); } });
            window.draw_if_needed(|renderer| {
                let mut pixels = vec![slint::Rgb8Pixel::default(); (width * height) as usize];
                renderer.render(&mut pixels, width as usize);
                if std::env::var_os("PIXELBATTLE_TEST_SCREENSHOTS").is_some() {
                    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                        .join(format!("../../target/login-{width}-{local}.png"));
                    let mut encoder = png::Encoder::new(std::fs::File::create(path).unwrap(), width, height);
                    encoder.set_color(png::ColorType::Rgb);
                    encoder.write_header().unwrap().write_image_data(&pixels.iter().flat_map(|p| [p.r, p.g, p.b]).collect::<Vec<_>>()).unwrap();
                }
            });
            let login_height = if local { 383. } else { 333. };
            let login_top = (height as f32 - login_height) / 2.;
            click(&window, center, login_top + 60.);
            assert_eq!(&*chosen.borrow(), "/login/?twitch");
            let provider = if local { "local" } else { "vk" };
            click(&window, center, login_top + if local { 310. } else { 260. });
            assert_eq!(&*chosen.borrow(), &format!("/login/?{provider}"));
            click(&window, center + 168. - 17., login_top + 16.);
            assert_eq!(ui.get_panel(), 0, "shared close button dismisses login");
        }

        ui.set_panel(5);
        ui.set_editor_hex("#996ba2".into());
        ui.set_editor_hue_color(slint::Color::from_rgb_u8(255, 0, 255));
        ui.set_editor_color(slint::Color::from_rgb_u8(153, 107, 162));
        ui.set_editor_saturation(0.34);
        ui.set_editor_value(0.64);
        window.draw_if_needed(|renderer| {
            let mut pixels = vec![slint::Rgb8Pixel::default(); (width * height) as usize];
            renderer.render(&mut pixels, width as usize);
            if std::env::var_os("PIXELBATTLE_TEST_SCREENSHOTS").is_some() {
                let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join(format!("../../target/color-picker-{width}.png"));
                let mut encoder = png::Encoder::new(std::fs::File::create(path).unwrap(), width, height);
                encoder.set_color(png::ColorType::Rgb);
                encoder.write_header().unwrap().write_image_data(&pixels.iter().flat_map(|p| [p.r, p.g, p.b]).collect::<Vec<_>>()).unwrap();
            }
        });
        let editor_left = if mobile { width as f32 - 250. } else { 200. };
        let editor_top = height as f32 - if mobile { 350. } else { 400. };
        let adjusted = Rc::new(std::cell::Cell::new(false));
        ui.on_adjust_color({ let adjusted = adjusted.clone(); move |_, _, _| adjusted.set(true) });
        click(&window, editor_left + 100., editor_top + 100.);
        assert!(adjusted.get(), "color selection still works inside the new recessed border");
        click(&window, editor_left + 244. - 23., editor_top + 21.);
        assert_eq!(ui.get_panel(), 0, "shared close button dismisses the color picker");

    }
}
